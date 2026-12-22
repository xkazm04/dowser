// @ts-check
// Follow-up 2026-11-25 (tiger triage-memory): the Learning tab lists the accepted rules under "Rules in force", the
// ones people keep overruling (two or more overrules) first with their count, and a person can retire one after
// confirming. The server's compare-and-set refuses a stale page (someone retired it first) with a message.
// The fixture's shop inbox: r-opp-telemetry (overruled 3x, flagged) and r-sec-dev (overruled 1x).
import { expect, needEnv, test } from '../lib/guard.mjs';

/** @typedef {import('@playwright/test').Page} Page */

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const force = (/** @type {Page} */ page) => page.getByRole('region', { name: /^Rules in force/ });
const rules = (/** @type {Page} */ page) => force(page).getByRole('article');
const decided = (/** @type {Page} */ page) => page.getByRole('region', { name: 'Decided rules and recorded outcomes' });

test('the flagged rule is listed first with its overrule count; retiring it asks first, then moves it to Decided as Retired', async ({ page }) => {
  await page.goto(at('reflect'));
  await expect(force(page).getByRole('heading', { name: /Rules in force/ })).toContainText('2');
  await expect(rules(page)).toHaveCount(2);
  const first = rules(page).first();
  await expect(first).toContainText('Overruled 3x');
  await expect(first).toContainText('about telemetry');
  await expect(rules(page).nth(1)).toContainText('devDependencies');

  await first.getByRole('button', { name: 'Retire rule' }).click();
  await expect(first).toContainText('Retire this rule?');
  // Cancel keeps it
  await first.getByRole('button', { name: 'Cancel' }).click();
  await expect(rules(page)).toHaveCount(2);
  await first.getByRole('button', { name: 'Retire rule' }).click();
  await expect(first.getByRole('button', { name: 'Retire', exact: true })).toBeFocused();
  await first.getByRole('button', { name: 'Retire', exact: true }).click();

  await expect(rules(page)).toHaveCount(1);
  await expect(rules(page).first()).toContainText('devDependencies');
  await expect(force(page).getByRole('status')).toHaveText('Rule retired. It is listed under Decided rules, further down.');
  const item = decided(page).getByRole('listitem').filter({ hasText: 'about telemetry' });
  await expect(item).toContainText('Retired');
  await expect(item).toContainText('Dev User'); // recorded with the acting user
});

// @covers fixture:staleretire
test('a stale page is refused with a message; Reload shows the rule retired by the teammate', async ({ page }) => {
  await page.goto(at('reflect&staleretire'));
  const first = rules(page).first();
  await first.getByRole('button', { name: 'Retire rule' }).click();
  await first.getByRole('button', { name: 'Retire', exact: true }).click();
  await expect(first.getByText('rule r-opp-telemetry is retired, not accepted; reload it')).toBeVisible();
  await expect(rules(page)).toHaveCount(2); // nothing changed on the page until it reads again
  await first.getByRole('button', { name: 'Reload' }).click();
  await expect(rules(page)).toHaveCount(1);
  await expect(decided(page).getByRole('listitem').filter({ hasText: 'about telemetry' })).toContainText('Priya Natarajan');
});
