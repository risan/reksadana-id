import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCoinbaseCandleRows, parseYahooChartRows } from './assets.js';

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

  assert.deepEqual(parseYahooChartRows(json, '2026-12-16'), [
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
