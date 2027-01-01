import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeQuoteRows, parseQuoteDate, quoteDocuments, readQuotePages } from './djppr.js';

const item = (str, x, y) => ({ str, transform: [0, 0, 0, 0, x, y, 0, 0] });

const SUN_HEADER = [
  item('5 Y', 252, 520),
  item('10 Y', 371, 520),
  item('15 Y', 493, 520),
  item('20 Y', 615, 520),
  item('FR0109', 243, 507),
  item('FR0108', 365, 507),
  item('FR0106', 487, 507),
  item('FR0107', 608, 507),
  item('Tanggal/ Date', 123, 494),
  item('Harga/ Price', 202, 467),
  item('Yield', 279, 467),
  item('Harga/ Price', 324, 467),
  item('Yield', 400, 467),
  item('Harga/ Price', 445, 467),
  item('Yield', 522, 467),
  item('Harga/ Price', 567, 467),
  item('Yield', 644, 467),
];

const sunRow = (date, values, y = 453) => [
  item(date, 135, y),
  ...values.flatMap(([price, percent], index) => [
    item(price, 225 + index * 121, y),
    item(percent, 276 + index * 122, y),
  ]),
];

test('SUN quote rows take the yield and price of every tenor, with the series named in the header', () => {
  const pages = [[
    ...SUN_HEADER,
    ...sunRow('2-Jan-26', [['102.02', '5.43%'], ['103.45', '6.05%'], ['107.26', '6.36%'], ['107.23', '6.47%']]),
    ...sunRow('5-Jan-26', [['102.00', '5.43%'], ['103.34', '6.06%']], 440),
  ]];

  assert.deepEqual(readQuotePages(pages), [
    { date: '2026-01-02', tenor: 5, series: 'FR0109', yield: 5.43, price: 102.02 },
    { date: '2026-01-02', tenor: 10, series: 'FR0108', yield: 6.05, price: 103.45 },
    { date: '2026-01-02', tenor: 15, series: 'FR0106', yield: 6.36, price: 107.26 },
    { date: '2026-01-02', tenor: 20, series: 'FR0107', yield: 6.47, price: 107.23 },
    { date: '2026-01-05', tenor: 5, series: 'FR0109', yield: 5.43, price: 102 },
    { date: '2026-01-05', tenor: 10, series: 'FR0108', yield: 6.06, price: 103.34 },
  ]);
});

test('SBSN quote rows read Indonesian dates and comma decimals', () => {
  const pages = [[
    item('2 Y', 209, 689),
    item('4 Y', 300, 689),
    item('13 Y', 386, 689),
    item('25 Y', 472, 689),
    item('PBS030', 203, 680),
    item('PBS040', 293, 680),
    item('PBS034', 382, 680),
    item('PBS038', 468, 680),
    item('Price', 185, 650),
    item('Yield', 231, 650),
    item('Price', 273, 650),
    item('Yield', 319, 650),
    item('Price', 364, 650),
    item('Yield', 407, 650),
    item('Price', 450, 650),
    item('Yield', 493, 650),
    item('02 Januari 2026', 101, 640),
    item('101,77', 183, 640),
    item('5,12%', 229, 640),
    item('97,81', 273, 640),
    item('5,52%', 317, 640),
    item('101,44', 362, 640),
    item('6,34%', 406, 640),
    item('101,89', 448, 640),
    item('6,72%', 491, 640),
  ]];

  assert.deepEqual(readQuotePages(pages), [
    { date: '2026-01-02', tenor: 2, series: 'PBS030', yield: 5.12, price: 101.77 },
    { date: '2026-01-02', tenor: 4, series: 'PBS040', yield: 5.52, price: 97.81 },
    { date: '2026-01-02', tenor: 13, series: 'PBS034', yield: 6.34, price: 101.44 },
    { date: '2026-01-02', tenor: 25, series: 'PBS038', yield: 6.72, price: 101.89 },
  ]);
});

test('a page without a header keeps the columns of the page before it', () => {
  const pages = [
    [...SUN_HEADER, ...sunRow('2-Jan-26', [['102.02', '5.43%'], ['103.45', '6.05%'], ['107.26', '6.36%'], ['107.23', '6.47%']])],
    [...sunRow('5-Jan-26', [['102.00', '5.43%'], ['103.34', '6.06%'], ['107.39', '6.35%'], ['107.20', '6.48%']])],
  ];

  assert.equal(readQuotePages(pages).length, 8);
});

