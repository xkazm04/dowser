// @ts-check
// S2 (tiger triage-inbox 2026-11-25): findings merged into an existing Jira issue show in that issue's Dowser panel,
// with the evidence later scans added (marked new after the merge), filtered by inbox access before anything is read
// into the answer. Before: panelForIssue read only `issue_ref`, so a card merged into SHOP-17 was invisible there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, countingDb, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';

const SHOP = 'github-com-Acme-Shop';
const OPS = 'github-com-Acme-Ops';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'panel'));

/** Two inboxes (Jira projects SHOP and OPS), one card each merged into SHOP-17, which Dowser did not create. */
async function seeded() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record({ topic: 'csv export' })], { project_key: SHOP, run_id: 'r-1' }));
  await tool(d, 'dowser_proposals_push', pushArgs([record({ topic: 'pdf export' })], { project_key: OPS, run_id: 'r-1', repo_url: 'https://github.com/Acme/Ops' }));
  await res(d, 'settings.set', { project_key: SHOP, jira_project_key: 'SHOP', issue_type_id: '10001' });
  await res(d, 'settings.set', { project_key: OPS, jira_project_key: 'OPS', issue_type_id: '10001' });
  assert.equal((await res(d, 'verdict.merge', { ref: 'DW-1', into: 'SHOP-17' })).card.status, 'merged');
  d.clock.tick(60_000);
  assert.equal((await res(d, 'verdict.merge', { ref: 'DW-2', into: 'SHOP-17' })).card.status, 'merged');
  return d;
}

test('two cards merged into SHOP-17 and a later quote on one: the panel returns both findings and the new quote', async () => {
  const d = await seeded();
  d.clock.tick(3_600_000);
  const grown = record({ topic: 'csv export', evidence: [
    { type: 'code', ref: 'src/reports/export.js:12', quote: 'export function exportReport() {' },
    { type: 'code', ref: 'src/reports/csv.js:3', quote: 'throw new Error("csv is not supported")' },
  ] });
  const out = await tool(d, 'dowser_proposals_push', pushArgs([grown], { project_key: SHOP, run_id: 'r-2' }));
  assert.equal(out.results[0].result, 'updated');

  const panel = await res(d, 'panel.forIssue', { issue_key: 'SHOP-17' });
  assert.equal(panel.card, undefined, 'Dowser did not create SHOP-17');
  assert.deepEqual(panel.history, []);
  assert.deepEqual(panel.merged.map((/** @type {any} */ c) => [c.ref, c.status, c.merged_into]), [['DW-1', 'merged', 'SHOP-17'], ['DW-2', 'merged', 'SHOP-17']]);
  const csv = panel.merged[0];
  assert.deepEqual(csv.evidence.map((/** @type {any} */ e) => [e.ref, e.new ?? false]), [['src/reports/export.js:12', false], ['src/reports/csv.js:3', true]],
    'the quote pushed after the merge is there, marked new');
  assert.match(csv.evidence[1].link, /^https:\/\/github\.com\/Acme\/Shop\/blob\/abc123\/src\/reports\/csv\.js#L3$/);
});

test('a caller who may open only one inbox sees exactly one finding; one who may open none sees the empty panel', async () => {
  const d = await seeded();
  d.perms.deny.add('BROWSE_PROJECTS:OPS').add('ADMINISTER');
  const panel = await res(d, 'panel.forIssue', { issue_key: 'SHOP-17' });
  assert.deepEqual(panel.merged.map((/** @type {any} */ c) => c.ref), ['DW-1']);
  assert.ok(!JSON.stringify(panel).includes('pdf export'), 'nothing of the closed inbox is in the answer');
  d.perms.deny.add('BROWSE_PROJECTS:SHOP');
  assert.deepEqual(await res(d, 'panel.forIssue', { issue_key: 'SHOP-17' }), { history: [] });
});

test('an accepted card and a finding merged into its issue: both, the accepted one as the card', async () => {
  const d = await seeded();
  await tool(d, 'dowser_proposals_push', pushArgs([record({ topic: 'xls export' })], { project_key: SHOP, run_id: 'r-2' }));
  const acc = await res(d, 'verdict.accept', { ref: 'DW-3' });
  const key = acc.card.issue_ref;
  await tool(d, 'dowser_proposals_push', pushArgs([record({ topic: 'json export' })], { project_key: SHOP, run_id: 'r-3' }));
  assert.equal((await res(d, 'verdict.merge', { ref: 'DW-4', into: key })).card.merged_into, key);
  const panel = await res(d, 'panel.forIssue', { issue_key: key });
  assert.equal(panel.card.ref, 'DW-3');
  assert.equal(panel.history.length, 1);
  assert.deepEqual(panel.merged.map((/** @type {any} */ c) => c.ref), ['DW-4']);
  // an issue no card names: one read, no permission call
  const c = countingDb(d.db);
  d.db = /** @type {any} */ (c);
  const calls = d.perms.calls.length;
  assert.deepEqual(await res(d, 'panel.forIssue', { issue_key: 'SHOP-999' }), { history: [] });
  assert.equal(d.perms.calls.length, calls);
  assert.equal(c.statements.filter((s) => /FROM proposals/.test(s.sql)).length, 1);
});
