// @ts-check
// Follow-up 2026-11-25 (tiger triage-memory): retiring a rule in the Learning tab against the real core. The rules
// arrive over MCP as the skill sends them (dowser_reflect_sync with the overrule counts in trust_json), a person
// accepts them, and the tab lists the overruled one first. Retiring it is a compare-and-set the skill's next sync reads
// back retired, recorded with the acting user; a page made stale by a retirement elsewhere is refused with a message.
// Serial: each run pushes an inbox of its own.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';
import { withMcp } from '../lib/mcp.mjs';
import { invoke, pushInbox } from './seed.mjs';

/** @typedef {import('@playwright/test').Page} Page */

test.describe.configure({ mode: 'serial' });

let inbox = '';

test.beforeAll(async () => {
  inbox = `e2e-retire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const db = needEnv('E2E_LOCAL_DB');
  const forge = needEnv('E2E_LOCAL_FORGE');
  await pushInbox({ db, forge, key: inbox, run: `r-${inbox}` });
  const offers = [
    { id: 'rule-telemetry', lens: 'opportunity', kind: 'exclude', text: 'Do not propose opportunity items about telemetry', offered_at: '2026-11-20T09:00:00.000Z' },
    { id: 'rule-legacy', lens: 'doc-drift', kind: 'exclude', text: 'Do not propose doc-drift items about legacy', offered_at: '2026-11-20T09:00:00.000Z' },
  ];
  await withMcp(db, (mcp) => mcp.tool('dowser_reflect_sync', { project_key: inbox, rules_json: JSON.stringify(offers),
    trust_json: JSON.stringify({ slices: [], events: [], overrules: { 'rule-telemetry': 2 } }) }));
  for (const o of offers) await invoke(forge, 'rule.decide', { project_key: inbox, id: o.id, state: 'accepted' });
});

/** The Learning tab on this run's inbox, with `n` rules in force. @param {Page} page @param {number} n */
async function open(page, n) {
  await page.goto(`${needEnv('E2E_LOCAL_URL')}#reflect`);
  await page.getByRole('combobox', { name: 'Inbox' }).selectOption(inbox);
  await expect(force(page).getByRole('article')).toHaveCount(n);
}
const force = (/** @type {Page} */ page) => page.getByRole('region', { name: /^Rules in force/ });
/** The rule's state and decider as the skill's next sync reads them. @param {string} id @returns {Promise<any>} */
const synced = (id) => withMcp(needEnv('E2E_LOCAL_DB'), async (mcp) => (await mcp.tool('dowser_reflect_sync', { project_key: inbox, rules_json: '[]' })).rules
  .find((/** @type {any} */ r) => r.id === id));

// @covers resolver:rule.decide resolver:reflect.data
test('the overruled rule is first; retiring it after the confirm reaches the skill as retired, by the acting user', async ({ page }) => {
  await open(page, 2);
  const first = force(page).getByRole('article').first();
  await expect(first).toContainText('Overruled 2x');
  await expect(first).toContainText('about telemetry');
  await first.getByRole('button', { name: 'Retire rule' }).click();
  await first.getByRole('button', { name: 'Retire', exact: true }).click();
  await expect(force(page).getByRole('article')).toHaveCount(1);
  await expect.poll(() => synced('rule-telemetry')).toMatchObject({ state: 'retired', decided_by: 'forge:local-user' });
  await screen(page, 'learning-retired');
});

test('a rule retired elsewhere while the page was open is refused with a message', async ({ page }) => {
  await open(page, 1); // the telemetry rule was retired by the test before
  const legacy = force(page).getByRole('article').filter({ hasText: 'about legacy' });
  // a teammate retires it first, through the same door
  await invoke(needEnv('E2E_LOCAL_FORGE'), 'rule.decide', { project_key: inbox, id: 'rule-legacy', state: 'retired' });
  await legacy.getByRole('button', { name: 'Retire rule' }).click();
  await legacy.getByRole('button', { name: 'Retire', exact: true }).click();
  await expect(legacy.getByText(/rule rule-legacy is retired, not accepted; reload it/)).toBeVisible();
});
