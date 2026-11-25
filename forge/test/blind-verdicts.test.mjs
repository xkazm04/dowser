// @ts-check
// L2 (tiger triage-inbox 2026-11-25): blind verdicts. A per-inbox setting seals Dowser's predicted verdict in the inbox
// until the person shows it; each verdict the inbox records carries `blind` (sealed true / seen false), and C1's score
// splits blind and seen agreement and scores by checking method. Rovo and delegate verdicts never carry `blind`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runRovo, runTool } from '../src/core/app.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'inbox'));

const BODY = (/** @type {string} */ method) => `## Summary\nx\n\n## Description\nx\n\n## Flow\n- a\n\n## Expected impact\ny\n\n## Evaluation\nMethod: ${method} - read it\nFalsified if: z`;
/** @param {string} topic @param {'accept' | 'reject' | 'defer'} verdict @param {string} method */
const card = (topic, verdict, method) => ({
  ...record({ topic, anchors: [`src/${topic}.js`] }), predicted_verdict: verdict, predicted_why: `why ${topic}`, body: BODY(method),
});

async function seeded() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([
    card('alpha', 'accept', 'quote'), card('beta', 'reject', 'quote'), card('gamma', 'accept', 'count'),
    card('delta', 'accept', 'count'), card('eps', 'reject', 'quote'), card('zeta', 'defer', 'count'),
    card('eta', 'accept', 'quote'), card('theta', 'accept', 'quote'),
  ], { run_id: 'r-1' }));
  await res(d, 'settings.set', { project_key: PK, jira_project_key: 'SHOP', issue_type_id: '10001' });
  return d;
}

test('the setting is per inbox, off by default, and shows on the inbox summary', async () => {
  const d = await seeded();
  assert.equal((await res(d, 'settings.get', {})).inboxes[0].blind_verdicts, undefined);
  const on = await res(d, 'settings.set', { project_key: PK, blind_verdicts: true });
  assert.equal(on.inbox.blind_verdicts, true);
  assert.equal((await res(d, 'settings.set', { project_key: PK, blind_verdicts: 'yes' })).error, 'bad-input');
  const off = await res(d, 'settings.set', { project_key: PK, blind_verdicts: false });
  assert.equal(off.inbox.blind_verdicts, undefined);
});

test('three of six verdicts sent blind: blind 3 and seen 3, agreement per axis, and by method', async () => {
  const d = await seeded();
  await res(d, 'settings.set', { project_key: PK, blind_verdicts: true });
  // blind: DW-1 accept (agree), DW-2 reject (agree), DW-3 reject (miss)
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-1', blind: true })).error, undefined);
  assert.equal((await res(d, 'verdict.reject', { refs: ['DW-2'], reason: 'not-worth-it', blind: true })).error, undefined);
  assert.equal((await res(d, 'verdict.reject', { refs: ['DW-3'], reason: 'not-worth-it', blind: true })).error, undefined);
  // seen: DW-4 accept (agree), DW-5 accept (miss), DW-6 snooze (agree)
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-4', blind: false })).error, undefined);
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-5', blind: false })).error, undefined);
  assert.equal((await res(d, 'verdict.snooze', { refs: ['DW-6'], blind: false })).error, undefined);
  assert.equal((await res(d, 'verdict.reject', { refs: ['DW-7'], reason: 'other', blind: 'maybe' })).error, 'bad-input');

  const p = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.deepEqual([p.n, p.agreed], [6, 4]);
  assert.deepEqual(p.blind, { n: 3, agreed: 2 });
  assert.deepEqual(p.seen, { n: 3, agreed: 2 });
  assert.deepEqual(p.methods, [{ method: 'count', n: 3, agreed: 2 }, { method: 'quote', n: 3, agreed: 2 }]);
  const pulled = (await tool(d, 'dowser_verdicts_pull', { project_key: PK })).verdicts;
  assert.deepEqual(pulled.map((/** @type {any} */ v) => v.blind), [true, true, true, false, false, false]);
});

test('Rovo and delegate verdicts never carry blind, and count in neither axis', async () => {
  const d = await seeded();
  await res(d, 'settings.set', { project_key: PK, blind_verdicts: true, delegate_until: '2026-10-31', delegate_accepts_per_day: 5, delegate_rejects_per_day: 5 });
  await runRovo(d, 'dowser_verdict_record', { ref: 'DW-1', status: 'rejected', reason: 'not-worth-it', blind: true }, ME);
  const smuggled = await tool(d, 'dowser_verdicts_record', { project_key: PK, verdicts_json: JSON.stringify([{ ref: 'DW-2', verdict: 'reject', reason: 'not-worth-it', blind: true }]) });
  assert.equal(smuggled.error, 'bad-input', 'a delegate cannot claim a blind verdict');
  await tool(d, 'dowser_verdicts_record', { project_key: PK, verdicts_json: JSON.stringify([{ ref: 'DW-2', verdict: 'reject', reason: 'not-worth-it' }]) });
  const pulled = (await tool(d, 'dowser_verdicts_pull', { project_key: PK })).verdicts;
  assert.equal(pulled.length, 2);
  assert.ok(pulled.every((/** @type {any} */ v) => !('blind' in v)));
  const p = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.equal(p.n, 1, 'the Rovo verdict is a person\'s; the delegate\'s is not scored');
  assert.equal(p.blind, undefined);
  assert.equal(p.seen, undefined);
});
