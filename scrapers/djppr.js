// Daily yields of the government bond benchmark series, from the quotes of DJPPR (the debt management office of the
// Ministry of Finance). The quotes come as one PDF for each year and bond type, with every day of that year.
import './browser.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { HttpError, readCsvRows, sleep, toCsv, withRetries, writeFileAtomic } from './lib.js';

const DATA_DIR = path.join(import.meta.dirname, '..', 'data', 'macro');
const LIST_URL = 'https://api-djppr.kemenkeu.go.id/web/api/v1/page?url=daftarkuotasihargasbnseribenchmarkmingguan';
const MEDIA_URL = 'https://api-djppr.kemenkeu.go.id/web/api/v1/media/';
const REQUEST_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://djppr.kemenkeu.go.id/',
  Origin: 'https://djppr.kemenkeu.go.id',
};
const REQUEST_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 120 * 1000;
const HEADER = ['date', 'tenor_year', 'series', 'yield', 'price'];
const FILES = { SUN: 'djppr-sun.csv', SBSN: 'djppr-sbsn.csv' };
// The years up to 2024 are Excel files, and their titles say so. The PDF files start with 2025.
const QUOTE_TITLE = /^Daftar Kuotasi Harga (SUN|SBSN) Seri Benchmark (\d{4})$/;
const TENOR = /^(\d{1,3})\s*Y$/i;
const SERIES_CODE = /^[A-Z]{2,5}\d{3,4}$/;
const PERCENT = /^\d{1,3}(?:[.,]\d+)?%$/;
const PRICE = /^\d{1,3}[.,]\d+$/;

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6, juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12,
};

const pad2 = (value) => String(value).padStart(2, '0');

// The SUN pages write "2-Jan-26", and the SBSN pages "02 Januari 2026".
export const parseQuoteDate = (text) => {
  const match = text.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/) ?? text.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);

  if (!match) {
    return null;
  }

  const month = MONTHS[match[2].toLowerCase()];
  const day = Number(match[1]);
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);

  if (!month || day < 1 || day > 31) {
    return null;
  }

  return `${year}-${pad2(month)}-${pad2(day)}`;
};

const groupLines = (items) => {
  const byY = new Map();

  for (const item of items) {
    const text = String(item.str ?? '').trim();

    if (!text) {
      continue;
    }

    const y = Math.round(item.transform[5]);

    byY.set(y, [...(byY.get(y) ?? []), { x: Math.round(item.transform[4]), str: text }]);
  }

  return [...byY.entries()]
    .map(([y, tokens]) => ({ y, tokens: tokens.sort((a, b) => a.x - b.x) }))
    .sort((a, b) => b.y - a.y);
};

const dateOfLine = (line) => parseQuoteDate(line.tokens[0].str)
  ?? parseQuoteDate(line.tokens.slice(0, 3).map((token) => token.str).join(' '));

const closest = (tokens, x, tolerance) => {
  const nearest = tokens
    .map((token) => ({ token, gap: Math.abs(token.x - x) }))
    .sort((a, b) => a.gap - b.gap)[0];

  return nearest && nearest.gap <= tolerance ? nearest.token : null;
};

const columnsOf = (lines, tenorLine, page) => {
  const tenors = tenorLine.tokens
    .filter((token) => TENOR.test(token.str))
    .map((token) => ({ tenor: Number(token.str.match(TENOR)[1]), x: token.x }))
    .sort((a, b) => a.x - b.x);
  const headerLines = lines.filter((line) => line.y < tenorLine.y && tenorLine.y - line.y <= 130);
  const yieldLine = headerLines.find((line) => line.tokens.filter((token) => token.str.toLowerCase() === 'yield').length === tenors.length);

  if (!yieldLine) {
    throw new Error(`page ${page}: no header of yields for tenors ${tenors.map(({ tenor }) => tenor).join(', ')}`);
  }

  const yields = yieldLine.tokens.filter((token) => token.str.toLowerCase() === 'yield').sort((a, b) => a.x - b.x);

  for (const [index, tenor] of tenors.entries()) {
    const nextX = tenors[index + 1]?.x ?? Infinity;

    if (!(tenor.x < yields[index].x && yields[index].x < nextX)) {
      throw new Error(`page ${page}: the yields do not line up with the tenors`);
    }
  }

  const seriesLine = headerLines.find((line) => line.tokens.some((token) => SERIES_CODE.test(token.str)));
  const codes = seriesLine?.tokens.filter((token) => SERIES_CODE.test(token.str)) ?? [];

  return tenors.map((tenor, index) => {
    const nearest = codes
      .map((token) => ({ str: token.str, gap: Math.abs(token.x - tenor.x) }))
      .sort((a, b) => a.gap - b.gap)[0];

    if (!nearest || nearest.gap > 40) {
      throw new Error(`page ${page}: no series code next to tenor ${tenor.tenor}`);
    }

    return { tenor: tenor.tenor, x: yields[index].x, series: nearest.str };
  });
};

