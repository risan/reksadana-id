import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import fs from 'node:fs/promises';
import { computeReturns, dividendEvents, pickNavHistory } from '../src/lib/series.js';
import { scrapeFund, updateChart, withServingHost, withWorkingUrl } from './bibit.js';

const linkTo = (file) => withWorkingUrl({ name: 'x.pdf', file }).file;

test('the region form of the S3 host moves to the CDN host, which serves those older files', () => {
  assert.equal(linkTo('https://bibit.s3.ap-southeast-1.amazonaws.com/prospectus/a.pdf'), 'https://assets.bibit.id/prospectus/a.pdf');
  assert.equal(linkTo('https://bibit.s3-ap-southeast-1.amazonaws.com/factsheets/a.pdf'), 'https://assets.bibit.id/factsheets/a.pdf');
});

test('the plain S3 host stays, because the CDN host answers 403 for the newer files on it', () => {
  assert.equal(linkTo('https://bibit.s3.amazonaws.com/prospectus/Prospektus_Trim_Kas_USD_Maret_2026.pdf'), 'https://bibit.s3.amazonaws.com/prospectus/Prospektus_Trim_Kas_USD_Maret_2026.pdf');
});

test('a link on the CDN host, and a document without a link, stay as they are', () => {
  assert.equal(linkTo('https://assets.bibit.id/prospectus/a.pdf'), 'https://assets.bibit.id/prospectus/a.pdf');
  assert.deepEqual(withWorkingUrl({ name: 'x.pdf', file: null }), { name: 'x.pdf', file: null });
});

const SLASH_LINK = 'https://assets.bibit.id/factsheets%2FA_2021.pdf';
const S3_LINK = 'https://bibit.s3.amazonaws.com/factsheets/A_2021.pdf';

// A URL that is not in the list cannot be reached.
const answerWith = (statusByUrl) => mock.method(globalThis, 'fetch', async (url) => {
  if (!(url in statusByUrl)) {
    throw new Error('unreachable');
  }

  return { status: statusByUrl[url] };
});

test('a link with an encoded slash moves to the S3 host when only that host serves the file', async (context) => {
  context.after(() => mock.restoreAll());
  answerWith({ [SLASH_LINK]: 403, [S3_LINK]: 200 });

  assert.deepEqual(await withServingHost({ name: 'a', file: SLASH_LINK }), { name: 'a', file: S3_LINK });
});

test('a link with an encoded slash stays when the CDN host serves it, when neither host does, and when the S3 host cannot be reached', async (context) => {
  context.after(() => mock.restoreAll());

  answerWith({ [SLASH_LINK]: 200 });
  assert.equal((await withServingHost({ file: SLASH_LINK })).file, SLASH_LINK);

  mock.restoreAll();
  answerWith({ [SLASH_LINK]: 403, [S3_LINK]: 403 });
  assert.equal((await withServingHost({ file: SLASH_LINK })).file, SLASH_LINK);

  mock.restoreAll();
  answerWith({ [SLASH_LINK]: 403 });
  assert.equal((await withServingHost({ file: SLASH_LINK })).file, SLASH_LINK);
});

test('a link without an encoded slash is not asked about', async (context) => {
  context.after(() => mock.restoreAll());
  const fetchMock = answerWith({});

  assert.equal((await withServingHost({ file: 'https://assets.bibit.id/factsheets/A_2021.pdf' })).file, 'https://assets.bibit.id/factsheets/A_2021.pdf');
  assert.equal((await withServingHost({ file: null })).file, null);
  assert.equal(fetchMock.mock.callCount(), 0);
});

// Every file the scraper reads and writes lives in `files`, and every API answer comes from `answers`.
const fakeScrape = (t, files, answers) => {
  const missing = () => Object.assign(new Error('no such file'), { code: 'ENOENT' });
  const keyOf = (file) => file.split('/data/bibit/').at(-1);

  t.mock.method(fs, 'readFile', async (file) => files.get(keyOf(file)) ?? Promise.reject(missing()));
  t.mock.method(fs, 'access', async (file) => (files.has(keyOf(file)) ? undefined : Promise.reject(missing())));
  t.mock.method(fs, 'writeFile', async (file, text) => files.set(keyOf(file), text));
  t.mock.method(fs, 'rename', async (from, to) => files.set(keyOf(to), files.get(keyOf(from))));
  t.mock.method(globalThis, 'fetch', async (url) => Response.json({ data: answers(url.pathname) }));

  return files;
};

const chartOf = (...points) => ({ chart: points.map(([date, value]) => ({ formated_date: date, value, value_adjusted: value })) });

