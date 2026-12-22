// @ts-check
// S4 (tiger triage-inbox 2026-11-25): Accept creates the issue the owner previewed. Every card carries a content
// revision (title, rationale and body, evidence keys); the Accept dialog sends back the revision it showed, and an
// accept of a card a push revised since is refused before the claim, naming the change, with nothing created in Jira.
// An identical re-push keeps the revision. Before: accept built the issue from the row at claim time, so a same-fp
// push between preview and confirm filed different content (verdicts.mjs accept).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'inbox'));

async function seeded() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([{ ...record(), title: 'Title A' }], { run_id: 'r-1' }));
  await res(d, 'settings.set', { project_key: PK, jira_project_key: 'SHOP', issue_type_id: '10001' });
  return d;
}
/** The card as the inbox read shows it. @param {any} d */
const read = async (d) => (await res(d, 'proposal.get', { ref: 'DW-1' })).card;

test('read at title A, a push renames it B, accept with revision A: no issue, the change named; with B: one issue titled B', async () => {
  const d = await seeded();
  const a = await read(d);
  assert.match(a.revision, /^[0-9a-f]{10}\.[0-9a-f]{10}\.[0-9a-f]{10}\.1$/);
  d.clock.tick(60_000);
  await tool(d, 'dowser_proposals_push', pushArgs([{ ...record(), title: 'Title B' }], { run_id: 'r-2' }));

  const stale = await res(d, 'verdict.accept', { ref: 'DW-1', revision: a.revision });
  assert.equal(stale.error, 'bad-input');
  assert.match(stale.message, /^DW-1 changed since you opened the preview: the title is now "Title B"\. Nothing was created in Jira/);
  assert.equal(d.jira.created.length, 0, 'zero issues created');
  const row = /** @type {any} */ (d.db.raw.prepare("SELECT status, accept_claim, issue_ref FROM proposals WHERE ref = 'DW-1'").get());
  assert.deepEqual([row.status, row.accept_claim, row.issue_ref], ['open', null, null], 'refused before the claim');

  const b = await read(d);
  assert.notEqual(b.revision, a.revision);
  const ok = await res(d, 'verdict.accept', { ref: 'DW-1', revision: b.revision });
  assert.equal(ok.card.status, 'accepted');
  assert.deepEqual(d.jira.created.map((c) => c.summary), ['Title B']);
});

test('an identical re-push between read and accept: one issue, no reconfirmation', async () => {
  const d = await seeded();
  const a = await read(d);
  d.clock.tick(60_000);
  await tool(d, 'dowser_proposals_push', pushArgs([{ ...record(), title: 'Title A' }], { run_id: 'r-2', head_sha: 'def456' }));
  assert.equal((await read(d)).revision, a.revision, 'a re-push of the same content keeps the revision');
  const ok = await res(d, 'verdict.accept', { ref: 'DW-1', revision: a.revision });
  assert.equal(ok.card.status, 'accepted');
  assert.equal(d.jira.created.length, 1);
});

test('new evidence and a changed write-up are named; a malformed revision is bad-input; no revision accepts as before', async () => {
  const d = await seeded();
  const a = await read(d);
  d.clock.tick(60_000);
  const grown = { ...record({ evidence: [
    { type: 'code', ref: 'src/reports/export.js:12', quote: 'export function exportReport() {' },
    { type: 'ticket', ref: 'SHOP-9', url: 'https://acme.atlassian.net/browse/SHOP-9' },
  ] }), title: 'Title A' };
  grown.body = grown.body.replace('Add CSV export.', 'Add CSV and TSV export.');
  const pushed = await tool(d, 'dowser_proposals_push', pushArgs([grown], { run_id: 'r-2' }));
  assert.equal(pushed.results[0].result, 'updated');
  const out = await res(d, 'verdict.accept', { ref: 'DW-1', revision: a.revision });
  assert.match(out.message, /: the write-up changed; the evidence changed \(1 -> 2 items\)\./);
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-1', revision: 'abc' })).error, 'bad-input');
  assert.equal(d.jira.created.length, 0);
  // Rovo and a delegate send no revision: the card is accepted as it is now
  const ok = await res(d, 'verdict.accept', { ref: 'DW-1' });
  assert.equal(ok.card.status, 'accepted');
  assert.equal(d.jira.created.length, 1);
});

test('a stamped issue from an earlier accept is reused even with a stale revision (no second issue, no refusal)', async () => {
  const d = await seeded();
  const a = await read(d);
  d.db.failNext = /^INSERT INTO verdicts|UPDATE proposals SET status = \?/;
  const first = await res(d, 'verdict.accept', { ref: 'DW-1', revision: a.revision });
  assert.ok(first.error, 'the record step failed after Jira created the issue');
  assert.equal(d.jira.created.length, 1);
  d.clock.tick(200_000);
  await tool(d, 'dowser_proposals_push', pushArgs([{ ...record(), title: 'Title B' }], { run_id: 'r-2' }));
  const again = await res(d, 'verdict.accept', { ref: 'DW-1', revision: a.revision });
  assert.equal(again.card.status, 'accepted');
  assert.equal(d.jira.created.length, 1, 'the stamped issue is reused');
});
