import assert from 'node:assert/strict';
import test from 'node:test';
import { goldNotice, goldRupiahRows, parseCoinbaseCandleRows, parseGaleri24Rows, parsePegadaianRows, parseYahooChartRows, startDateOf } from './assets.js';

test('Yahoo chart rows read daily closes, round float noise, and drop null, zero, and weekend bars', () => {
  const json = {
    chart: {
      result: [{
        timestamp: [
          Date.parse('2026-12-11T05:00:00Z') / 1000, // Friday
          Date.parse('2026-12-12T05:00:00Z') / 1000, // Saturday (skipped)
          Date.parse('2026-12-14T05:00:00Z') / 1000, // Monday
          Date.parse('2026-12-15T05:00:00Z') / 1000, // Tuesday (null close, skipped)
          Date.parse('2026-12-16T05:00:00Z') / 1000, // Wednesday (zero close, skipped)
        ],
        indicators: {
          quote: [{
            close: [3743.699951171875, 3750, 3689.60009765625, null, 0],
          }],
        },
      }],
      error: null,
    },
  };

  assert.deepEqual(parseYahooChartRows(json, '2026-12-17'), [
    ['2026-12-11', '3743.7'],
    ['2026-12-14', '3689.6'],
  ]);
});

test('Yahoo chart rows drop the unfinished day, whose close is only the price so far', () => {
  const timestamp = [Date.parse('2026-12-14T05:00:00Z') / 1000, Date.parse('2026-12-15T05:00:00Z') / 1000];
  const json = { chart: { result: [{ timestamp, indicators: { quote: [{ close: [3689.6, 3690.8] }] } }] } };

  assert.deepEqual(parseYahooChartRows(json, '2026-12-15'), [['2026-12-14', '3689.6']]);
});

test('Yahoo chart errors and missing series throw', () => {
  assert.throws(() => parseYahooChartRows({ chart: { result: null, error: { code: 'Not Found', description: 'No data' } } }), /No data/);
  assert.throws(() => parseYahooChartRows({ chart: { result: [{}], error: null } }), /no daily closes/);
});

test('Coinbase candles take the daily close, sort oldest first, and drop the in-progress UTC day', () => {
  const candles = [
    [Date.parse('2026-12-16T00:00:00Z') / 1000, 42450, 45191.69, 44237.8, 44061.02, 20000],
    [Date.parse('2026-12-15T00:00:00Z') / 1000, 43628.88, 46130.48, 45702.55, 44237.8, 20906],
    [Date.parse('2026-12-14T00:00:00Z') / 1000, 45000, 48001.9, 47568.4, 45702.56, 12555],
    [Date.parse('2026-12-13T00:00:00Z') / 1000, 0, 0, 0, 0, 0],
  ];

  assert.deepEqual(parseCoinbaseCandleRows(candles, '2026-12-16'), [
    ['2026-12-14', '45702.56'],
    ['2026-12-15', '44237.8'],
  ]);
});

test('a Coinbase answer that is not a list throws', () => {
  assert.throws(() => parseCoinbaseCandleRows({ message: 'rate limit' }, '2026-12-16'), /not a candle list/);
});

const GOLD = {
  prices: [['2026-12-23', 479.12], ['2026-12-28', 481.18], ['2026-12-29', 480.08]],
  dollarRates: [['2026-12-23', 4.1542], ['2026-12-28', 4.1433], ['2026-12-29', 4.1538]],
  rupiahRates: [['2026-12-22', '18400'], ['2026-12-23', '18442'], ['2026-12-28', '18458']],
};
const without = (rows, date) => rows.filter(([day]) => day !== date);

test('gold in rupiah belongs to the day before nbp.pl publishes it, with the rates of that day', () => {
  assert.deepEqual(goldRupiahRows(GOLD), [['2026-12-23', '2136132'], ['2026-12-28', '2138710']]);
});

test('gold waits for a late rate of Bank Indonesia, and uses the last one on a holiday', () => {
  assert.deepEqual(goldRupiahRows({ ...GOLD, rupiahRates: [['2026-12-22', '18400'], ['2026-12-24', '18450']] }), [['2026-12-23', '2131268']]);
  assert.deepEqual(goldRupiahRows({ ...GOLD, rupiahRates: [] }), []);

  // 14 days are a long holiday, and 15 days are a gap.
  assert.equal(goldRupiahRows({ ...GOLD, rupiahRates: [['2026-12-09', '18400'], ['2026-12-28', '18458']] }).length, 2);
  assert.deepEqual(goldRupiahRows({ ...GOLD, rupiahRates: [['2026-12-08', '18400'], ['2026-12-28', '18458']] }), [['2026-12-28', '2138710']]);
});

