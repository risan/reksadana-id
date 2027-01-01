import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { findNextPageTarget, findStaleFiles, firstDateToFetch, isRefusal, parseBiRateRows, parseInflationRows, parseJisdorRows, parseKursLokalRows, parseLpsRows } from './macro.js';
import { readFormFields } from './lib.js';

const readFixture = (name) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');

test('JISDOR rows are the sell rate per day, and a day without a rate is skipped', () => {
  assert.deepEqual(parseJisdorRows(readFixture('jisdor.xml')), [
    ['2026-10-09', '17884'],
    ['2026-10-08', '17890.5'],
  ]);

  const typingError = '<Table diffgr:id="x"><beli_subkursasing>18500</beli_subkursasing><jual_subkursasing>18400</jual_subkursasing><tgl_subkursasing>2026-10-07T00:00:00+07:00</tgl_subkursasing></Table>';

  assert.deepEqual(parseJisdorRows(typingError), []);
});

test('Kurs Transaksi BI rows compute the midpoint per unit, keep buy and sell, and skip zero rows', () => {
  assert.deepEqual(parseKursLokalRows(readFixture('kurs-lokal.xml')), [
    ['2026-12-16', '14182.535', '14111.08', '14253.99'],
    ['2026-12-15', '119', '118', '120'],
  ]);
});

test('a Kurs Transaksi BI row with a buy rate above its sell rate is a typing error and is skipped', () => {
  const row = (date, buy, sell) => `<Table diffgr:id="x"><nil_subkurslokal>1</nil_subkurslokal><beli_subkurslokal>${buy}</beli_subkurslokal><jual_subkurslokal>${sell}</jual_subkurslokal><tgl_subkurslokal>${date}T00:00:00+07:00</tgl_subkurslokal></Table>`;

  assert.deepEqual(parseKursLokalRows(row('2009-04-15', 3998.06, 3030.49) + row('2009-04-16', 3000, 3030)), [
    ['2009-04-16', '3015', '3000', '3030'],
  ]);
});

test('BI-Rate rows carry the decision date as an ISO date and the rate as a number', () => {
  assert.deepEqual(parseBiRateRows(readFixture('bi-rate.html')), [
    ['2026-09-23', '5.75'],
    ['2026-08-19', '5.75'],
    ['2026-07-22', '5.75'],
    ['2026-06-18', '5.75'],
  ]);
});

test('inflation rows are months, and the placeholder month before the series starts is dropped', () => {
  assert.deepEqual(parseInflationRows(readFixture('inflation.html')), [
    ['2003-01', '8.68'],
    ['2026-08', '3.19'],
    ['2026-07', '2.88'],
  ]);
});

test('a row with attributes is still a row, and a decimal comma is a dot', () => {
  const html = '<table><tr class="table-header"><td>Tanggal</td><td>Rate</td></tr>'
    + '<tr class=\'table-body-om\'><td>1</td><td class="text-center">18 November 2026</td><td class="text-center">6,00 %</td><td>Lihat</td></tr>'
    + '<tr class=\'table-body-om\'><td>1</td><td class="text-center">November 2026</td><td class="text-center">3,01 %</td><td>Lihat</td></tr></table>';

  assert.deepEqual(parseBiRateRows(html), [['2026-11-18', '6']]);
  assert.deepEqual(parseInflationRows(html), [['2026-11', '3.01']]);
});

test('the next page is the link with the next number, else the "..." link after the current number', () => {
  const firstWindow = readFixture('bi-rate.html');

  assert.match(findNextPageTarget(firstWindow), /DataPagerBI7DRR\$ctl01\$ctl01$/);
  assert.match(findNextPageTarget(readFixture('inflation.html')), /DataPagerDataInflasi\$ctl01\$ctl05$/);
});

test('the "..." link before the current number goes back, so it is never the next page', () => {
  const lastWindow = '<span class="pagination"><a href="javascript:__doPostBack(&#39;x$DataPager$ctl00$ctl00&#39;,&#39;&#39;)">...</a>&nbsp;<span class="page-link--custom active">15</span></span>';

  assert.equal(findNextPageTarget(lastWindow), null);
});

test('the form fields are the inputs a browser sends, without buttons', () => {
  const fields = readFormFields(readFixture('bi-rate.html'));

  assert.equal(fields.get('__VIEWSTATE'), 'abc+123');
  assert.equal(fields.get('__EVENTTARGET'), '');
  assert.equal(fields.has('ctl00$TextBoxDateStart'), true);
  assert.equal(fields.has('ctl00$ButtonSearch'), false);
});

test('a refusal page is not an empty answer', () => {
  assert.equal(isRefusal('<h1>Akses Ditolak</h1> URL yang Anda minta ditolak.'), true);
  assert.equal(isRefusal(readFixture('jisdor.xml')), false);
});

test('every rate that has no new day for more than 14 days is named', () => {
  const newest = { 'usd-idr.csv': '2026-12-28', 'eur-idr.csv': '2026-12-15', 'chf-idr.csv': '2026-12-14', 'sgd-idr.csv': undefined };

  assert.deepEqual(findStaleFiles(newest, '2026-12-29'), ['chf-idr.csv (2026-12-14)', 'sgd-idr.csv (undefined)']);
  assert.deepEqual(findStaleFiles({ 'deposit-rates.csv': '2026-10' }, '2027-01-29', 120), []);
  assert.deepEqual(findStaleFiles({ 'deposit-rates.csv': '2026-10' }, '2027-01-30', 120), ['deposit-rates.csv (2026-10)']);
});

test('a pause of more than a month is filled from the newest stored day', () => {
  assert.equal(firstDateToFetch(undefined, '2013-01-01', '2026-11-29'), '2013-01-01');
  assert.equal(firstDateToFetch('2026-12-28', '2013-01-01', '2026-11-29'), '2026-11-29');
  assert.equal(firstDateToFetch('2026-09-01', '2013-01-01', '2026-11-29'), '2026-09-01');
});

test('LPS periods overlap, so the one that started last wins, and only changes become rows', () => {
  const periods = [
    { startDate: '2025-06-01T00:00:00', endDate: '2025-09-30T00:00:00', rateUmum: 4.0, rateBpr: 6.5, rateValas: 2.25 },
    { startDate: '2025-08-28T00:00:00', endDate: '2025-09-30T00:00:00', rateUmum: 3.75, rateBpr: 6.25, rateValas: 2.25 },
  ];

  assert.deepEqual(parseLpsRows(periods), [
    ['2025-06-01', '4', '6.5', '2.25'],
    ['2025-08-28', '3.75', '6.25', '2.25'],
  ]);
});

test('LPS rejects an empty, invalid, or gapped table', () => {
  assert.throws(() => parseLpsRows([]), /without periods/);
  assert.throws(() => parseLpsRows([{ startDate: 'x', endDate: '2025-01-01', rateUmum: 1, rateBpr: 1, rateValas: 1 }]), /not as expected/);
  assert.throws(() => parseLpsRows([
    { startDate: '2025-01-01T00:00:00', endDate: '2025-01-01T00:00:00', rateUmum: 1, rateBpr: 1, rateValas: 1 },
    { startDate: '2025-01-03T00:00:00', endDate: '2025-01-03T00:00:00', rateUmum: 1, rateBpr: 1, rateValas: 1 },
  ]), /no rate for 2025-01-02/);
});