test('a header that does not line up with its rows throws instead of shifting the yields', () => {
  const misaligned = [
    item('5 Y', 252, 520),
    item('10 Y', 371, 520),
    item('FR0109', 243, 507),
    item('FR0108', 365, 507),
    item('Yield', 279, 467),
    item('Yield', 250, 467),
    item('2-Jan-26', 135, 453),
    item('5.43%', 276, 453),
  ];

  assert.throws(() => readQuotePages([misaligned]), /line up/);

  const missingYield = [
    item('5 Y', 252, 520),
    item('10 Y', 371, 520),
    item('FR0109', 243, 507),
    item('FR0108', 365, 507),
    item('Yield', 279, 467),
    item('2-Jan-26', 135, 453),
    item('5.43%', 276, 453),
  ];

  assert.throws(() => readQuotePages([missingYield]), /no header of yields/);
});

test('quote rows without any header throw', () => {
  assert.throws(() => readQuotePages([[item('2-Jan-26', 135, 453), item('5.43%', 276, 453)]]), /no tenor header/);
  assert.throws(() => readQuotePages([[item('a note', 100, 700)]]), /no rows/);
});

test('quoteDocuments keeps the yearly PDF lists of SUN and SBSN, and drops press releases and Excel files', () => {
  const page = {
    Data: {
      PageContentLive: JSON.stringify([{
        widgetType: 'repeater',
        data: [
          { '@judul': 'SUN Seri Benchmark Tahun 2027', '@link': 'https://api-djppr.kemenkeu.go.id/web/api/v1/media/AAA' },
          { '@judul': 'Daftar Kuotasi Harga SUN Seri Benchmark 2026', '@link': ' https://api-djppr.kemenkeu.go.id/web/api/v1/media/BBB ' },
          { '@judul': 'Daftar Kuotasi Harga SBSN Seri Benchmark 2025', '@link': 'https://api-djppr.kemenkeu.go.id/web/api/v1/media/CCC' },
          { '@judul': 'Daftar Kuotasi Harga SUN Seri Benchmark 2024 (Format Ms. Excel)', '@link': 'https://api-djppr.kemenkeu.go.id/web/api/v1/media/DDD' },
          { '@judul': 'Daftar Kuotasi Harga SBSN Seri Benchmark 2023', '@link': 'https://api-djppr.kemenkeu.go.id/web/api/v1/media/EEE' },
        ],
      }]),
    },
  };

  assert.deepEqual(quoteDocuments(page), [
    { kind: 'SBSN', year: 2023, id: 'EEE' },
    { kind: 'SBSN', year: 2025, id: 'CCC' },
    { kind: 'SUN', year: 2026, id: 'BBB' },
  ]);
});

test('mergeQuoteRows replaces the same day and tenor, keeps stored rows, and keeps a price that is missing', () => {
  const stored = [
    ['2026-12-23', '10', 'FR0108', '8.09', '89.73'],
    ['2026-12-23', '5', 'FR0109', '8.02', '92.45'],
    ['2026-12-22', '10', 'FR0108', '8.09', '89.75'],
  ];
  const fresh = [
    { date: '2026-12-23', tenor: 5, series: 'FR0109', yield: 8.03, price: null },
    { date: '2026-12-24', tenor: 10, series: 'FR0108', yield: 8.05, price: 89.6 },
  ];

  assert.deepEqual(mergeQuoteRows(stored, fresh), [
    ['2026-12-22', '10', 'FR0108', '8.09', '89.75'],
    ['2026-12-23', '5', 'FR0109', '8.03', '92.45'],
    ['2026-12-23', '10', 'FR0108', '8.09', '89.73'],
    ['2026-12-24', '10', 'FR0108', '8.05', '89.60'],
  ]);
});

test('parseQuoteDate reads both date forms of DJPPR', () => {
  assert.equal(parseQuoteDate('2-Jan-26'), '2026-01-02');
  assert.equal(parseQuoteDate('02 Januari 2026'), '2026-01-02');
  assert.equal(parseQuoteDate('31-Des-26'), null);
  assert.equal(parseQuoteDate('32-Jan-26'), null);
  assert.equal(parseQuoteDate('a note'), null);
});
