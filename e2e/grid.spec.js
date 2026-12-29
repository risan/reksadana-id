// What the explorers of the three sites share. This file is the same in saham-id, reksadana-id and fx.
import { PHONE, expect, test } from './fixtures.js';

const CLEAR = 'rgba(0, 0, 0, 0)';

const edges = (page) =>
  page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();

    return {
      header: box('.site-header').bottom,
      toolbar: box('.toolbar'),
      head: box('.tbl thead th'),
      row: box('.tbl tbody tr'),
    };
  });

// The wheel moves the page over several frames, so wait until the first row is above the head.
async function scrollDown(page) {
  await page.mouse.move(500, 600);
  await page.mouse.wheel(0, 1200);
  await expect(async () => {
    const { head, row } = await edges(page);

    expect(row.top).toBeLessThan(head.top);
  }).toPass();
}

async function expectFirstRowBelowHead(page) {
  await expect(async () => {
    const { head, row } = await edges(page);

    expect(row.top).toBeGreaterThanOrEqual(head.bottom - 2);
    expect(row.top).toBeLessThan(head.bottom + 100);
  }).toPass();
}

for (const width of [768, 1024, 1440]) {
  test(`the table fits and its head stays under the toolbar at ${width} px`, async ({ page, open }) => {
    await open('/', { width, height: 800 });
    await expect(page.locator('.table-scroll')).toHaveAttribute('data-wide', 'false');
    await scrollDown(page);
    await expect(page.locator('.toolbar')).toHaveAttribute('data-stuck', 'true');

    const { header, toolbar, head } = await edges(page);

    expect(Math.abs(toolbar.top - header)).toBeLessThanOrEqual(2);
    expect(Math.abs(head.top - toolbar.bottom)).toBeLessThanOrEqual(2);
  });
}

test('a phone shows cards, and nothing is wider than the screen', async ({ page, open }) => {
  for (const width of [320, PHONE.width]) {
    await open('/', { ...PHONE, width });
    await expect(page.locator('.card-main').first()).toBeVisible();
    await expect(page.locator('.tbl thead')).not.toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
      0,
    );
  }
});

test('the select of a phone sorts the cards', async ({ page, open }) => {
  await open('/', PHONE);

  const first = page.locator('tbody .item-line a').first();

  await page.selectOption('#sort-select', 'name');
  await expect(page).toHaveURL(/sort=name/);

  const before = await first.textContent();

  await page.locator('.sort-picker button').click();
  await expect(first).not.toHaveText(before);
});

test('sorting by a column marks it and goes back to the first row', async ({ page, open }) => {
  await open();
  await scrollDown(page);

  const column = page.locator('.tbl th:not([aria-sort]):has(.sort)').nth(1);
  const title = await column.innerText();

  await column.locator('.sort').first().click();
  await expect(page.locator('.tbl th[aria-sort]')).toHaveText(title, { ignoreCase: true });
  await expectFirstRowBelowHead(page);
});

test('the next page starts at its first row', async ({ page, open }) => {
  await open();

  const first = page.locator('tbody .item-line a').first();
  const before = await first.textContent();

  // The last two buttons are the next and the last page.
  await page.locator('.pager .btn').nth(-2).click();
  await expect(first).not.toHaveText(before);
  await expectFirstRowBelowHead(page);
});

test('the slash key goes to the search, and a click on a row opens it', async ({ page, open }) => {
  await open();
  await page.keyboard.press('/');
  await expect(page.locator('#q')).toBeFocused();

  const row = page.locator('.tbl tbody tr').first();
  const href = await row.locator('.item-line a').getAttribute('href');

  await row.locator('td').last().click();
  await expect(page).toHaveURL(href);
});

test('without `overflow: clip`, as on iOS 15, the head stays and a long name does not widen a phone', async ({
  page,
  open,
}) => {
  // A path without a host is only the site of the test.
  await page.route('/_astro/*.css', async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const text = await response.text();

    await route.fulfill({ response, body: text.replaceAll('overflow:clip', 'overflow:unknown') });
  });

  const frame = page.locator('.table-scroll');

  await open('/', { width: 720, height: 800 });
  await expect(frame).toHaveCSS('overflow-x', 'visible');
  await scrollDown(page);

  const { toolbar, head } = await edges(page);

  expect(Math.abs(head.top - toolbar.bottom)).toBeLessThanOrEqual(2);

  await open('/', { ...PHONE, width: 719 });
  await expect(frame).toHaveCSS('overflow-x', 'auto');
  await frame
    .locator('tbody td')
    .first()
    .evaluate((cell) => {
      cell.append(Object.assign(document.createElement('div'), { style: 'width: 2000px', textContent: 'long' }));
    });
  expect(await frame.evaluate((element) => element.scrollWidth)).toBeGreaterThan(719);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(719);
});

test('the menu of the page size works with the keyboard and with a click that has no pointer', async ({
  page,
  open,
}) => {
  await open();

  const button = page.locator('#size');
  const list = page.getByRole('listbox');
  const active = list.locator('[data-highlighted]');
  const last = list.getByRole('option').last();
  const moveToLast = async () => {
    // The list moves the focus a moment after each key.
    await expect(active).toBeFocused();
    await page.keyboard.press('End');
    await expect(last).toBeFocused();
  };

  await button.evaluate((element) => element.click());
  await expect(list).toHaveAccessibleName(/\S/);
  await moveToLast();
  await expect(active).toHaveCount(1);
  await expect(last).not.toHaveCSS('background-color', CLEAR);
  await expect(list.getByRole('option').first()).toHaveCSS('background-color', CLEAR);
  // The shortcut of the search must not take the focus out of an open list, nor start the search of the browser.
  await page.evaluate(() => {
    window.addEventListener('keydown', (event) => {
      document.body.dataset.stopped = `${event.key} ${event.defaultPrevented}`;
    });
  });
  await page.keyboard.press('/');
  await expect(page.locator('body')).toHaveAttribute('data-stopped', '/ true');
  await expect(last).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press('Enter');
  await moveToLast();
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(button).toHaveText('100');
});

test('the list of the search has a name and marks the active option', async ({ page, open }) => {
  await open();

  const search = page.locator('#q');
  const list = page.getByRole('listbox');
  const active = list.locator('[data-highlighted]');

  await search.fill('a');
  await expect(list).toHaveAccessibleName(/\S/);
  await expect(list.getByRole('option').first()).toBeVisible();
  // The list marks its first option by itself, but not when its data arrives after the text.
  await page.keyboard.press('ArrowDown');
  await expect(active).toHaveCount(1);

  const first = await active.getAttribute('id');

  await page.keyboard.press('ArrowDown');
  await expect(active).not.toHaveAttribute('id', first);
  await expect(active).not.toHaveCSS('background-color', CLEAR);
  await expect(active).toBeInViewport();
  await expect(search).toHaveAttribute('aria-activedescendant', await active.getAttribute('id'));
});
