// @ts-check
// Inbox C3: a card the skill re-checked says how many of its quoted lines are still in the code, and each quote that
// is gone is marked "Not in the code at <sha>"; the row carries "Code changed". A must-stay line is never marked.
import { expect, needEnv, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

test('code state: the line, the one marked quote and the row mark', async ({ page }, info) => {
  await page.goto(at('inbox&ref=DW-11'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await expect(pane.getByRole('heading', { level: 2 })).toHaveText('Keep the cart when a session times out');
  await expect(pane.getByText('1 of 2 quoted lines still in the code at 9c41e07.')).toBeVisible();
  await expect(pane.getByText('Not in the code at 9c41e07')).toHaveCount(1);
  await expect(page.locator('.dwr-row', { hasText: 'Keep the cart when a session times out' }).getByText('Code changed')).toBeVisible();
  await expect(page.locator('.dwr-row', { hasText: 'Let users recover from a declined card payment' }).getByText('Code changed')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('inbox-code-state.png'), fullPage: false });
  await pane.getByRole('region', { name: 'Evidence' }).screenshot({ path: info.outputPath('inbox-code-state-evidence.png') });
});
