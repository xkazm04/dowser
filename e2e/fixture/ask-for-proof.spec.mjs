// @ts-check
// L1 (tiger triage-inbox 2026-11-25), "Ask for proof": `q` opens the ask with the question pre-filled from the card's
// falsifier, sending it snoozes the card as an ask; a reopened ask shows the agent's answer, labelled as its word.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

test('q asks for proof with the falsifier pre-filled; the card leaves as snoozed and the toast says who answers', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-14'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await expect(pane.getByRole('heading', { level: 2 })).toHaveText('Let users recover from a declined card payment');
  await page.keyboard.press('q');
  const dialog = page.getByRole('dialog', { name: 'Ask for proof on DW-14' });
  const q = dialog.getByLabel('What should a coding agent check?');
  await expect(q).toHaveValue(/^Check whether the provider already returns a retryable code the page shows\.$/);
  await screen(page, 'ask-dialog');
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Asked for proof on DW-14. A coding agent connected to Dowser can answer it')).toBeVisible();
  // the undo window commits the ask as a snooze
  await expect(page.getByRole('group', { name: /^Filter by status/ }).getByRole('button', { name: /^Snoozed 1/ })).toBeVisible({ timeout: 15_000 });
});

// @covers fixture:answered
test('a reopened ask shows the answer to the check, as the agent\'s word when no evidence came with it', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-6&answered'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await expect(pane.locator('.dwr-delta')).toContainText('Your check could not be run: The sharp build here has no overflow probe; it needs the production image set (the agent\'s word: no evidence was pushed). You asked: Check whether the decoder overflow is reachable from product image uploads.');
  await screen(page, 'ask-answered');
});
