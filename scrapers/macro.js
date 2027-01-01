import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError, decodeHtml, mergeRowsByDate, readCsvRows, readFormFields, sleep, toCsv, withRetries, writeFileAtomic } from './lib.js';

const DATA_DIR = path.join(import.meta.dirname, '..', 'data', 'macro');
const JISDOR_URL = 'https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursJisdor3';
const KURS_LOKAL_URL = 'https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursLokal3';
const BI_RATE_URL = 'https://www.bi.go.id/id/statistik/indikator/bi-rate.aspx';
const INFLATION_URL = 'https://www.bi.go.id/id/statistik/indikator/data-inflasi.aspx';
const LPS_URL = 'https://apps.lps.go.id/LPSRate/ListPeriode';
const JISDOR_FIRST_DATE = '2013-01-01';
const KURS_LOKAL_FIRST_DATE = '2001-01-01';
const JISDOR_RECENT_DAYS = 30;
const REQUEST_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 60 * 1000;
// The BI pages show 10 rows each, so the whole history is about 15 pages. The limit stops a pager that never ends.
const MAX_PAGES = 100;
// BI lists 0.00 % for 2002-12, before a year-on-year change exists; the real series starts a month later.
const INFLATION_FIRST_MONTH = '2003-01';
// How long the stored rates may go without a new day before a run counts as a failure. Lebaran closes BI for a week.
const MAX_AGE_DAYS = 14;
// The deposit rates come only from home. The table is about two months late, and the site uses its newest rate until the
// end of the third month after it. This is shortly before that.
const DEPOSIT_RATES_FILE = 'deposit-rates.csv';
const DEPOSIT_RATES_MAX_AGE_DAYS = 120;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const INDONESIAN_MONTHS = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];

export const FX_CURRENCIES = ['SGD', 'GBP', 'EUR', 'CHF', 'MYR'];

const USD_IDR = { file: 'usd-idr.csv', header: ['date', 'idr_per_usd'] };
const BI_RATE = { file: 'bi-rate.csv', header: ['date', 'rate'] };
const INFLATION = { file: 'inflation.csv', header: ['month', 'yoy_percent'] };
const LPS_RATE = { file: 'lps-rate.csv', header: ['date', 'rate_umum', 'rate_bpr', 'rate_valas'] };

const fxSeriesConfig = (currency) => {
  const code = currency.toLowerCase();

  return { file: `${code}-idr.csv`, header: ['date', `idr_per_${code}`, 'buy', 'sell'] };
};

let requestCount = 0;

const fetchText = (url, options = {}) => withRetries(async () => {
  requestCount++;

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: 'text/html,application/xml',
        ...options.headers,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new HttpError(url, response.status, response.statusText);
    }

    const text = await response.text();

    if (isRefusal(text)) {
      throw new RefusedError('Bank Indonesia refuses requests from this network');
    }

    return text;
  } finally {
    await sleep(REQUEST_DELAY_MS);
  }
});

// Since 2026-12-29, BI's firewall answers GitHub's runners with HTTP 200 and a page that says "Akses Ditolak".
export const isRefusal = (text) => text.includes('Akses Ditolak');

class RefusedError extends Error {
  retryable = false;
}

const toIsoDay = (date) => date.toISOString().slice(0, 10);

// JISDOR is the Jakarta Interbank Spot Dollar Rate. BI lists the buy and sell rate, and they are equal.
export const parseJisdorRows = (xml) => {
  const rows = [...xml.matchAll(/<Table [^>]*>(.*?)<\/Table>/gs)].map((table) => {
    const field = (name) => table[1].match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1].trim();

    return { date: field('tgl_subkursasing')?.slice(0, 10), buy: Number(field('beli_subkursasing')), sell: Number(field('jual_subkursasing')) };
  });

  return rows.filter(({ date, buy, sell }) => /^\d{4}-\d{2}-\d{2}$/.test(date) && sell > 0 && buy <= sell).map(({ date, sell }) => [date, String(sell)]);
};

