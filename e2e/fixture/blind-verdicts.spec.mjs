// @ts-check
// L2 (tiger triage-inbox 2026-11-25): blind verdicts. With the inbox's setting on, the Predicted row of an open card reads
// "Dowser has a call on this card" with Show on one key (p); a decision made sealed is sent with blind: true, one made
// after Show with blind: false. Settings switches it per inbox.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
/** @param {import('@playwright/test').Page} page */
const sent = (page) => page.evaluate(() => /** @type {any} */ (globalThis).__dowserVerdicts ?? []);

// @covers fixture:blind
test('sealed until p; a sealed accept is sent blind, a shown one seen', async ({ page }) => {
  await page.goto(at('inbox&blind&ref=DW-14'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  const facts = pane.locator('dl.dwr-facts');
  await expect(facts).toContainText('Dowser has a call on this card.');
  await expect(facts).not.toContainText('like the accepted shipping-cost card');
  await screen(page, 'blind-sealed');
  // sealed: accept goes out with blind: true
  await page.keyboard.press('a');
  await page.getByRole('dialog').getByRole('button', { name: 'Create issue' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await sent(page)).find((/** @type {any} */ v) => v.key === 'verdict.accept')?.payload.blind).toBe(true);
  // the next card: p shows the prediction, and the decision goes out seen
  await expect(pane.getByRole('heading', { level: 2 })).not.toHaveText('Let users recover from a declined card payment');
  await expect(facts).toContainText('Dowser has a call on this card.');
  await page.keyboard.press('p');
  await expect(facts).not.toContainText('Dowser has a call on this card.');
  await page.keyboard.press('a');
  await page.getByRole('dialog').getByRole('button', { name: 'Create issue' }).click();
  await expect.poll(async () => (await sent(page)).filter((/** @type {any} */ v) => v.key === 'verdict.accept').map((/** @type {any} */ v) => v.payload.blind)).toEqual([true, false]);
});

test('without the setting the prediction shows and no blind key is sent', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-14'));
  const facts = page.getByRole('region', { name: 'Selected proposal' }).locator('dl.dwr-facts');
  await expect(facts).not.toContainText('Dowser has a call on this card.');
  await page.keyboard.press('a');
  await page.getByRole('dialog').getByRole('button', { name: 'Create issue' }).click();
  await expect.poll(async () => (await sent(page)).length).toBe(1);
  expect((await sent(page))[0].payload).not.toHaveProperty('blind');
});

test('Settings switches blind verdicts per inbox', async ({ page }) => {
  await page.goto(at('settings'));
  const box = page.getByLabel('Seal the prediction in github.com/acme/shop');
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(page.getByText('On: predictions are sealed until shown.')).toBeVisible();
  await expect(box).toBeChecked();
});
