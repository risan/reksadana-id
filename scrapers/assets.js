import fs from 'node:fs/promises';
import path from 'node:path';
import { createTextFetcher, HttpError, mergeRowsByDate, readCsvRows, runPool, sleep, toCsv, withRetries, writeFileAtomic } from './lib.js';

const DATA_DIR = path.join(import.meta.dirname, '..', 'data', 'benchmarks');
const RUPIAH_RATES_FILE = path.join(import.meta.dirname, '..', 'data', 'macro', 'usd-idr.csv');
const HEADER = ['date', 'value'];
const YAHOO_HOSTS = ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com'];
const COINBASE_ENDPOINT = 'https://api.exchange.coinbase.com/products';
const NBP_ENDPOINT = 'https://api.nbp.pl/api';
const GALERI24_URL = 'https://galeri24.co.id/harga-emas';
const PEGADAIAN_URL = 'https://pegadaian.co.id/gold/prices/chart';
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
  // Galeri 24 keeps only the current day, so the history builds up from daily runs.
  { id: 'gold-galeri24', provider: 'galeri24', firstDate: '2027-01-01' },
  // Pegadaian serves at most 360 days on its chart, so the older days stay in the stored file.
  { id: 'gold-pegadaian', provider: 'pegadaian', tipe: 'jual', firstDate: '2026-01-07' },
  { id: 'gold-pegadaian-buyback', provider: 'pegadaian', tipe: 'beli', firstDate: '2026-01-07' },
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
const galeri24 = createTextFetcher({ headers: { Accept: 'text/html' }, timeoutMs: REQUEST_TIMEOUT_MS, delayMs: REQUEST_DELAY_MS });
// Pegadaian serves the chart only to a request that looks like its price page asking for it.
const pegadaian = createTextFetcher({
  headers: { Accept: 'application/json, text/plain, */*', Referer: 'https://pegadaian.co.id/harga-emas' },
  timeoutMs: REQUEST_TIMEOUT_MS,
  delayMs: REQUEST_DELAY_MS,
});

// A rate of Bank Indonesia that is older says nothing about the day. The longest holiday so far took 12 days.
const MAX_RATE_AGE_DAYS = 14;

const daysBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / DAY_IN_MS;

// Rupiah per gram of pure gold. nbp.pl publishes the London price of its working day before, converted to zloty with its
// own dollar rate of that day. So that rate gives back the dollar price, and the result belongs to the day before.
// `prices` are [date, zloty per gram], `dollarRates` [date, zloty per dollar], `rupiahRates` [date, rupiah per dollar].
// The first price only tells which day comes before the second one.
export const goldRupiahRows = ({ prices, dollarRates, rupiahRates }) => {
  for (const series of [prices, dollarRates]) {
    for (const [index, [date, value]] of series.entries()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(value > 0) || (index > 0 && date <= series[index - 1][0])) {
        throw new Error(`nbp.pl has a value that is not as expected: ${date} ${value}`);
      }
    }
  }

  const rows = [];

  for (const [index, [published, zloty]] of prices.entries()) {
    if (index === 0) {
      continue;
    }

    const before = prices[index - 1][0];
    const [day, dollar] = dollarRates.filter(([date]) => date < published).at(-1) ?? [''];

    // Every day with a gold price has a dollar rate too. Without it, this price would end up on an earlier day.
    // The other way around is fine: on 12 November 2018, a holiday, there was only a dollar rate.
    if (day < before) {
      throw new Error(`nbp.pl misses the dollar rate of ${before}`);
    }

    // On a holiday in Indonesia, the last rate counts. But a rate that is only late must come first.
    if (day > (rupiahRates.at(-1)?.[0] ?? '')) {
      break;
    }

    const rupiah = rupiahRates.filter(([date]) => date <= day).at(-1);

    if (!rupiah || daysBetween(rupiah[0], day) > MAX_RATE_AGE_DAYS) {
      console.warn(`gold-idr: no rate of Bank Indonesia close enough to ${day}`);
      continue;
    }

    rows.push([day, String(Math.round((zloty / dollar) * Number(rupiah[1])))]);
  }

  return rows;
};

// What the terms of nbp.pl ask for, next to the file and in the downloads.
export const goldNotice = (date) =>
  `The prices in gold-idr.csv are estimates in rupiah per gram.
Source: nbp.pl (gold price and dollar rate) and Bank Indonesia (JISDOR).
We modified the data of nbp.pl: we converted its gold price from zloty to rupiah.
Data updated as at ${date.split('-').reverse().join('.')}.
`;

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
    const [gold, dollar] = await Promise.all([
      fetchNbp('cenyzlota', start, end),
      fetchNbp('exchangerates/rates/a/usd', start, end),
    ]);

    prices.push(...(gold ?? []).map(({ data, cena }) => [data, cena]));
    dollarRates.push(...(dollar?.rates ?? []).map(({ effectiveDate, mid }) => [effectiveDate, mid]));
  }

  return goldRupiahRows({ prices, dollarRates, rupiahRates: await readCsvRows(RUPIAH_RATES_FILE) });
};


