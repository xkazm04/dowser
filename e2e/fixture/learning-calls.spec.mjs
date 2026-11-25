// @ts-check
// C1 "Did Dowser call it?" (tiger triage-inbox 2026-11-25): after deciding, a person sees per lens how often Dowser's
// predicted verdict matched theirs, split into rated higher / lower, with the newest misses showing Dowser's why beside
// the person's reason; a judge who decided the sample sees it in one line on the sample strip.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

test('Learning: the score, a rate per lens only from 5 decisions, and the newest misses with both whys', async ({ page }) => {
  await page.goto(at('reflect'));
  const calls = page.getByRole('region', { name: 'Did Dowser call it?' });
  await expect(calls.getByText("Dowser's predicted verdict matched 9 of your 12 decisions (75%): 2 it rated higher than you did, 1 lower.")).toBeVisible();
  const rows = calls.getByRole('table').getByRole('row');
  await expect(rows.filter({ hasText: 'Opportunity' })).toContainText('67%');
  await expect(rows.filter({ hasText: 'UX friction' })).toContainText('from 5 decisions');
  const miss = calls.getByRole('listitem').filter({ hasText: 'DW-5' });
  await expect(miss).toContainText('Rejected as Not our direction');
  await expect(miss).toContainText('Dowser said Accept: like the accepted shipping-cost card');
  await expect(miss).toContainText('Loyalty is owned by the CRM vendor');
  // L2: blind and seen agreement apart, and by checking method
  await expect(calls).toContainText('Decided with the prediction sealed: 3 of 5 called (60%). Decided with it shown: 4 of 4 called.');
  await expect(calls).toContainText('By how the scan checked: count 4 of 5 called (80%); quote 5 of 7 called (71%).');
  await calls.scrollIntoViewIfNeeded();
  await screen(page, 'learning-calls');
});

test('Learning: an inbox with nothing scored says so instead of a zero', async ({ page }) => {
  await page.goto(at('reflect'));
  await page.getByRole('combobox', { name: 'Inbox' }).selectOption({ index: 1 });
  const calls = page.getByRole('region', { name: 'Did Dowser call it?' });
  await expect(calls.getByText(/Nothing scored yet/)).toBeVisible();
});

// @covers fixture:page
test('the sample: after the last sample decision the strip says how many Dowser called', async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto(at('inbox&empty&sample&page=10'));
  const strip = page.getByRole('complementary', { name: 'Sample data' });
  await expect(strip).toBeVisible();
  await expect(strip).not.toContainText('predicted verdict');
  const boxes = page.getByRole('region', { name: 'Proposals' }).locator('input.dwr-checkbox');
  await expect(boxes).toHaveCount(5);
  await page.getByText('1 in reserve').click(); // the reserve card sits under its disclosure
  for (let i = 0; i < 5; i++) await boxes.nth(i).click();
  await page.keyboard.press('r');
  const dialog = page.getByRole('dialog');
  await page.keyboard.press('2');
  await dialog.getByRole('button', { name: /^Reject/ }).click();
  // the undo window (6 s) closes, the verdicts land, then the strip reads the score once
  await expect(strip).toContainText("Dowser's predicted verdict matched 1 of your 5 decisions (20%): 4 it rated higher than you did.", { timeout: 20_000 });
  await expect(strip.getByRole('link', { name: 'See the misses on Learning' })).toBeVisible();
  await screen(page, 'sample-strip-calls');
});