// Reads every quote row of the pages of one file: { date, tenor, series, yield, price }.
export const readQuotePages = (pages) => {
  const rows = [];
  let columns = null;

  for (const [pageIndex, items] of pages.entries()) {
    const page = pageIndex + 1;
    const lines = groupLines(items);
    const tenorLine = lines.find((line) => line.tokens.filter((token) => TENOR.test(token.str)).length >= 2);

    if (tenorLine) {
      columns = columnsOf(lines, tenorLine, page);
    }

    const dataLines = lines.filter((line) => !tenorLine || line.y < tenorLine.y);

    if (!columns && dataLines.some(dateOfLine)) {
      throw new Error(`page ${page} has quote rows but no tenor header`);
    }

    for (const line of dataLines) {
      const date = dateOfLine(line);

      if (!date || !columns) {
        continue;
      }

      for (const column of columns) {
        const yieldToken = closest(line.tokens.filter((token) => PERCENT.test(token.str)), column.x, 15);

        if (!yieldToken) {
          continue;
        }

        const percent = Number(yieldToken.str.replace('%', '').replace(',', '.'));

        if (!(percent > 0 && percent < 30)) {
          throw new Error(`page ${page}, ${date}: unexpected yield ${yieldToken.str}`);
        }

        const priceToken = line.tokens
          .filter((token) => PRICE.test(token.str) && token.x < yieldToken.x && yieldToken.x - token.x <= 80)
          .sort((a, b) => b.x - a.x)[0];

        rows.push({
          date,
          tenor: column.tenor,
          series: column.series,
          yield: percent,
          price: priceToken ? Number(priceToken.str.replace(',', '.')) : null,
        });
      }
    }
  }

  if (rows.length === 0) {
    throw new Error('the quote file has no rows');
  }

  return rows;
};

const readQuotePdf = async (bytes) => {
  const loadingTask = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0, disableFontFace: true });
  const document = await loadingTask.promise;

  try {
    const pages = [];

    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();

      pages.push(content.items);
    }

    return readQuotePages(pages);
  } finally {
    await loadingTask.destroy();
  }
};

// The list page holds its widgets in a JSON string; each quote file is an entry with a title and a media address.
export const quoteDocuments = (page) => {
  const content = JSON.parse(page?.Data?.PageContentLive ?? 'null');
  const documents = new Map();

  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
      }

      return;
    }

    if (!node || typeof node !== 'object') {
      return;
    }

    if (typeof node['@judul'] === 'string' && typeof node['@link'] === 'string') {
      const title = node['@judul'].trim().match(QUOTE_TITLE);

      if (title) {
        const [, kind, year] = title;

        documents.set(`${kind} ${year}`, { kind, year: Number(year), id: node['@link'].trim().split('/').pop() });
      }
    }

    for (const value of Object.values(node)) {
      walk(value);
    }
  };

  walk(content);

  return [...documents.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.year - b.year);
};

// A new row replaces the stored row of the same day and tenor. A missing price keeps the stored one.
export const mergeQuoteRows = (storedRows, newRows) => {
  const byKey = new Map(storedRows.map((row) => [`${row[0]}|${Number(row[1])}`, row]));

  for (const { date, tenor, series, yield: percent, price } of newRows) {
    const stored = byKey.get(`${date}|${tenor}`);

    byKey.set(`${date}|${tenor}`, [
      date,
      String(tenor),
      series || stored?.[2] || '',
      percent.toFixed(2),
      price === null ? stored?.[4] ?? '' : price.toFixed(2),
    ]);
  }

  return [...byKey.values()].sort((a, b) => a[0].localeCompare(b[0]) || Number(a[1]) - Number(b[1]));
};

let requestCount = 0;

const request = (url) => withRetries(async () => {
  requestCount++;

  try {
    const response = await fetch(url, {
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new HttpError(url, response.status, response.statusText);
    }

    return response;
  } finally {
    await sleep(REQUEST_DELAY_MS);
  }
});

const main = async () => {
  await fs.mkdir(DATA_DIR, { recursive: true });

  const response = await request(LIST_URL);
  const documents = quoteDocuments(await response.json());

  if (documents.length === 0) {
    throw new Error('DJPPR lists no yearly quote file');
  }

  const rowsByKind = new Map(Object.keys(FILES).map((kind) => [kind, []]));

  for (const doc of documents) {
    const bytes = new Uint8Array(await (await request(`${MEDIA_URL}${doc.id}`)).arrayBuffer());
    const rows = await readQuotePdf(bytes);
    const wrongYear = rows.find((row) => Number(row.date.slice(0, 4)) !== doc.year);

    if (wrongYear) {
      throw new Error(`${doc.kind} ${doc.year} has a row of ${wrongYear.date}`);
    }

    rowsByKind.get(doc.kind).push(...rows);
  }

  for (const [kind, file] of Object.entries(FILES)) {
    const fresh = rowsByKind.get(kind);

    if (fresh.length === 0) {
      throw new Error(`DJPPR lists no ${kind} quote rows`);
    }

    const filePath = path.join(DATA_DIR, file);
    const stored = await readCsvRows(filePath);
    const rows = mergeQuoteRows(stored, fresh);

    await writeFileAtomic(filePath, toCsv(HEADER, rows));

    console.log(`${kind}: ${rows.length - stored.length} new rows, ${rows.length} in total, newest ${rows.at(-1)[0]}`);
  }

  console.log(`${requestCount} requests`);
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
