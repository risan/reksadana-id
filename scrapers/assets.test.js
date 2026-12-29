import assert from 'node:assert/strict';
import test from 'node:test';
import { goldRupiahRows, parseCoinbaseCandleRows, parseYahooChartRows } from './assets.js';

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

test('gold in rupiah belongs to the day before nbp.pl publishes it, with the rates of that day', () => {
  const prices = [['2026-12-28', 481.18], ['2026-12-29', 480.08]];
  const dollarRates = [['2026-12-23', 4.1542], ['2026-12-28', 4.1433], ['2026-12-29', 4.1538]];

  assert.deepEqual(goldRupiahRows({ prices, dollarRates, rupiahRates: [['2026-12-22', '18400'], ['2026-12-23', '18442'], ['2026-12-28', '18458']] }), [
    ['2026-12-23', '2136132'],
    ['2026-12-28', '2138710'],
  ]);
  // A holiday in Indonesia: the last rate counts. The 28th waits, because its rate can still come.
  assert.deepEqual(goldRupiahRows({ prices, dollarRates, rupiahRates: [['2026-12-22', '18400'], ['2026-12-24', '18450']] }), [
    ['2026-12-23', '2131268'],
  ]);
});

test('gold without an earlier rate has no row, and a wrong value stops the run', () => {
  const rates = { dollarRates: [['2026-12-28', 4.1433]], rupiahRates: [['2026-12-28', '18458']] };

  assert.deepEqual(goldRupiahRows({ prices: [['2026-12-28', 481.18]], ...rates }), []);
  assert.deepEqual(goldRupiahRows({ prices: [['2026-12-29', 480.08]], dollarRates: rates.dollarRates, rupiahRates: [] }), []);

  for (const wrong of [['2026-12-29', undefined], ['2026-12-29', 0], ['29-12-2026', 480.08], [undefined, 480.08]]) {
    assert.throws(() => goldRupiahRows({ prices: [wrong], ...rates }), /not as expected/);
  }
});