test('gold with a missing dollar rate, or a double or wrong value of nbp.pl, stops, so a stored price stays', () => {
  const { prices, dollarRates } = GOLD;

  for (const wrong of [without(dollarRates, '2026-12-28'), []]) {
    assert.throws(() => goldRupiahRows({ ...GOLD, dollarRates: wrong }), /misses the dollar rate of 2026-12-2[38]/);
  }

  // Without the gold price of the 28th, that of the 29th still belongs to the 28th.
  assert.deepEqual(goldRupiahRows({ ...GOLD, prices: without(prices, '2026-12-28') }), [['2026-12-28', '2138710']]);

  for (const wrong of [
    { prices: [...prices, prices[2]] },
    { dollarRates: dollarRates.toReversed() },
    { prices: [['2026-12-28', undefined]] },
    { prices: [['2026-12-28', 0]] },
    { dollarRates: [['28-12-2026', 4.1433]] },
  ]) {
    assert.throws(() => goldRupiahRows({ ...GOLD, ...wrong }), /not as expected/);
  }

  // The dollar rate of today can come out after the gold price of today.
  assert.equal(goldRupiahRows({ ...GOLD, dollarRates: without(dollarRates, '2026-12-29') }).length, 2);
});

test('a run after a long stop starts at the last stored day', () => {
  assert.equal(startDateOf([], '2013-05-20', '2026-11-30'), '2013-05-20');
  assert.equal(startDateOf([['2026-11-20', '1']], '2013-05-20', '2026-11-30'), '2026-11-20');
  assert.equal(startDateOf([['2026-12-28', '1']], '2013-05-20', '2026-11-30'), '2026-11-30');
});

test('the notice has the source, the change and the date', () => {
  assert.match(goldNotice('2026-12-28'), /Source: nbp\.pl.*We modified the data.*Data updated as at 28\.12\.2026\./s);
});

test('Galeri 24 rows resolve the Nuxt payload and keep only active 1-gram GALERI 24 selling prices', () => {
  const data = [
    { goldPrice: 1 },
    [2, 8, 9],
    { vendorName: 3, denomination: 4, date: 5, sellingPrice: 6, status: 7 },
    'GALERI 24',
    '1',
    '2027-01-01',
    '2302000',
    '1',
    { vendorName: 'ANTAM', denomination: '1', date: '2027-01-01', sellingPrice: '2449000', status: '1' },
    { vendorName: 'GALERI 24', denomination: '0.5', date: '2027-01-01', sellingPrice: '1207000', status: '1' },
  ];
  const html = `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify(data)}</script>`;

  assert.deepEqual(parseGaleri24Rows(html), [['2027-01-01', '2302000']]);
});

test('Galeri 24 rejects a page without usable prices', () => {
  assert.throws(() => parseGaleri24Rows('<html></html>'), /no price data/);
  assert.throws(() => parseGaleri24Rows(`<script id="__NUXT_DATA__">[{"goldPrice":1},[]]</script>`), /no 1-gram/);
});

const PEGADAIAN_CHART = {
  responseCode: '2000000100',
  data: {
    allGrafik: [
      {
        tipe: 'jual',
        timeInterval: 7,
        jsonFluktuasi: {
          priceList: [{ harga: '22400', unit: '0.01', lastUpdate: '2027-01-01 00:00:00' }],
        },
      },
      {
        tipe: 'beli',
        timeInterval: 360,
        jsonFluktuasi: {
          priceList: [
            { harga: '21720', unit: '0.01', lastUpdate: '2027-01-01 00:00:00' },
            { harga: '21820', unit: '0.01', lastUpdate: '2026-12-31 00:00:00' },
          ],
        },
      },
      {
        tipe: 'jual',
        timeInterval: 360,
        jsonFluktuasi: {
          priceList: [
            { harga: '22400', unit: '0.01', lastUpdate: '2027-01-01 00:00:00' },
            { harga: '22240', unit: '0.01', lastUpdate: '2026-12-31 00:00:00' },
            { harga: '22300', unit: '0.01', lastUpdate: '2026-12-30 00:00:00' },
            { harga: '0', unit: '0.01', lastUpdate: '2026-12-29 00:00:00' },
            { harga: '22400', unit: '0.01', lastUpdate: 'not a date' },
          ],
        },
      },
    ],
  },
};

test('Pegadaian rows take the selling or buyback prices per gram, oldest first, from the longest list', () => {
  assert.deepEqual(parsePegadaianRows(PEGADAIAN_CHART, 'jual'), [
    ['2026-12-30', '2230000'],
    ['2026-12-31', '2224000'],
    ['2027-01-01', '2240000'],
  ]);
  assert.deepEqual(parsePegadaianRows(PEGADAIAN_CHART, 'beli'), [
    ['2026-12-31', '2182000'],
    ['2027-01-01', '2172000'],
  ]);
});

test('Pegadaian rejects an answer without a chart, an unexpected unit, or the wrong price kind', () => {
  assert.throws(() => parsePegadaianRows({ responseDesc: 'Error' }, 'jual'), /no chart: Error/);
  assert.throws(() => parsePegadaianRows(PEGADAIAN_CHART, 'other'), /no other price/);

  const wrongUnit = structuredClone(PEGADAIAN_CHART);

  wrongUnit.data.allGrafik[2].jsonFluktuasi.priceList[0].unit = '1';
  assert.throws(() => parsePegadaianRows(wrongUnit, 'jual'), /not per 0.01 gram: 1/);
});
