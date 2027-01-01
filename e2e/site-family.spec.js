import { expect, test } from './fixtures.js';

// Written out here, so a mistake in SiteFamily.astro does not change what the test expects.
for (const [path, name, links] of [
  [
    '/en/',
    'More finance data',
    ['https://saham.datatins.com/en/', 'https://fx.datatins.com/', 'https://datatins.com/'],
  ],
  [
    '/',
    'Data keuangan lainnya',
    ['https://saham.datatins.com/', 'https://fx.datatins.com/id/', 'https://datatins.com/id/'],
  ],
]) {
  test(`the footer of ${path} links to the sister sites`, async ({ page }) => {
    await page.goto(path);
    const family = page.getByRole('navigation', { name, exact: true }).getByRole('link');
    await expect(family).toHaveCount(links.length);
    expect(await family.evaluateAll((items) => items.map(({ href }) => href))).toEqual(links);
  });
}
