import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures.js';

// Points at a part of the chart and gives the date of the tooltip there.
async function dateAt(page, chart, share) {
  const box = await page.locator(`${chart} .u-over`).boundingBox();

  await page.mouse.move(box.x + box.width * share, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width * share + 1, box.y + box.height / 2);

  return page.locator('.tip-date:visible').textContent();
}

async function drag(page, chart, from, to) {
  const box = await page.locator(`${chart} .u-over`).boundingBox();

  await page.mouse.move(box.x + box.width * from, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, box.y + 40, { steps: 8 });
  await page.mouse.up();
}

async function expectZoomAndReset(page, chart) {
  const reset = page.locator('#zoom-reset');

  await page.locator(chart).scrollIntoViewIfNeeded();
  await expect(page.locator(`${chart} .u-over`)).toBeVisible();
  await expect(reset).toBeHidden();

  const before = await dateAt(page, chart, 0.1);

  await drag(page, chart, 0.5, 0.8);
  await expect(reset).toBeVisible();
  expect(await dateAt(page, chart, 0.1)).not.toBe(before);
  await reset.click();
  await expect(reset).toBeHidden();
  expect(await dateAt(page, chart, 0.1)).toBe(before);
}

test('a drag on the chart of a fund also sets the return and the dates above it', async ({ page }) => {
  await page.goto('/');

  const href = await page.locator('tbody .item-line a').first().getAttribute('href');

  await page.goto(href);

  const readout = page.locator('#range-readout');

  await expect(readout).toContainText('%');

  const year = await readout.textContent();

  await drag(page, '#nav-chart', 0.5, 0.8);
  await expect(readout).not.toHaveText(year);

  const dates = await readout.locator('.muted').textContent();

  await page.locator('[data-benchmark]:not([data-benchmark=""])').first().click();
  await expect(readout.locator('.benchmark-readout')).toBeVisible();
  await expect(readout.locator('.muted')).toHaveText(dates);
  await page.locator('[data-benchmark=""]').click();
  await page.locator('#zoom-reset').click();
  await expect(readout).toHaveText(year);
  await expectZoomAndReset(page, '#nav-chart');
});

test('a drag zooms the comparison, and the button resets it', async ({ page }) => {
  await page.goto('/compare/?f=ihsg,gold-usd');
  await expectZoomAndReset(page, '#compare-chart');
});

test('the tooltip follows a finger, which does not zoom', async ({ page }) => {
  await page.goto('/compare/?f=ihsg,gold-usd');

  const plot = page.locator('#compare-chart .u-over');

  await expect(plot).toBeVisible();

  const box = await plot.boundingBox();
  const touch = (type, share) =>
    plot.dispatchEvent(type, { pointerType: 'touch', clientX: box.x + box.width * share, clientY: box.y + 40 });

  await touch('pointerdown', 0.3);

  const before = await page.locator('.tip-date:visible').textContent();

  await touch('pointermove', 0.7);
  await expect(page.locator('.tip-date:visible')).not.toHaveText(before);
  await expect(page.locator('#zoom-reset')).toBeHidden();
});

test('the reset button goes away when too few items are left for a chart', async ({ page }) => {
  await page.goto('/compare/?f=ihsg,gold-usd');
  await expect(page.locator('#compare-chart .u-over')).toBeVisible();
  await drag(page, '#compare-chart', 0.5, 0.8);
  await expect(page.locator('#zoom-reset')).toBeVisible();
  await page.locator('.selected-chip .remove').first().click();
  await expect(page.locator('#zoom-reset')).toBeHidden();
});

