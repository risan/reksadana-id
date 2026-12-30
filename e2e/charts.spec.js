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

test('the comparison shows the returns after inflation, only for values in rupiah', async ({ page }) => {
  const rowCells = (name) =>
    page.locator('#compare-table tr', { has: page.getByRole('rowheader', { name, exact: true }) }).locator('td');
  const numbers = async (name) =>
    (await rowCells(name).allTextContents()).map((text) => Number(text.replace('−', '-').replace('%', '')));
  const note = page.locator('#inflation-note');

  await page.goto('/en/compare/?f=ihsg,btc-usd');
  await expect(rowCells('After inflation 3Y')).toHaveText([/%$/, /%$/]);

  for (const period of ['1Y', '3Y', '5Y']) {
    const inflation = Number((await note.textContent()).match(new RegExp(`${period} \\+([\\d.]+)%`))[1]);
    const [returns, after] = [await numbers(`Return ${period}`), await numbers(`After inflation ${period}`)];

    for (const [index, value] of returns.entries()) {
      // The page shows one decimal, so the two roundings can differ a little.
      expect(Math.abs(((100 + value) / (100 + inflation) - 1) * 100 - after[index])).toBeLessThan(
        0.05 + 0.1 * (1 + value / 100),
      );
    }
  }

  await expect(rowCells('After inflation 3Y').nth(1).locator('.best-dot')).toBeVisible();
  await expect(note).toContainText('Below zero, the money can probably buy less than before.');
  await page.getByText('In IDR', { exact: true }).click();
  await expect(rowCells('After inflation 3Y')).toHaveText([/%$/, '—']);

  // Without a value in rupiah there is nothing to compare with.
  await page.goto('/en/compare/?f=eth-usd,btc-usd');
  await expect(rowCells('Return 3Y')).toHaveText([/%$/, /%$/]);
  await expect(rowCells('After inflation 3Y')).toHaveCount(0);
  await expect(note).toBeHidden();
});

test('the comparison says that the returns after inflation lack the dividends', async ({ page }) => {
  await page.goto('/en/compare/?f=ihsg,RD5995');

  const note = page.locator('#inflation-note');

  await expect(note).toContainText('Fund dividends are not counted here.');
  await page.getByText('Include dividends', { exact: true }).click();
  await expect(note).toContainText('Below zero, the money can probably buy less than before.');
  await expect(note).not.toContainText('not counted');
});
