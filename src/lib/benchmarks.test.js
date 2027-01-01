import assert from 'node:assert/strict';
import { test } from 'node:test';
import { benchmarkAt, bondYieldGroups, depositPoints, inflationAt, rebaseBenchmark, suggestBenchmarkIds } from './benchmarks.js';

test('each fund type is compared with its own category index', () => {
  assert.deepEqual(suggestBenchmarkIds({ type: 'Pasar Uang', currency: 'IDR', sharia: false }), ['bareksa-money-market', 'bi-rate']);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Obligasi', currency: 'IDR', sharia: null }), ['bareksa-fixed-income', 'djppr-sun-10y']);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Terproteksi', currency: 'IDR', sharia: null }), ['bareksa-fixed-income', 'djppr-sun-10y']);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Campuran', currency: 'IDR', sharia: false }), ['bareksa-balanced', 'ihsg']);
});

test('an equity fund is compared with the IHSG, and a sharia one with the Jakarta Islamic Index too', () => {
  assert.deepEqual(suggestBenchmarkIds({ type: 'Saham', currency: 'IDR', sharia: false }), ['ihsg', 'bareksa-equity']);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Saham', currency: 'IDR', sharia: true }), ['ihsg', 'jii', 'bareksa-equity']);
});

test('global funds, USD funds, and types without an index have no suggestion', () => {
  assert.deepEqual(suggestBenchmarkIds({ type: 'Reksadana Global', currency: 'IDR', sharia: null }), []);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Saham', currency: 'USD', sharia: false }), []);
  assert.deepEqual(suggestBenchmarkIds({ type: null, currency: null, sharia: null }), []);
  assert.deepEqual(suggestBenchmarkIds({ type: 'Penyertaan Terbatas', currency: 'IDR', sharia: null }), []);
});

const dailyPoints = (startDate, values) => values.map((value, index) => ({ date: new Date(Date.parse(`${startDate}T00:00:00Z`) + index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), value }));

test('an index is measured to the last day on or before the end date, with the same periods as a fund', () => {
  const series = { id: 'ihsg', kind: 'stock', points: dailyPoints('2026-01-01', Array.from({ length: 100 }, (_, day) => 1000 + day)) };
  const entry = benchmarkAt(series, '2026-03-01');

  assert.equal(entry.end_date, '2026-03-01');
  assert.equal(entry.value, 1059);
  assert.ok(Math.abs(entry.returns.simplereturn['1m'] - (1059 / 1031 - 1)) < 1e-12);
  assert.equal(entry.returns.simplereturn['1y'], undefined);
});

test('an index is measured over the fund\'s window, so its "all" starts where the fund\'s does', () => {
  const series = { id: 'ihsg', kind: 'stock', points: dailyPoints('2026-01-01', Array.from({ length: 100 }, (_, day) => 1000 + day)) };
  const wholeIndex = benchmarkAt(series, '2026-03-01');
  const fundWindow = benchmarkAt(series, '2026-03-01', '2026-02-01');

  assert.ok(Math.abs(wholeIndex.returns.simplereturn.all - (1059 / 1000 - 1)) < 1e-12);
  assert.ok(Math.abs(fundWindow.returns.simplereturn.all - (1059 / 1031 - 1)) < 1e-12);
  assert.ok(Math.abs(fundWindow.returns.simplereturn['1m'] - (1059 / 1031 - 1)) < 1e-12);
  assert.equal(benchmarkAt(series, '2026-03-01', '2025-01-01').returns.simplereturn.all, wholeIndex.returns.simplereturn.all);
});

test('a rate has the value in force on the end date and no returns', () => {
  const series = { id: 'bi-rate', kind: 'rate', points: [{ date: '2026-06-18', value: 5.75 }, { date: '2026-09-23', value: 5.5 }] };

  assert.deepEqual(benchmarkAt(series, '2026-09-01'), { id: 'bi-rate', kind: 'rate', end_date: '2026-06-18', value: 5.75, returns: null });
});

test('a series that starts after the end date gives nothing', () => {
  assert.equal(benchmarkAt({ id: 'ihsg', kind: 'stock', points: [{ date: '2026-01-01', value: 1 }] }, '2025-12-31'), null);
});

test('the latest DJPPR yields are grouped by bond type and sorted by tenor', () => {
  const series = [
    { id: 'djppr-sun-10y', kind: 'rate', points: [{ date: '2026-12-23', value: 6.7 }] },
    { id: 'djppr-sun-5y', kind: 'rate', points: [{ date: '2026-12-23', value: 6.4 }] },
    { id: 'djppr-sbsn-25y', kind: 'rate', points: [{ date: '2026-12-23', value: 7.1 }] },
    { id: 'djppr-sbsn-2y', kind: 'rate', points: [{ date: '2026-12-23', value: 5.9 }] },
    { id: 'djppr-sun-20y', kind: 'stock', points: [{ date: '2026-12-23', value: 8 }] },
    { id: 'bi-rate', kind: 'rate', points: [{ date: '2026-12-23', value: 5 }] },
  ];

  assert.deepEqual(bondYieldGroups(series), [
    {
      code: 'sun',
      tenors: [
        { tenor: 5, value: 6.4, date: '2026-12-23' },
        { tenor: 10, value: 6.7, date: '2026-12-23' },
      ],
    },
    {
      code: 'sbsn',
      tenors: [
        { tenor: 2, value: 5.9, date: '2026-12-23' },
        { tenor: 25, value: 7.1, date: '2026-12-23' },
      ],
    },
  ]);
});

