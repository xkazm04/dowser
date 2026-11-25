// @ts-check
// C2 (tiger triage-memory): dowser_reflect_sync files a runner's local decisions (`decided_json`) as decided items -
// one proposals row already decided (never open, no Jira issue, decided_before_push), its evidence and one verdict
// row - and never overwrites an fp the inbox holds (`present` or `conflict`). dowser_memory_pull `fps` returns
// exactly the named decided items.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runTool } from '../src/core/app.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} deps @param {string} name @param {object} args */
const tool = (deps, name, args) => /** @type {Promise<any>} */ (runTool(deps, name, args, ME));
/** A locally decided record. @param {string} topic @param {Record<string, unknown>} d */
const decided = (topic, d) => ({ ...record({ topic }), ...d });

test('decided_json: filed as decided items with one verdict each; open inbox items stay open; a replay is present', async () => {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record({ topic: 'open item' })]));
  const rej = decided('billing export', { status: 'rejected', reason: 'not-our-direction', note: 'dropping exports', decided_by: 'human:ann', decided_at: '2026-10-27T08:00:00.000Z' });
  const snz = decided('dark mode', { status: 'snoozed', snooze_until: '2026-12-01', decided_by: 'human:ann', decided_at: '2026-10-27T08:01:00.000Z' });
  const acc = decided('offline accept', { status: 'accepted', decided_by: 'human:ann', decided_at: '2026-10-27T08:02:00.000Z' });
  const conflict = decided('open item', { status: 'rejected', reason: 'not-worth-it', decided_by: 'human:ann', decided_at: '2026-10-27T08:03:00.000Z' });
  const out = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', decided_json: JSON.stringify([rej, snz, acc, conflict]) });
  assert.deepEqual(out.decided.map((/** @type {any} */ x) => [x.fp, x.result, x.current]), [
    [rej.fp, 'filed', undefined], [snz.fp, 'filed', undefined], [acc.fp, 'refused', undefined], [conflict.fp, 'conflict', 'open']]);
  const rows = /** @type {any[]} */ (d.db.raw.prepare('SELECT fp, status, decided_before_push, via, issue_ref, reason, note, snooze_until, evidence_count FROM proposals ORDER BY id').all());
  assert.deepEqual(rows.map((r) => [r.status, r.decided_before_push, r.via]), [['open', null, null], ['rejected', 1, 'local'], ['snoozed', 1, 'local']]);
  assert.deepEqual([rows[1].reason, rows[1].note, rows[1].issue_ref, rows[1].evidence_count, rows[2].snooze_until], ['not-our-direction', 'dropping exports', null, 1, '2026-12-01']);
  const verdicts = /** @type {any[]} */ (d.db.raw.prepare('SELECT fp, status, via FROM verdicts ORDER BY seq').all());
  assert.deepEqual(verdicts.map((v) => [v.fp, v.status, v.via]), [[rej.fp, 'rejected', 'local'], [snz.fp, 'snoozed', 'local']]);
  const again = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', decided_json: JSON.stringify([rej]) });
  assert.deepEqual(again.decided.map((/** @type {any} */ x) => x.result), ['present']);
  assert.equal(d.db.raw.prepare('SELECT COUNT(*) AS n FROM verdicts').get()?.n, 2, 'a replay adds nothing');

  // the pull the skill's verdict cursor reads carries them; memory pull fps returns exactly those
  const pulled = await tool(d, 'dowser_memory_pull', { project_key: PK, after: '0', fps: `${snz.fp},${rej.fp},${record({ topic: 'open item' }).fp}` });
  assert.deepEqual(pulled.items.map((/** @type {any} */ i) => [i.fp, i.status]), [[rej.fp, 'rejected'], [snz.fp, 'snoozed']], 'an open fp is left out');
  assert.equal('rules' in pulled, false);
  assert.equal((await tool(d, 'dowser_memory_pull', { project_key: PK, after: '0', fps: 'nope' })).error, 'bad-input');
});