test('gold in rupiah is an early choice, and says where it comes from', async ({ page, request }) => {
  const items = await (await request.get('/api/benchmarks.json')).json();
  const gold = items.find(({ id }) => id === 'gold-idr');

  expect(gold.attribution).toContain(`Data updated as at ${gold.end_date.split('-').toReversed().join('.')}.`);
  // Another date than that of the chart and of the other items.
  gold.end_date = '2031-02-03';
  await page.route('**/api/benchmarks.json', (route) => route.fulfill({ json: items }));

  for (const [path, locale, texts] of [
    ['/compare/', 'id-ID', ['Harga emas dalam rupiah adalah perkiraan. Kami menghitungnya', 'Data per 3 Feb 2031.']],
    ['/en/compare/', 'en-GB', ['The gold price in rupiah is an estimate. We calculate it', 'as at 3 Feb 2031.']],
  ]) {
    const note = page.locator('#gold-note');

    await page.goto(`${path}?f=ihsg,btc-usd`);
    await expect(page.locator('#compare-table')).toBeVisible();
    await expect(note).toBeHidden();
    await page.goto(`${path}?f=ihsg,gold-idr`);

    for (const text of texts) {
      await expect(note).toContainText(text);
    }

    await expect(note.getByRole('link', { name: 'nbp.pl' })).toBeVisible();
    await expect(page.locator('#compare-table')).toContainText(new Intl.NumberFormat(locale).format(gold.latest_value));
    await expect(page.locator('#compare-chart .u-over')).toBeVisible();
  }

  await page.goto('/compare/');
  await page.locator('#picker-input').click();
  await expect(page.getByRole('option', { name: /Emas \(perkiraan, rupiah\/gram\)/ })).toBeVisible();
  await page.goto('/en/download/');
  await expect(page.locator('.source-note')).toContainText('We calculate it from the gold price');
});

test('bond fund pages and the compare page show the DJPPR benchmark yields', async ({ page, request }) => {
  const sun10 = await (await request.get('/api/benchmarks/djppr-sun-10y.json')).json();
  const latest = sun10.points.at(-1);
  const formatted = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    latest.value,
  );

  await page.goto('/en/funds/BRK1772/');
  await expect(page.locator('.table-note', { hasText: '10-year government bond benchmark is' })).toContainText(
    `${formatted}% a year`,
  );

  await page.goto('/en/compare/');
  const section = page.locator('#bond-yields');
  const sun = section.locator('.yield-group').nth(0);
  const sbsn = section.locator('.yield-group').nth(1);

  await expect(section).toBeVisible();
  await expect(section).toContainText('As of');
  await expect(sun.locator('dt')).toHaveText(['5Y', '10Y', '15Y', '20Y']);
  await expect(sun.locator('dd').nth(1)).toHaveText(`${formatted}%`);
  await expect(sbsn.locator('dt')).toHaveText(['2Y', '4Y', '13Y', '25Y']);

  await page.goto('/compare/');
  await page.locator('#picker-input').click();
  await expect(page.getByRole('option', { name: /Emas Pegadaian \(harga buyback 1 gram\)/ })).toBeVisible();
});