const fetchJisdorRows = async (startDate, endDate) => {
  const body = new URLSearchParams({ mts: 'USD', startDate, endDate });
  const xml = await fetchText(JISDOR_URL, { method: 'POST', body });
  const rows = parseJisdorRows(xml);

  if (rows.length === 0) {
    throw new Error('JISDOR answered without rows');
  }

  return rows;
};

const round4 = (value) => Math.round(value * 10000) / 10000;

// Kurs Transaksi BI lists the buy and sell rate per `nil_subkurslokal` units of the foreign currency
// (1 for these currencies; dividing by it keeps the rate per 1 unit even if BI scales a currency).
// The mid-rate is the midpoint of buy and sell, matching BI's Kurs Tengah convention.
export const parseKursLokalRows = (xml) => [...xml.matchAll(/<Table [^>]*>(.*?)<\/Table>/gs)].flatMap((table) => {
  const field = (name) => table[1].match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1].trim();
  const date = field('tgl_subkurslokal')?.slice(0, 10);
  const unit = Number(field('nil_subkurslokal'));
  const rawBuy = Number(field('beli_subkurslokal'));
  const rawSell = Number(field('jual_subkurslokal'));

  // Bank Indonesia has typing errors: a buy rate above the sell rate, which would be a false jump of up to 15%.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(unit > 0) || !(rawBuy > 0) || !(rawSell >= rawBuy)) {
    return [];
  }

  const buy = round4(rawBuy / unit);
  const sell = round4(rawSell / unit);
  const mid = round4((buy + sell) / 2);

  return [[date, String(mid), String(buy), String(sell)]];
});

const fetchKursLokalRows = async (currency, startDate, endDate) => {
  const body = new URLSearchParams({ mts: currency, startdate: startDate, enddate: endDate });
  const xml = await fetchText(KURS_LOKAL_URL, { method: 'POST', body });
  const rows = parseKursLokalRows(xml);

  if (rows.length === 0) {
    throw new Error(`Kurs Transaksi BI (${currency}) answered without rows`);
  }

  return rows;
};