// Galeri 24 serves its prices inside a Nuxt payload: an array where each number points to the value at that
// position, so the object has to be resolved through those references. The page only lists the current day.
export const parseGaleri24Rows = (html) => {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);

  if (!match) {
    throw new Error('Galeri 24 page has no price data');
  }

  const data = JSON.parse(match[1]);
  const resolve = (value, seen = new Set()) => {
    if (typeof value === 'number') {
      if (!Number.isInteger(value) || value < 0 || value >= data.length || seen.has(value)) {
        return null;
      }

      const nextSeen = new Set(seen);

      nextSeen.add(value);

      return resolve(data[value], nextSeen);
    }

    if (Array.isArray(value)) {
      if (value.length === 2 && ['Ref', 'ShallowRef', 'Reactive', 'ShallowReactive'].includes(value[0])) {
        return resolve(value[1], seen);
      }

      return value.map((item) => resolve(item, seen));
    }

    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, seen)]));
    }

    return value;
  };
  const holder = data.find((entry) => entry && typeof entry === 'object' && !Array.isArray(entry) && Object.hasOwn(entry, 'goldPrice'));

  if (!holder) {
    throw new Error('Galeri 24 page has no gold prices');
  }

  const items = resolve(holder.goldPrice);

  if (!Array.isArray(items)) {
    throw new Error('Galeri 24 prices are not a list');
  }

  const byDate = new Map();

  for (const item of items) {
    if (item?.vendorName !== 'GALERI 24' || String(item.denomination) !== '1' || String(item.status) !== '1') {
      continue;
    }

    const date = item.date;
    const value = Number(item.sellingPrice);

    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && value > 0) {
      byDate.set(date, String(Math.round(value)));
    }
  }

  const rows = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  if (rows.length === 0) {
    throw new Error('Galeri 24 has no 1-gram GALERI 24 price');
  }

  return rows;
};

const fetchGaleri24Rows = async () => parseGaleri24Rows(await galeri24.fetchText(GALERI24_URL));

// Pegadaian's chart has the selling and buyback price of each day, in rupiah per 0.01 gram, for the last 360 days.
// The longest list has every day; the shorter ones repeat only its last days.
export const parsePegadaianRows = (json, tipe) => {
  const grafik = json?.data?.allGrafik;

  if (!Array.isArray(grafik)) {
    throw new Error(`Pegadaian answer has no chart: ${json?.responseDesc ?? 'no description'}`);
  }

  const lists = grafik
    .filter((entry) => entry?.tipe === tipe && Array.isArray(entry?.jsonFluktuasi?.priceList))
    .toSorted((a, b) => b.jsonFluktuasi.priceList.length - a.jsonFluktuasi.priceList.length);
  const prices = lists[0]?.jsonFluktuasi?.priceList ?? [];
  const byDate = new Map();

  for (const item of prices) {
    const date = String(item?.lastUpdate ?? '').slice(0, 10);
    const price = Number(item?.harga);

    if (String(item?.unit) !== '0.01') {
      throw new Error(`Pegadaian price of ${date} is not per 0.01 gram: ${item?.unit}`);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && price > 0) {
      byDate.set(date, String(Math.round(price * 100)));
    }
  }

  const rows = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  if (rows.length === 0) {
    throw new Error(`Pegadaian has no ${tipe} price`);
  }

  return rows;
};

const fetchPegadaianRows = async (tipe) => parsePegadaianRows(JSON.parse(await pegadaian.fetchText(PEGADAIAN_URL)), tipe);

const fetchRows = (series, startDate, today) => {
  const todayUtc = toIsoDay(today);

  switch (series.provider) {
    case 'yahoo':
      return fetchYahooRows(series.symbol, startDate, today.getTime(), todayUtc);
    case 'nbp':
      return fetchGoldRupiahRows(startDate, todayUtc);
    case 'galeri24':
      return fetchGaleri24Rows();
    case 'pegadaian':
      return fetchPegadaianRows(series.tipe);
    default:
      return fetchCoinbaseRows(series.product, startDate, todayUtc);
  }
};

// The recent days again, for corrections, and everything since the last stored day when the runs stopped for longer.
export const startDateOf = (storedRows, firstDate, recentStart) => {
  const last = storedRows.at(-1)?.[0] ?? firstDate;

  return last < recentStart ? last : recentStart;
};

const updateSeries = async (series, today) => {
  const file = path.join(DATA_DIR, `${series.id}.csv`);
  const storedRows = await readCsvRows(file);
  const recentStart = toIsoDay(new Date(today.getTime() - RECENT_DAYS * DAY_IN_MS));
  const startDate = startDateOf(storedRows, series.firstDate, recentStart);

  const newRows = await fetchRows(series, startDate, today);

  if (newRows.length === 0) {
    throw new Error('The answer has no rows');
  }

  const rows = mergeRowsByDate(storedRows, newRows);

  await writeFileAtomic(file, toCsv(HEADER, rows));

  if (series.provider === 'nbp') {
    await writeFileAtomic(path.join(DATA_DIR, `${series.id}.txt`), goldNotice(rows.at(-1)[0]));
  }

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

  console.log(`${requestCount + nbp.getRequestCount() + galeri24.getRequestCount() + pegadaian.getRequestCount()} requests`);

  if (failures.length > 0) {
    console.error(`${failures.length} assets failed:\n${failures.join('\n')}`);
    process.exitCode = 1;
  }
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