test('a chart that stops before the fund list date still gets the list NAV', async (t) => {
  const files = fakeScrape(t, new Map(), (pathname) => (pathname.endsWith('/chart') ? chartOf(['2026-05-18', 1000], ['2026-05-19', 1001]) : []));

  await scrapeFund({ symbol: 'TEST1', nav: { date: '2026-12-28', value: 1100 } });

  assert.equal(files.get('nav/TEST1.csv'), 'date,nav,nav_adjusted\n2026-05-18,1000,1000\n2026-05-19,1001,1001\n2026-12-28,1100,\n');
});

test('a full chart replaces the stored rows of its date range and keeps the others', async (t) => {
  const stored = 'date,nav,nav_adjusted\n2020-01-02,900,900\n2026-05-18,1,1\n2026-05-19,2,\n2026-12-28,1100,\n';
  const files = fakeScrape(t, new Map([['nav/TEST1.csv', stored]]), () => chartOf(['2026-05-18', 1000], ['2026-05-20', 1002]));

  const end = await updateChart({ file: '/data/bibit/nav/TEST1.csv', pathname: '/products/TEST1/chart', header: ['date', 'nav', 'nav_adjusted'], toRow: (point) => [point.formated_date, point.value, point.value_adjusted], forceFull: true });

  assert.deepEqual(end, { end: '2026-05-20', coversAdjusted: false });
  assert.equal(files.get('nav/TEST1.csv'), 'date,nav,nav_adjusted\n2020-01-02,900,900\n2026-05-18,1000,1000\n2026-05-20,1002,1002\n2026-12-28,1100,\n');
});

const storedHistory = (files) => files.get('nav/TEST1.csv').trim().split('\n').slice(1).map((line) => {
  const [date, nav, adjusted] = line.split(',');

  return { date, nav: Number(nav), nav_adjusted: adjusted === '' ? null : Number(adjusted) };
});

test('a list NAV after the end of the chart leaves the other sources\' days between them, also when its date is not new', async (t) => {
  const stored = 'date,nav,nav_adjusted\n2026-05-18,1000,1000\n2026-05-19,1001,1001\n';
  const fund = { symbol: 'TEST1', nav: { date: '2026-12-28', value: 1100 } };
  const files = fakeScrape(t, new Map([['nav/TEST1.csv', stored], ['funds/TEST1.json', JSON.stringify(fund)], ['documents/TEST1.json', '{}']]), () => []);

  await scrapeFund(fund);

  const bareksa = [['2026-05-20', 1002], ['2026-11-27', 1050], ['2026-12-24', 1090], ['2026-12-28', 1099]].map(([date, nav]) => ({ date, nav }));
  const history = pickNavHistory({ nav: storedHistory(files), bareksa: { nav: bareksa, aum: [], units: [] } });

  assert.deepEqual(history.points.map(({ date, value }) => [date, value]), [['2026-05-18', 1000], ['2026-05-19', 1001], ['2026-05-20', 1002], ['2026-11-27', 1050], ['2026-12-24', 1090], ['2026-12-28', 1100]]);
  assert.deepEqual(Object.keys(computeReturns(history).simplereturn).filter((period) => period === '1d' || period === '1m'), ['1d', '1m']);
});

test('a truncated chart after a dividend leaves no adjusted NAV of the old basis, and the next full chart restores them', async (t) => {
  const stored = 'date,nav,nav_adjusted\n2026-05-18,100,90\n2026-05-19,100,90\n2026-05-20,100,90\n';
  const fund = { symbol: 'TEST1', is_has_dividend: 1, nav: { date: '2026-05-20', value: 100 } };
  let chart = chartOf(['2026-05-18', 100], ['2026-05-19', 100]);
  chart.chart.forEach((point) => point.value_adjusted = 81);
  const files = fakeScrape(t, new Map([['nav/TEST1.csv', stored]]), (pathname) => (pathname.endsWith('/chart') ? chart : [{ date: 'new', value: 10 }]));

  await scrapeFund(fund);

  assert.equal(files.get('nav/TEST1.csv'), 'date,nav,nav_adjusted\n2026-05-18,100,81\n2026-05-19,100,81\n2026-05-20,100,\n');
  assert.deepEqual(dividendEvents({ nav: storedHistory(files) }, { points: [] }), []);
  assert.equal(files.has('dividends/TEST1.json'), false);

  chart = chartOf(['2026-05-18', 100], ['2026-05-19', 100], ['2026-05-20', 100]);
  chart.chart.forEach((point) => point.value_adjusted = 81);

  await scrapeFund(fund);

  assert.equal(files.get('nav/TEST1.csv'), 'date,nav,nav_adjusted\n2026-05-18,100,81\n2026-05-19,100,81\n2026-05-20,100,81\n');
  assert.equal(files.has('dividends/TEST1.json'), true);
});
