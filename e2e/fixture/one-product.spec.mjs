// @ts-check
// The older tabs share the Backlog check page's bar, the inbox's controls stay inside the window between 960 and 1400 px
// ("Agent pre-checked" was cut off and "?" was outside it), and every control has the same blue focus ring.
import { expect, needEnv, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const bar = (/** @type {import('@playwright/test').Page} */ page) => page.getByRole('main').locator('header').first();

for (const [hash, name] of [['inbox', 'Inbox'], ['map', 'Opportunity map'], ['reflect', 'Learning'], ['settings', 'Settings']]) {
  test(`#${hash}: the bar says Dowser and ${name}`, async ({ page }) => {
    await page.goto(at(hash));
    await expect(bar(page)).toContainText('Dowser');
    await expect(bar(page).getByText(name, { exact: true })).toBeVisible();
    expect(await bar(page).evaluate((el) => el.getBoundingClientRect().height), 'the bar, with or without a second row').toBeGreaterThanOrEqual(56);
  });
}

for (const width of [960, 1024, 1100, 1180, 1280, 1400]) {
  test(`the inbox at ${width} px: every control is inside the window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(at('inbox'));
    for (const name of ['Only machine pre-triaged proposals', 'Keyboard shortcuts']) await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => { const { document } = /** @type {any} */ (globalThis); return document.documentElement.scrollWidth - document.documentElement.clientWidth; }), 'sideways scroll').toBe(0);
  });
}

test('Accept, a primary button, has the same focus ring as Merge', async ({ page }) => {
  await page.goto(at('inbox'));
  const ring = async (/** @type {RegExp} */ name) => {
    const button = page.getByRole('group', { name: /^Decide / }).getByRole('button', { name });
    await button.focus();
    return button.evaluate((el) => { const s = /** @type {any} */ (globalThis).getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow].join(' '); });
  };
  await page.keyboard.press('Tab'); // the keyboard is in use, so focus() shows the ring
  const primary = await ring(/^Accept/);
  expect(primary).toMatch(/^solid 2px /);
  expect(primary).toBe(await ring(/^Merge/));
});
