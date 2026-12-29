import fs from 'node:fs/promises';
import path from 'node:path';
import { createTextFetcher, HttpError, mergeRowsByDate, readCsvRows, runPool, sleep, toCsv, withRetries, writeFileAtomic } from './lib.js';

const DATA_DIR = path.join(import.meta.dirname, '..', 'data', 'benchmarks');
const RUPIAH_RATES_FILE = path.join(import.meta.dirname, '..', 'data', 'macro', 'usd-idr.csv');
const HEADER = ['date', 'value'];
const YAHOO_HOSTS = ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com'];
const COINBASE_ENDPOINT = 'https://api.exchange.coinbase.com/products';
const NBP_ENDPOINT = 'https://api.nbp.pl/api';
const RECENT_DAYS = 30;
const COINBASE_WINDOW_DAYS = 290;
const NBP_WINDOW_DAYS = 90;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const REQUEST_DELAY_MS = 500;
const REQUEST_TIMEOUT_MS = 60 * 1000;
const CONCURRENCY = 2;

export const SERIES = [
  { id: 'gold-usd', provider: 'yahoo', symbol: 'GC=F', firstDate: '2000-08-30' },
  // The first day with a rate of Bank Indonesia.
  { id: 'gold-idr', provider: 'nbp', firstDate: '2013-05-20' },
  { id: 'btc-usd', provider: 'coinbase', product: 'BTC-USD', firstDate: '2015-07-20' },
  { id: 'eth-usd', provider: 'coinbase', product: 'ETH-USD', firstDate: '2016-05-18' },
];

let requestCount = 0;

const toIsoDay = (date) => date.toISOString().slice(0, 10);
const isWeekend = (date) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
const round2 = (value) => Math.round(value * 100) / 100;

const fetchJson = (urlOrUrls) => {
  const urls = Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls];
  let attempt = 0;

  return withRetries(async () => {
    const url = urls[attempt % urls.length];

    attempt++;
    requestCount++;

    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) reksadana-id-scraper',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new HttpError(url, response.status, response.statusText);
      }

      return await response.json();
    } finally {
      await sleep(REQUEST_DELAY_MS);
    }
  });
};

// Yahoo Finance daily chart timestamps are the exchange's market open (04:00 or 05:00 UTC for COMEX),
// so the UTC date matches the trading day. Rounded to cents to drop float32 storage noise in Yahoo's feed.
// Today's "close" is the price so far, so only days before `todayUtc` are kept.
export const parseYahooChartRows = (json, todayUtc) => {
  if (json?.chart?.error) {
    throw new Error(`Yahoo Finance error: ${json.chart.error.description ?? json.chart.error.code}`);
  }

  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const closes = result?.indicators?.quote?.[0]?.close;

  if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
    throw new Error('Yahoo Finance answer has no daily closes');
  }

  const byDate = new Map();

  for (let i = 0; i < timestamps.length; i++) {
    const timestamp = Number(timestamps[i]);
    const close = Number(closes[i]);

    if (!Number.isFinite(timestamp) || !Number.isFinite(close) || close <= 0) {
      continue;
    }

    const date = toIsoDay(new Date(timestamp * 1000));

    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date < todayUtc && !isWeekend(date)) {
      byDate.set(date, String(round2(close)));
    }
  }

  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};

const fetchYahooRows = async (symbol, startDate, endMs, todayUtc) => {
  const period1 = Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000);
  const period2 = Math.floor(endMs / 1000);
  const query = new URLSearchParams({ interval: '1d', period1: String(period1), period2: String(period2) });
  const encodedSymbol = encodeURIComponent(symbol);
  const urls = YAHOO_HOSTS.map((host) => `${host}/v8/finance/chart/${encodedSymbol}?${query}`);

  return parseYahooChartRows(await fetchJson(urls), todayUtc);
};

// Coinbase candles are [timestampSec, low, high, open, close, volume] aligned to 00:00 UTC.
// Dropping `date >= todayUtc` keeps only completed UTC days so an in-progress candle is never saved.
export const parseCoinbaseCandleRows = (candles, todayUtc) => {
  if (!Array.isArray(candles)) {
    throw new Error('Coinbase answer is not a candle list');
  }

  const byDate = new Map();

  for (const candle of candles) {
    if (!Array.isArray(candle) || candle.length < 5) {
      continue;
    }

    const timestamp = Number(candle[0]);
    const close = Number(candle[4]);

    if (!Number.isFinite(timestamp) || !Number.isFinite(close) || close <= 0) {
      continue;
    }

    const date = toIsoDay(new Date(timestamp * 1000));

    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date < todayUtc) {
      byDate.set(date, String(round2(close)));
    }
  }

  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};

