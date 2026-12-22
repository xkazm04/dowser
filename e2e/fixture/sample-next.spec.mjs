// @ts-check
// C2 (tiger triage-inbox 2026-11-25): the sample's second act. The sample bar offers "Run the next scan" - a later real
// scan of the same repository, named with its date and commit - and pressing it lands that push on the judge's
// decisions and says what it did; the button is gone once it has run.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

// @covers resolver:sample.next
test('Run the next scan: named before, a summary after, then gone', async ({ page }) => {
  await page.goto(at('inbox&empty&sample'));
  const strip = page.getByRole('complementary', { name: 'Sample data' });
  await expect(strip).toContainText('A later real scan of the same repository, recorded on 25 Nov 2026 at commit 9b60614, before your decisions.');
  await screen(page, 'sample-next-offered');
  await strip.getByRole('button', { name: 'Run the next scan' }).click();
  await expect(page.getByText('Push of 25 Nov 2026: 1 new card, 2 found again, 1 still rejected. Quotes of 5 earlier cards re-checked at 9b60614.')).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Run the next scan' })).toHaveCount(0);
});

// @covers fail:sample.next
test('a failed next scan says so and keeps the button', async ({ page }) => {
  await page.goto(at('inbox&empty&sample&fail=sample.next'));
  const strip = page.getByRole('complementary', { name: 'Sample data' });
  await strip.getByRole('button', { name: 'Run the next scan' }).click();
  await expect(page.getByText(/^The next scan could not run: /)).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Run the next scan' })).toBeVisible();
});