test('an empty or missing bond yield series is left out', () => {
  assert.deepEqual(bondYieldGroups([]), []);
  assert.deepEqual(bondYieldGroups([{ id: 'djppr-sun-5y', kind: 'rate', points: [] }]), []);
});

test('an index drawn over a fund starts at the fund NAV of the range start and keeps its own growth', () => {
  const fund = dailyPoints('2026-01-01', [10, 11, 12, 13]);
  const levels = dailyPoints('2026-01-01', [100, 100, 150, 300]);

  assert.deepEqual(rebaseBenchmark(fund, levels, 1), [null, 11, 16.5, 33]);
});

test('an index uses its last level on or before a fund date, and has none when it stops long before', () => {
  const fund = dailyPoints('2026-01-01', [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]);
  const levels = [{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 110 }];
  const rebased = rebaseBenchmark(fund, levels, 0);

  assert.equal(rebased[0], 10);
  assert.ok(Math.abs(rebased[3] - 11) < 1e-9);
  assert.equal(rebased[9], null);
  assert.equal(rebased[10], null);
});

test('an index with no level near the range start draws nothing', () => {
  const fund = dailyPoints('2026-03-01', [10, 11]);
  const levels = [{ date: '2026-03-15', value: 100 }];

  assert.deepEqual(rebaseBenchmark(fund, levels, 0), [null, null]);
});

// The figures of ten Novembers, and one other month that must not count.
const NOVEMBERS = [3.58, 3.3, 3.23, 3, 1.59, 1.75, 5.42, 2.86, 1.55, 2.72].map((percent, index) => ({ month: `${2016 + index}-11`, percent }));
const INFLATION = [...NOVEMBERS, { month: '2026-10', percent: 9 }, { month: '2026-11', percent: 3.01 }];
const rounded = ({ changes }) => Object.fromEntries(Object.entries(changes).map(([period, change]) => [period, change && Number(change.toFixed(6))]));

test('inflation over some years is a chain of the yearly figures of one month', () => {
  // 1.0301 | × 1.0272 × 1.0155 | × 1.0286 × 1.0542 | × 1.0175 × 1.0159 × 1.03 × 1.0323 × 1.033
  assert.deepEqual(rounded(inflationAt(INFLATION, '2026-12-28')), { '1y': 0.0301, '3y': 0.07452, '5y': 0.165155, '10y': 0.322856 });
  assert.equal(inflationAt(INFLATION, '2026-12-28').month, '2026-11');
});

test('a missing year leaves out only the periods that need it', () => {
  const months = INFLATION.filter(({ month }) => month !== '2023-11');

  assert.deepEqual(rounded(inflationAt(months, '2026-12-28')), { '1y': 0.0301, '3y': 0.07452, '5y': null, '10y': null });
});

test('inflation ends at the month before the date, or one earlier while that figure is not out yet', () => {
  assert.equal(inflationAt(INFLATION, '2026-11-30').month, '2026-10');
  assert.equal(inflationAt(INFLATION, '2027-01-04').month, '2026-11');
  assert.equal(inflationAt(INFLATION, '2027-02-01'), null);

  // A gap with later figures after it is not a figure that still has to come.
  assert.equal(inflationAt([...INFLATION, { month: '2027-01', percent: 3 }], '2027-01-31'), null);
});

test('a deposit grows by the rate of each month after tax, and is renewed on the first day of the next', () => {
  const points = depositPoints([{ month: '2000-12', percent: 50 }, { month: '2001-01', percent: 12 }, { month: '2001-02', percent: 6 }], '2001-03-08');
  const levels = new Map(points.map(({ date, value }) => [date, value]));

  assert.deepEqual(points[0], { date: '2001-01-01', value: 100 });
  // 100 × 12% × 80% × 30/365 on the last day of January.
  assert.equal(levels.get('2001-01-31'), 100.789);
  // 100.81534 × (1 + 6% × 80% × 28/365), and the rate of February also counts for the 7 days after it.
  assert.equal(levels.get('2001-03-01'), 101.1866);
  assert.equal(points.at(-1).date, '2001-03-08');
  assert.equal(levels.get('2001-03-08'), 101.2797);
  // Interest also grows on a Saturday.
  assert.equal(levels.get('2001-01-06'), 100.1315);
});

test('a deposit without a rate for a month before the newest one is an error', () => {
  const rates = [{ month: '2001-01', percent: 12 }, { month: '2001-02', percent: 0 }, { month: '2001-03', percent: 6 }];

  assert.throws(() => depositPoints(rates, '2001-04-02'), /2001-02/);
  assert.throws(() => depositPoints(rates.toSpliced(1, 1), '2001-04-02'), /2001-02/);
  assert.throws(() => depositPoints(rates.slice(2), '2001-04-02'), /2001-01/);
});

test('a deposit stops three months after its newest rate', () => {
  assert.equal(depositPoints([{ month: '2001-01', percent: 6 }], '2003-01-01').at(-1).date, '2001-04-30');
});
