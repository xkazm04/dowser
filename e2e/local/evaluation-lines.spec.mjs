// @ts-check
// S3 (tiger triage-inbox 2026-11-25) on the REAL core and the real sample bundle: every one of the six self-scan cards
// shows "What the scan checked" and "What would change this verdict" in the reading pane, in the producer's words,
// without opening Full write-up; the installer card's "no write failure was reproduced" is shown verbatim. Read-only.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';
import { E2E_INBOX, selfScan } from './seed.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_LOCAL_URL')}#${hash}`;
/** The producer's line after its label, as evaluationLines reads it. @param {string} body @param {string} label */
const line = (body, label) => String(new RegExp(`^${label}: (.*)$`, 'm').exec(body)?.[1] ?? '').trim();

test('local core: all six sample cards show what the scan checked and what would change its verdict', async ({ page }) => {
  const scan = selfScan();
  await page.goto(at(`inbox&project=${E2E_INBOX}`));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  let seen = 0;
  for (const p of scan.proposals) {
    const row = page.getByRole('region', { name: 'Proposals' }).getByRole('button', { name: new RegExp(p.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 40)) }).first();
    await row.click();
    await expect(pane.getByRole('heading', { level: 2 })).toHaveText(p.title);
    const facts = pane.locator('dl.dwr-facts');
    await expect(facts.locator('dt', { hasText: 'What the scan checked' })).toBeVisible();
    await expect(facts.locator('dt', { hasText: 'What would change this verdict' })).toBeVisible();
    await expect(facts).toContainText(line(p.body, 'Method'));
    await expect(facts).toContainText(line(p.body, 'Falsified if'));
    // both lines are read before the predicted verdict, and the write-up stays closed
    const dts = await facts.locator('dt').allTextContents();
    expect(dts.indexOf('What would change this verdict')).toBeLessThan(dts.indexOf('Predicted'));
    await expect(pane.locator('details.dwr-more').first()).not.toHaveAttribute('open', '');
    if (/reinstall or upgrade/.test(p.title)) {
      await expect(facts).toContainText('no write failure was reproduced (that would mean writing outside the work folder)');
      await screen(page, 'evaluation-lines');
    }
    seen += 1;
  }
  expect(seen).toBe(6);
});
