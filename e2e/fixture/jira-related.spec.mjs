// @ts-check
// S1 (tiger triage-inbox 2026-11-25): "Possibly already in Jira". While reading a card the person sees up to three
// look-alike issues from the inbox's Jira project; in the Merge dialog `1`-`3` merges into one through the existing
// merge path, with an explicit Jira target. The fixture refuses a look-alike merge sent without `target: jira`.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

// @covers resolver:jira.related resolver:verdict.merge
test('the pane lists the look-alikes, and m then 1 merges into the first one as a Jira target', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-14'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  const related = pane.getByRole('region', { name: 'Possibly already in Jira' });
  await expect(related.getByRole('listitem')).toHaveCount(2);
  await expect(related.getByRole('listitem').first()).toContainText('SHOP-77 Retry declined card payments automatically');
  await screen(page, 'jira-related');
  await page.keyboard.press('m');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('group', { name: 'Possibly already in Jira' })).toContainText('1 · Jira issue SHOP-77');
  await page.keyboard.press('1');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('DW-14 merged into SHOP-77.')).toBeVisible();
});

// @covers fail:jira.related
test('a failed look-alike search says so quietly and offers Retry; the card still reads', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-14&fail=jira.related'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await expect(pane.getByText('Jira could not be searched for look-alikes.')).toBeVisible();
  await expect(pane.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(pane.getByRole('heading', { level: 2 })).toHaveText('Let users recover from a declined card payment');
});
