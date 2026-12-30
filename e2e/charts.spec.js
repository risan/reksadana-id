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

test('the returns of a fund stand beside inflation, but not for a fund in dollars', async ({ page }) => {
  for (const [path, name, note] of [
    ['/funds/RD1667/', 'Inflasi', 'kenaikan harga menurut Bank Indonesia, sampai'],
    ['/en/funds/RD1667/', 'Inflation', 'the rise in prices in Indonesia, from Bank Indonesia, to'],
  ]) {
    await page.goto(path);

    const row = page.locator('.returns-table tr:visible', { has: page.getByRole('rowheader', { name, exact: true }) });

    await expect(row).toHaveText(/\+\d+[.,]\d+%/);
    await expect(page.locator('.table-note', { hasText: note })).toBeVisible();
  }

  await page.goto('/en/funds/RD4253/');
  await expect(page.locator('.returns-table')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Inflation', exact: true })).toHaveCount(0);
});
