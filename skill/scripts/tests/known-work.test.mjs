// @ts-check
// S2 (tiger triage-memory 2026-11-25): re-worded known work is named at propose (`near_held`), the person's call on a
// lookalike row is kept (`duplicate-of` on a reject or snooze, `distinct-from` on a keep), a pair judged distinct is
// not flagged again, and each run reports the share of its output that was known work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runFinish, runStart } from '../lib/store.mjs';
import { allocateRun } from '../lib/budget.mjs';
import { similar } from '../lib/memory.mjs';
import { qualityReport } from '../lib/quality.mjs';
import { exportOffers } from '../lib/reflect.mjs';
import { linksOf } from '../lib/edges.mjs';
import { applyDecisions, triageSheet } from '../lib/triage.mjs';
import { checkTrust } from '../../../forge/src/core/reflect.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

function fresh() {
  const dir = tempDir('known-work');
  const db = openStore(join(dir, 'dowser.db'));
  /** @param {string} run @param {string} topic @param {string[]} anchors */
  const prop = (run, topic, anchors) => propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic, anchors, title: `T ${topic}`, predicted_verdict: 'accept' }), { kinds: KINDS });
  return { db, prop, done: () => { db.close(); removeDir(dir); } };
}

test('a re-wording of rejected work is named at propose; a keep writes distinct-from and the next sheet shows no lookalike for the pair', () => {
  const s = fresh();
  try {
    const run1 = String(runStart(s.db, { mode: 'full', model: 'm' }).id);
    const R = String(s.prop(run1, 'export-csv-audit', ['src/a.js#f']).fp);
    move(s.db, R, 'verified', { by: 'skill:dowser-verify' });
    move(s.db, R, 'rejected', { by: 'human:ann', reason: 'not-worth-it' });
    runFinish(s.db, { runId: run1, lenses: {} });

    const run2 = String(runStart(s.db, { mode: 'full', model: 'm' }).id);
    const line = s.prop(run2, 'audit-log-csv-download', ['src/a.js#f']);
    assert.deepEqual([line.result, line.near_held], ['created', [R]], 'today a bare created');
    assert.equal(s.prop(run2, 'pricing-page', ['src/p.js']).near_held, undefined, 'unrelated work is not flagged');
    assert.equal(s.prop(run2, 'export-csv-audit', ['src/a.js#f']).result, 'suppressed', 'the same fingerprint is held back as before');
    const fp = String(line.fp);
    move(s.db, fp, 'verified', { by: 'skill:dowser-verify' });
    allocateRun(s.db, run2);
    const row = triageSheet(s.db, run2).rows.find((/** @type {any} */ r) => r.fp === fp);
    assert.equal(row.lookalike.fp, R);
    applyDecisions(s.db, run2, { by: 'human:ann', decisions: `${row.n} keep` });
    assert.deepEqual(linksOf(s.db, fp).map((l) => [l.kind, l.fp, l.by]), [['distinct-from', R, 'human:ann']]);
    assert.equal(triageSheet(s.db, run2).rows.find((/** @type {any} */ r) => r.fp === fp).lookalike, undefined, 'judged distinct: not flagged again');
    assert.equal(similar(s.db, fp).similar.some((/** @type {any} */ h) => h.fp === R), false);

    const fin = /** @type {any} */ (runFinish(s.db, { runId: run2, lenses: { opportunity: { state: 'ran' } } }));
    assert.deepEqual(fin.lenses.opportunity.known_work, { emitted: 3, suppressed: 1, near_held: 1, judged_same: 0, judged_distinct: 1, unjudged: 0 });
    assert.deepEqual(/** @type {any} */ (qualityReport(s.db)).known_work.opportunity, { emitted: 4, suppressed: 1, near_held: 1, judged_same: 0, judged_distinct: 1, unjudged: 0 });
    const trust = checkTrust(String(exportOffers(s.db, 'pk').trust_json));
    assert.equal(trust?.known_work?.opportunity.near_held, 1, 'reflect export carries it, and Forge keeps it');
  } finally { s.done(); }
});

test('a snooze of a lookalike row writes a human duplicate-of edge (judged same)', () => {
  const s = fresh();
  try {
    const run1 = String(runStart(s.db, { mode: 'full', model: 'm' }).id);
    const S = String(s.prop(run1, 'expose-capability-api', ['src/api.js#list']).fp);
    move(s.db, S, 'verified', { by: 'skill:dowser-verify' });
    move(s.db, S, 'snoozed', { by: 'human:ann' });
    const run2 = String(runStart(s.db, { mode: 'full', model: 'm' }).id);
    const line = s.prop(run2, 'api-capability-exposure', ['src/api.js#list']);
    assert.deepEqual(line.near_held, [S]);
    move(s.db, String(line.fp), 'verified', { by: 'skill:dowser-verify' });
    allocateRun(s.db, run2);
    const n = triageSheet(s.db, run2).rows[0].n;
    applyDecisions(s.db, run2, { by: 'human:ann', decisions: `${n} snooze` });
    assert.deepEqual(linksOf(s.db, String(line.fp)).map((l) => [l.kind, l.fp, l.by]), [['duplicate-of', S, 'human:ann']]);
    const fin = /** @type {any} */ (runFinish(s.db, { runId: run2, lenses: {} }));
    assert.deepEqual(fin.lenses.opportunity.known_work, { emitted: 1, suppressed: 0, near_held: 1, judged_same: 1, judged_distinct: 0, unjudged: 0 });
  } finally { s.done(); }
});