// The cells of every table row that has data cells, as text.
export const parseTableRows = (html) => [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
  .map((row) => [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((cell) => decodeHtml(cell[1].replace(/<[^>]*>/g, ''))))
  .filter((cells) => cells.length > 0);

const toMonthNumber = (name) => INDONESIAN_MONTHS.indexOf(name.toLowerCase()) + 1;

const toPercentText = (text) => {
  const percent = Number(text.replace('%', '').trim().replace(',', '.'));

  return Number.isFinite(percent) && /\d/.test(text) ? String(percent) : null;
};

// BI adds columns now and then (a row number, a "Lihat" link), so the date and the percentage are found
// by their content instead of their position in the row.
const findCell = (cells, test) => cells.find((cell) => test(cell.trim())) ?? '';

// The rows of the BI-Rate page: ["23 September 2026", "5.75 %", ...]. BI lists the day of the
// Board of Governors' decision, which is not always the day the rate took effect.
export const parseBiRateRows = (html) => parseTableRows(html).flatMap((cells) => {
  const dateText = findCell(cells, (cell) => /^\d{1,2}\s+[A-Za-z]+\s+\d{4}$/.test(cell));
  const [day, monthName, year] = dateText.split(' ');
  const month = toMonthNumber(monthName ?? '');
  const rate = toPercentText(findCell(cells, (cell) => cell.includes('%')));

  if (!/^\d{1,2}$/.test(day) || !/^\d{4}$/.test(year) || month === 0 || rate === null) {
    return [];
  }

  return [[`${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`, rate]];
});

// The rows of the inflation page: ["Agustus 2026", "3.19 %"].
export const parseInflationRows = (html) => parseTableRows(html).flatMap((cells) => {
  const monthText = findCell(cells, (cell) => /^[A-Za-z]+\s+\d{4}$/.test(cell));
  const [monthName, year] = monthText.split(' ');
  const month = toMonthNumber(monthName ?? '');
  const percent = toPercentText(findCell(cells, (cell) => cell.includes('%')));

  if (!/^\d{4}$/.test(year) || month === 0 || percent === null) {
    return [];
  }

  const monthKey = `${year}-${String(month).padStart(2, '0')}`;

  return monthKey < INFLATION_FIRST_MONTH ? [] : [[monthKey, percent]];
});

// The pager of a BI table is an ASP.NET WebForms control: a page link posts the whole form back with
// `__EVENTTARGET` set. The next page is the link with the next number, or the "..." link after the current number.
export const findNextPageTarget = (html) => {
  const active = html.match(/<span class="page-link--custom active">(\d+)<\/span>/);

  if (!active) {
    return null;
  }

  const links = [...html.matchAll(/<a [^>]*href="javascript:__doPostBack\(&#39;([^&]*DataPager[^&]*)&#39;,&#39;&#39;\)"[^>]*>([^<]*)<\/a>/g)]
    .filter((link) => link.index > active.index)
    .map((link) => ({ target: link[1], text: link[2].trim() }));
  const nextNumber = String(Number(active[1]) + 1);

  return (links.find((link) => link.text === nextNumber) ?? links.findLast((link) => link.text === '...'))?.target ?? null;
};

// All the pages of the table when `allPages`, else only the first one (the newest rows).
const fetchPagedRows = async (url, parseRows, allPages) => {
  const rows = [];
  let html = await fetchText(url);

  for (let page = 1; page <= MAX_PAGES; page++) {
    const pageRows = parseRows(html);

    if (pageRows.length === 0) {
      throw new Error(`${url} page ${page} has no rows`);
    }

    rows.push(...pageRows);

    const target = allPages ? findNextPageTarget(html) : null;

    if (target === null) {
      return rows;
    }

    const body = readFormFields(html);

    body.set('__EVENTTARGET', target);
    body.set('__EVENTARGUMENT', '');
    html = await fetchText(url, { method: 'POST', body });
  }

  throw new Error(`${url} has more than ${MAX_PAGES} pages`);
};


// LPS lists overlapping guarantee periods. On a day covered by more than one, the period that started last wins.
// The table is turned into rate-change rows, the shape the benchmark loader reads.
export const parseLpsRows = (periods) => {
  if (!Array.isArray(periods) || periods.length === 0) {
    throw new Error('LPS answered without periods');
  }

  const parsed = periods.map((period) => {
    const start = period?.startDate?.slice(0, 10);
    const end = period?.endDate?.slice(0, 10);
    const rates = [period?.rateUmum, period?.rateBpr, period?.rateValas].map(Number);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end || rates.some((rate) => !Number.isFinite(rate))) {
      throw new Error('LPS has a period that is not as expected');
    }

    return { start, end, rates };
  });
  const first = parsed.map((period) => period.start).sort()[0];
  const last = parsed.map((period) => period.end).sort().at(-1);
  const rows = [];
  let previous = '';

  for (let time = Date.parse(first); time <= Date.parse(last); time += DAY_IN_MS) {
    const date = new Date(time).toISOString().slice(0, 10);
    const winner = parsed.filter((period) => period.start <= date && date <= period.end).sort((a, b) => a.start.localeCompare(b.start)).at(-1);

    if (!winner) {
      throw new Error(`LPS has no rate for ${date}`);
    }

    const values = winner.rates.map(String);

    if (values.join(',') !== previous) {
      rows.push([date, ...values]);
      previous = values.join(',');
    }
  }

  return rows;
};

const fetchLpsRows = async () => parseLpsRows(JSON.parse(await fetchText(LPS_URL, { headers: { Accept: 'application/json' } })));

const updateFile = async ({ file, header }, fetchRows) => {
  const filePath = path.join(DATA_DIR, file);
  const storedRows = await readCsvRows(filePath);
  const rows = mergeRowsByDate(storedRows, await fetchRows(storedRows.at(-1)?.[0]));

  await writeFileAtomic(filePath, toCsv(header, rows));

  console.log(`${file}: ${rows.length - storedRows.length} new rows, ${rows.length} in total, newest ${rows.at(-1)[0]}`);
};

// The first refusal. It is for the whole network, so the tasks after it are not tried.
let refusal = null;

const runTask = async (name, task) => {
  if (refusal) {
    return null;
  }

  try {
    await task();

    return null;
  } catch (error) {
    if (error instanceof RefusedError) {
      refusal = error;

      return null;
    }

    return `${name}: ${error.message}`;
  }
};

export const findStaleFiles = (newestByFile, today, maxAgeDays = MAX_AGE_DAYS) => Object.entries(newestByFile)
  .filter(([, newest]) => !(Date.parse(today) - Date.parse(newest) <= maxAgeDays * DAY_IN_MS))
  .map(([file, newest]) => `${file} (${newest})`);

// The container at home brings the rates that GitHub's runners cannot get, so old rates mean that it stopped, or that
// Bank Indonesia changed something. A refusal alone is only a warning.
const checkAge = async () => {
  const files = [USD_IDR.file, ...FX_CURRENCIES.map((currency) => fxSeriesConfig(currency).file)];
  const newestByFile = {};

  for (const file of files) {
    newestByFile[file] = (await readCsvRows(path.join(DATA_DIR, file))).at(-1)?.[0];
  }

  const staleFiles = findStaleFiles(newestByFile, toIsoDay(new Date()));

  const depositRates = { [DEPOSIT_RATES_FILE]: (await readCsvRows(path.join(DATA_DIR, DEPOSIT_RATES_FILE))).at(-1)?.[0] };
  const staleDepositRates = findStaleFiles(depositRates, toIsoDay(new Date()), DEPOSIT_RATES_MAX_AGE_DAYS);

  if (staleDepositRates.length > 0) {
    console.error(`No new deposit rates: ${staleDepositRates.join(', ')}. Check \`scripts/home-fetch.sh --bi\` in the container at home.`);
    process.exitCode = 1;
  }

  if (staleFiles.length > 0) {
    console.error(`No new rates for ${MAX_AGE_DAYS} days: ${staleFiles.join(', ')}. Check \`scripts/home-fetch.sh --bi\` in the container at home.`);
    process.exitCode = 1;
  } else if (refusal) {
    console.log(`::warning::${refusal.message}. The container at home brings the rates.`);
  }
};

// The last days again, because BI can correct them, or everything since the newest stored day after a longer pause.
export const firstDateToFetch = (newest, firstDate, recentStart) => {
  if (newest === undefined) {
    return firstDate;
  }

  return newest < recentStart ? newest : recentStart;
};

const main = async () => {
  const today = new Date();
  const recentStart = toIsoDay(new Date(today.getTime() - JISDOR_RECENT_DAYS * DAY_IN_MS));

  await fs.mkdir(DATA_DIR, { recursive: true });

  const todayIso = toIsoDay(today);
  const failures = [
    await runTask('USD/IDR', () => updateFile(USD_IDR, (newest) => fetchJisdorRows(firstDateToFetch(newest, JISDOR_FIRST_DATE, recentStart), todayIso))),
  ];

  for (const currency of FX_CURRENCIES) {
    failures.push(await runTask(`${currency}/IDR`, () => updateFile(
      fxSeriesConfig(currency),
      (newest) => fetchKursLokalRows(currency, firstDateToFetch(newest, KURS_LOKAL_FIRST_DATE, recentStart), todayIso),
    )));
  }

  failures.push(
    await runTask('BI-Rate', () => updateFile(BI_RATE, (newest) => fetchPagedRows(BI_RATE_URL, parseBiRateRows, newest === undefined))),
    await runTask('Inflation', () => updateFile(INFLATION, (newest) => fetchPagedRows(INFLATION_URL, parseInflationRows, newest === undefined))),
    await runTask('LPS', () => updateFile(LPS_RATE, () => fetchLpsRows())),
  );

  const failedTasks = failures.filter(Boolean);

  console.log(`${requestCount} requests`);

  if (failedTasks.length > 0) {
    console.error(`${failedTasks.length} series failed:\n${failedTasks.join('\n')}`);
    process.exitCode = 1;
  }

  await checkAge();
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