// Coinbase serves at most 300 candles per request, so a full backfill walks forward in 290-day windows.
const fetchCoinbaseRows = async (product, startDate, todayUtc) => {
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${todayUtc}T00:00:00Z`);
  const byDate = new Map();

  for (let windowStart = startMs; windowStart < endMs; windowStart += COINBASE_WINDOW_DAYS * DAY_IN_MS) {
    const windowEnd = Math.min(windowStart + COINBASE_WINDOW_DAYS * DAY_IN_MS, endMs);
    const query = new URLSearchParams({
      granularity: '86400',
      start: new Date(windowStart).toISOString(),
      end: new Date(windowEnd).toISOString(),
    });
    const candles = await fetchJson(`${COINBASE_ENDPOINT}/${encodeURIComponent(product)}/candles?${query}`);

    for (const [date, value] of parseCoinbaseCandleRows(candles, todayUtc)) {
      byDate.set(date, value);
    }
  }

  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};

// The terms of nbp.pl allow reuse with the source, the date of the data, and a note that it was changed.
const nbp = createTextFetcher({ headers: { Accept: 'application/json' }, timeoutMs: REQUEST_TIMEOUT_MS, delayMs: REQUEST_DELAY_MS });

const lastWhere = (rows, matches) => rows.filter(matches).at(-1);

// Rupiah per gram of pure gold. nbp.pl publishes the London price of the working day before, converted to zloty with its
// own dollar rate of that day. So that rate gives back the dollar price, and the result belongs to the day before.
// `prices` are [date, zloty per gram], `dollarRates` [date, zloty per dollar], `rupiahRates` [date, rupiah per dollar].
export const goldRupiahRows = ({ prices, dollarRates, rupiahRates }) => {
  for (const [date, value] of [...prices, ...dollarRates]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(value > 0)) {
      throw new Error(`nbp.pl has a value that is not as expected: ${date} ${value}`);
    }
  }

  return prices.flatMap(([published, zloty]) => {
    const dollar = lastWhere(dollarRates, ([date]) => date < published);
    const rupiah = dollar && lastWhere(rupiahRates, ([date]) => date <= dollar[0]);

    // Bank Indonesia has no rate on a holiday, and the last one counts. But a rate that is only late must come first.
    if (!rupiah || dollar[0] > rupiahRates.at(-1)[0]) {
      return [];
    }

    return [[dollar[0], String(Math.round((zloty / dollar[1]) * Number(rupiah[1])))]];
  });
};

// nbp.pl answers 404 when a period has no working day.
const fetchNbp = async (address, start, end) => {
  try {
    return JSON.parse(await nbp.fetchText(`${NBP_ENDPOINT}/${address}/${start}/${end}/?format=json`));
  } catch (error) {
    if (error.status === 404) {
      return null;
    }

    throw error;
  }
};

const fetchGoldRupiahRows = async (startDate, todayUtc) => {
  const prices = [];
  const dollarRates = [];
  const endMs = Date.parse(`${todayUtc}T00:00:00Z`);

  for (let startMs = Date.parse(`${startDate}T00:00:00Z`); startMs <= endMs; startMs += (NBP_WINDOW_DAYS + 1) * DAY_IN_MS) {
    const start = toIsoDay(new Date(startMs));
    const end = toIsoDay(new Date(Math.min(startMs + NBP_WINDOW_DAYS * DAY_IN_MS, endMs)));
    const gold = await fetchNbp('cenyzlota', start, end);
    const dollar = await fetchNbp('exchangerates/rates/a/usd', start, end);

    prices.push(...(gold ?? []).map(({ data, cena }) => [data, cena]));
    dollarRates.push(...(dollar?.rates ?? []).map(({ effectiveDate, mid }) => [effectiveDate, mid]));
  }

  return goldRupiahRows({ prices, dollarRates, rupiahRates: await readCsvRows(RUPIAH_RATES_FILE) });
};

const fetchRows = (series, startDate, today) => {
  const todayUtc = toIsoDay(today);

  switch (series.provider) {
    case 'yahoo':
      return fetchYahooRows(series.symbol, startDate, today.getTime(), todayUtc);
    case 'nbp':
      return fetchGoldRupiahRows(startDate, todayUtc);
    default:
      return fetchCoinbaseRows(series.product, startDate, todayUtc);
  }
};

const updateSeries = async (series, today) => {
  const file = path.join(DATA_DIR, `${series.id}.csv`);
  const storedRows = await readCsvRows(file);
  const recentStart = toIsoDay(new Date(today.getTime() - RECENT_DAYS * DAY_IN_MS));
  const startDate = storedRows.length === 0 ? series.firstDate : recentStart;

  const newRows = await fetchRows(series, startDate, today);

  if (newRows.length === 0) {
    throw new Error('The answer has no rows');
  }

  const rows = mergeRowsByDate(storedRows, newRows);

  await writeFileAtomic(file, toCsv(HEADER, rows));

  console.log(`${series.id}: ${rows.length - storedRows.length} new rows, ${rows.length} in total, newest ${rows.at(-1)[0]}`);
};

const main = async () => {
  const today = new Date();

  await fs.mkdir(DATA_DIR, { recursive: true });

  const failures = await runPool({
    items: SERIES,
    worker: (series) => updateSeries(series, today),
    concurrency: CONCURRENCY,
    label: 'Assets updated',
    describeItem: (series) => `Asset ${series.id}`,
  });

  console.log(`${requestCount + nbp.getRequestCount()} requests`);

  if (failures.length > 0) {
    console.error(`${failures.length} assets failed:\n${failures.join('\n')}`);
    process.exitCode = 1;
  }
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