test('the returns of a fund stand beside inflation, in the right columns', async ({ page }) => {
  const percents = new Map(
    readFileSync('data/macro/inflation.csv', 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(',')),
  );
  const yearsOf = { '1Y': 1, '3Y': 3, '5Y': 5, '10Y': 10 };

  await page.goto('/en/funds/RD1667/');

  const row = page.locator('.returns-table tr:visible', {
    has: page.getByRole('rowheader', { name: 'Inflation', exact: true }),
  });
  const note = page.locator('.table-note', { hasText: 'Inflation: the change in prices' });
  const headers = (await page.locator('.returns-table thead th').allTextContents()).slice(1);
  const [, name, year] = (await note.textContent()).match(/to (\w{3}) (\d{4}), from/);
  const month = String(new Date(`1 ${name} 2000 UTC`).getUTCMonth() + 1).padStart(2, '0');

  expect(headers).toEqual(expect.arrayContaining(['1M', 'YTD', ...Object.keys(yearsOf)]));
  await expect(row.locator('td')).toHaveText(
    headers.map((header) => {
      let level = 1;

      for (let ago = 0; ago < yearsOf[header]; ago++) {
        level *= 1 + Number(percents.get(`${year - ago}-${month}`)) / 100;
      }

      return yearsOf[header] ? `+${((level - 1) * 100).toFixed(2)}%` : '—';
    }),
  );
  expect(await note.textContent()).toContain('from Bank Indonesia. If the fund');
  await page.goto('/funds/RD1667/');
  await expect(page.locator('.table-note', { hasText: 'Inflasi: perubahan harga' })).toContainText(
    ` ${year}, menurut Bank Indonesia`,
  );

  // In dollars, inflation in Indonesia says nothing.
  await page.goto('/en/funds/RD4253/');
  await expect(page.locator('.returns-table')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Inflation', exact: true })).toHaveCount(0);
});

test('a fund with dividends is only measured against inflation with its dividends', async ({ page }) => {
  await page.goto('/en/funds/RD5995/');

  const note = page.locator('.table-note', { hasText: 'Inflation: the change in prices' });
  const meaning = note.getByText('can probably buy less');

  await expect(note).toBeVisible();
  await expect(meaning).toBeHidden();
  await page.getByText('Include dividends', { exact: true }).first().click();
  await expect(meaning).toBeVisible();
});

// Daily values with a known level at the start of the last five years, three years and one year, and at the end.
function dailyPoints([five, three, one, last], end) {
  const points = [];

  for (let time = Date.UTC(2019, 11, 1); time <= Date.parse(end); time += 24 * 60 * 60 * 1000) {
    const date = new Date(time).toISOString().slice(0, 10);

    points.push({ date, value: date < '2021' ? five : date < '2023' ? three : date < '2025' ? one : last });
  }

  return points;
}

const comparedRow = (page, name) =>
  page.locator('#compare-table tr', { has: page.getByRole('rowheader', { name, exact: true }) }).locator('td');

test('a bank deposit grows by the 1-month rates of the table', async ({ request }) => {
  const deposit = await (await request.get('/api/benchmarks/deposito.json')).json();
  const levels = new Map(deposit.points.map(({ date, value }) => [date, value]));
  const [header, ...rows] = readFileSync('data/macro/deposit-rates.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => line.split(','));
  const rates = new Map(rows.map((row) => [row[0], Number(row[header.indexOf('1m')])]));
  const firstDays = [...levels.keys()].filter((date) => date.endsWith('-01'));

  expect(deposit.rate_month).toBe(rows.at(-1)[0]);
  expect(firstDays.length).toBeGreaterThan(300);

  for (const [index, date] of firstDays.slice(1).entries()) {
    const month = firstDays[index].slice(0, 7);
    const days = (Date.parse(date) - Date.parse(firstDays[index])) / 86_400_000;
    // After the newest month of the table, its rate goes on.
    const rate = rates.get(month) ?? rates.get(deposit.rate_month);

    expect(levels.get(date) / levels.get(firstDays[index]) - 1, month).toBeCloseTo(
      (rate / 100) * 0.8 * (days / 365),
      5,
    );
  }
});

test('a bank deposit is an early choice, and says how old its rate is', async ({ page, request }) => {
  const deposit = await (await request.get('/api/benchmarks/deposito.json')).json();

  // Another month than that of the list, which can be an older one from the cache.
  await page.route('**/api/benchmarks/deposito.json', (route) =>
    route.fulfill({ json: { ...deposit, rate_month: '2031-02' } }),
  );

  for (const [path, texts] of [
    [
      '/compare/',
      ['Deposito: uang di deposito 1 bulan', 'untuk Feb 2031, dan kami juga memakainya sampai 3 bulan setelahnya'],
    ],
    [
      '/en/compare/',
      ['Deposit: money in a 1-month deposit', 'for Feb 2031, and we also use it for up to 3 months after it'],
    ],
  ]) {
    const note = page.locator('#deposit-note');

    await page.goto(`${path}?f=ihsg,gold-idr`);
    await expect(page.locator('#compare-table')).toBeVisible();
    await expect(note).toBeHidden();
    await page.goto(`${path}?f=ihsg,deposito`);

    for (const text of texts) {
      await expect(note).toContainText(text);
    }

    await expect(page.locator('#compare-chart .u-over')).toBeVisible();
  }

  // It has data for every day, so the other one decides where the comparison ends.
  const items = await (await request.get('/api/benchmarks.json')).json();

  for (const { id, kind, end_date: end } of items.filter((item) => item.kind !== 'rate')) {
    expect(deposit.points.at(-1).date >= end, `${id} (${kind})`).toBe(true);
  }

  await page.goto('/compare/');
  await page.locator('#picker-input').click();
  await expect(page.getByRole('option', { name: /Deposito 1 bulan/ })).toBeVisible();
});

test('the comparison shows the returns after inflation, only for values in rupiah', async ({ page }) => {
  for (const [id, levels, end] of [
    ['ihsg', [80, 100, 200, 100], '2025-03-17'],
    ['btc-usd', [100, 1000, 2000, 1700], '2025-03-17'],
    ['idx30', [100, 100, 100, 100], '2025-02-28'],
    ['usd-idr', [15_000, 15_000, 15_000, 15_000], '2025-03-17'],
  ]) {
    await page.route(`**/api/benchmarks/${id}.json`, (route) =>
      route.fulfill({ json: { id, points: dailyPoints(levels, end) } }),
    );
  }

  const note = page.locator('#inflation-note');
  const after = (period) => comparedRow(page, `After inflation ${period}`);

  // Worked out by hand from data/macro/inflation.csv: the figures of each February from 2021 to 2025.
  await page.goto('/en/compare/?f=ihsg,btc-usd');
  await expect(after('1Y')).toHaveText(['−50.0%', '−14.9%']);
  await expect(after('3Y')).toHaveText(['−7.6%', '+57.0%']);
  await expect(after('5Y')).toHaveText(['+11.6%', '+1,417.5%']);
  await expect(after('3Y').nth(0).locator('.best-dot')).toHaveCount(0);
  await expect(after('3Y').nth(1).locator('.best-dot')).toBeVisible();
  await expect(note).toContainText(
    'to Feb 2025 (1Y −0.1%, 3Y +8.3%, 5Y +12.0%), from Bank Indonesia. Below zero, the money can probably buy less than before.',
  );

  await page.getByText('In IDR', { exact: true }).click();
  await expect(after('3Y')).toHaveText(['−7.6%', '—']);

  // The third one ends in February, so all figures end there, and inflation in January.
  await page.goto('/en/compare/?f=ihsg,btc-usd,idx30');
  await expect(after('5Y')).toHaveText(['+10.7%', '—', '−11.4%']);
  await expect(note).toContainText('to Jan 2025 (1Y +0.8%, 3Y +8.8%, 5Y +12.9%)');

  // Without a value in rupiah there is nothing to compare with.
  await page.goto('/en/compare/?f=eth-usd,btc-usd');
  await expect(page.locator('#compare-table')).toBeVisible();
  await expect(comparedRow(page, 'Return 1Y')).toHaveCount(2);
  await expect(after('1Y')).toHaveCount(0);
  await expect(note).toBeHidden();
});

test('the returns after inflation count the dividends of a fund when asked', async ({ page }) => {
  const note = page.locator('#inflation-note');
  const fund = comparedRow(page, 'After inflation 3Y').nth(1);
  const value = async () => Number((await fund.textContent()).replace('−', '-').replace('%', ''));

  await page.goto('/en/compare/?f=ihsg,RD5995');
  await expect(note).toContainText('Fund dividends are not counted here.');

  const before = await value();

  await page.getByText('Include dividends', { exact: true }).click();
  await expect(note).toContainText('Below zero, the money can probably buy less than before.');
  expect(await value()).toBeGreaterThan(before);
  await page.getByText('Include dividends', { exact: true }).click();

  // A fund in dollars has no return after inflation here, so its dividends don't matter.
  await page.getByText('In IDR', { exact: true }).click();
  await page.goto('/en/compare/?f=ihsg,RD3937');
  await expect(fund).toHaveText('—');
  await expect(note).toContainText('Below zero');
});
