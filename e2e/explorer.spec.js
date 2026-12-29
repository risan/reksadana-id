import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures.js';

const rows = (page) => page.locator('.tbl tbody tr');
const names = (page) => page.locator('tbody .item-line a').allTextContents();
const head = (page) => page.locator('.tbl thead');
const count = async (page) => {
  await expect(page.locator('#count')).toHaveText(/\d/);

  return Number((await page.locator('#count').textContent()).replace(/\D/g, ''));
};

test('a shared link restores the type, the limit, the sorting and the page', async ({ page, open }) => {
  await open('/?type=Saham&sort=return_1y&dir=asc&page=2&size=25&r1y_min=-90');
  await expect(page.locator('.strip-item[aria-pressed="true"]')).toContainText('Saham');
  await expect(page.locator('#filters-open .badge')).toHaveText('1');
  await expect(page.locator('th[aria-sort="ascending"]')).toHaveCount(1);
  await expect(page.locator('.pager .mono')).toHaveText(/^2 \//);
  await expect(page).toHaveURL(/type=Saham.*sort=return_1y/);
});

test('a list that does not load says so and keeps the address', async ({ page }) => {
  await page.route('**/explorer.json', (route) => route.abort());
  await page.goto('/?type=Saham&r1y_min=5');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL('/?type=Saham&r1y_min=5');
});

test('the filters narrow the list, and one click clears them', async ({ page, open }) => {
  await open();

  const all = await count(page);

  await page.locator('.toolbar .seg button', { hasText: 'USD' }).click();
  await page.locator('.strip-item', { hasText: 'Saham' }).click();
  await expect(page).toHaveURL(/currency=USD/);
  await expect(page.locator('.active-bar .chip')).toHaveText(/Saham/);
  expect(await count(page)).toBeLessThan(all);
  await page.locator('#clear-all').click();
  await expect(page).toHaveURL('/');
  expect(await count(page)).toBe(all);
});

test('the search forgives a typing mistake, and a pick shows one fund', async ({ page, open }) => {
  await open();
  await page.locator('#q').fill('shroder');
  await expect(rows(page).first()).toContainText(/schroder/i);
  await page.locator('.fund-option').first().click();
  await expect(page).toHaveURL(/fund=/);
  await expect(page.locator('#count')).toHaveText('1 dana');
});

// Opens a page, and types before its scripts start, as on a slow phone.
async function typeEarly(page, path, words) {
  let start;
  const held = new Promise((resolve) => {
    start = resolve;
  });

  await page.route(/\/_astro\/FundGrid[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(path, { waitUntil: 'commit' });
  await page.locator('#q').fill(words);
  await expect(page.locator('astro-island[ssr]')).not.toHaveCount(0);
  start();
  await expect(page.locator('astro-island[ssr]')).toHaveCount(0);
}

test('words typed before the scripts start are searched', async ({ page }) => {
  await typeEarly(page, '/', 'schroder');
  await expect(page.locator('#q')).toHaveValue('schroder');
  await expect(page).toHaveURL('/?q=schroder');
  await expect(rows(page).first()).toContainText(/schroder/i);
});

test('words typed before the scripts start replace the fund of the address', async ({ page }) => {
  await typeEarly(page, '/?fund=none', 'schroder');
  await expect(page.locator('#q')).toHaveValue('schroder');
  await expect(page).toHaveURL('/?q=schroder');
});

test('a fund that the browser restores with the address stays picked', async ({ page }) => {
  await typeEarly(page, '/?fund=none', 'none');
  await expect(page.locator('#q')).toHaveValue('none');
  await expect(page).toHaveURL('/?fund=none');
});

test('words typed before the scripts start replace the words of the address', async ({ page }) => {
  await typeEarly(page, '/?q=mandiri&page=2', 'schroder');
  await expect(page.locator('#q')).toHaveValue('schroder');
  await expect(page).toHaveURL('/?q=schroder');
});

test('words that the browser restores with the address keep the page', async ({ page }) => {
  await typeEarly(page, '/?q=dana&page=2', 'dana');
  await expect(page.locator('.pager .mono')).toHaveText(/^2 \/ /);
  await expect(page.locator('#q')).toHaveValue('dana');
  await expect(page).toHaveURL('/?q=dana&page=2');
});

test('the columns that a reader chose stay, and the CSV has every fund of the list', async ({ page, open }) => {
  await open('/?type=Saham');
  await expect(head(page)).toContainText(/biaya operasi/i);
  await page.locator('#columns-btn').click();
  await page.locator('.columns-pop').getByLabel('Biaya operasi', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(head(page)).not.toContainText(/biaya operasi/i);
  await page.reload();
  await expect(head(page)).not.toContainText(/biaya operasi/i);

  const total = await count(page);
  const waiting = page.waitForEvent('download');

  await page.locator('#export').click();

  const lines = (await readFile(await (await waiting).path(), 'utf8')).trim().split('\n');

  expect(lines).toHaveLength(total + 1);
  expect(total).toBeGreaterThan(await rows(page).count());
});

test('ticked funds open in the comparison, also when the click is beside the box', async ({ page, open }) => {
  await open();
  await rows(page)
    .nth(0)
    .locator('.c-compare')
    .click({ position: { x: 2, y: 4 } });
  await rows(page).nth(1).locator('.compare-checkbox').check();

  const picked = (await names(page)).slice(0, 2);

  await page.locator('.compare-actions a').click();
  await expect(page).toHaveURL(
    (url) => url.pathname === '/compare/' && url.searchParams.get('f')?.split(',').length === 2,
  );

  for (const name of picked) {
    await expect(page.locator('main')).toContainText(name.trim());
  }
});

test('the English page has its own texts', async ({ page, open }) => {
  await open('/en/?type=Saham');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#count')).toHaveText(/ funds$/);
  await expect(page.locator('#columns-btn')).toHaveText('Columns');
});

test('each language has its own picture for shared links', async ({ page, request }) => {
  for (const [path, picture] of [
    ['/', '/og-id.png'],
    ['/en/', '/og.png'],
  ]) {
    await page.goto(path);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', new RegExp(`${picture}$`));
    expect((await request.get(picture)).ok()).toBe(true);
  }
});

test('the list for a comparison has a name', async ({ page }) => {
  await page.goto('/compare/?f=ihsg,gold-usd');
  await expect(page.locator('astro-island[ssr]')).toHaveCount(0);
  await page.locator('#picker-input').fill('a');
  await expect(page.getByRole('listbox', { name: 'Tambah reksa dana atau aset' })).toBeVisible();
});
