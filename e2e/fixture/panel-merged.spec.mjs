// @ts-check
// S2 (tiger triage-inbox 2026-11-25): a teammate opening an existing Jira issue that a card was merged into sees that
// finding and its evidence in the "Dowser evidence" panel, with the evidence a later scan added marked New.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

// @covers fixture:merged
test('the issue panel lists the findings merged into the issue, with the evidence added after the merge marked New', async ({ page }) => {
  await page.goto(at('panel&merged'));
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
  const merged = page.getByRole('region', { name: /Merged into this issue/ });
  await expect(merged.getByRole('heading', { name: /Merged into this issue/ })).toContainText('1');
  await expect(merged.getByRole('heading', { name: 'Show the shipping cost on the cart page' })).toBeVisible();
  const added = merged.locator('.dwr-ev__item').filter({ hasText: 'SHOP-120' });
  await expect(added).toContainText('New');
  await expect(added).toContainText('Why is shipping only shown at payment?');
  await merged.scrollIntoViewIfNeeded();
  await screen(page, 'panel-merged');
});

test('without merged findings the panel is as before: no merged section', async ({ page }) => {
  await page.goto(at('panel'));
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: /Merged into this issue/ })).toHaveCount(0);
});
