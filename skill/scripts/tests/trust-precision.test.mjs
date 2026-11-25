// @ts-check
// S1 (tiger triage-memory 2026-11-25): trust grades L1 on what it automates. The window pools a lens's sizes
// (`<category>|<lens>|-|-`), counts only ranked cards the judge predicted `accept`, and earns L1 at 18 of the last 20
// kept or accepted with at least 5 explicit signals. Every sheet answer is an append-only triage_marks row; a keep
// moves no status. Every slice starts at L0 (a level is earned on a record). A reversal still drops a level; a
// delegate never counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runFinish, runStart } from '../lib/store.mjs';
import { allocateRun } from '../lib/budget.mjs';
import { applyDecisions } from '../lib/triage.mjs';
import { pretriageRun, syncTrust, trustReport } from '../lib/trust.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

const SLICE = 'product|opportunity|-|-';

function fresh() {
  const dir = tempDir('trust-precision');
  const db = openStore(join(dir, 'dowser.db'));
  let k = 0;
  /** A run with `n` verified, ranked opportunity cards predicted `predicted` by the judge. @param {number} n @param {string} [predicted] */
  const sheet = (n, predicted = 'accept') => {
    const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
    const fps = Array.from({ length: n }, () => {
      k++;
      const fp = String(propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic: `idea ${k}`, anchors: [`src/i${k}.js`], title: `Idea ${k}`,
        impact: 5, impact_why: 'x', effort: { size: ['XS', 'S', 'M'][k % 3], days_low: 1, days_high: 2, basis: ['b'] },
        predicted_verdict: predicted, predicted_why: 'judged' }), { kinds: KINDS }).fp);
      move(db, fp, 'verified', { by: 'skill:dowser-verify' });
      return fp;
    });
    allocateRun(db, run, { perLens: n, perRun: n });
    return { run, fps };
  };
  return { db, sheet, done: () => { db.close(); removeDir(dir); } };
}

const marks = (/** @type {any} */ db) => /** @type {any[]} */ (db.prepare('SELECT * FROM triage_marks ORDER BY id').all());

test('18 matched snoozes and 2 rejected accepts: accept precision 0 of 2, no earned event (it used to earn L1)', () => {
  const s = fresh();
  try {
    const defers = s.sheet(18, 'defer');
    for (const fp of defers.fps) move(s.db, fp, 'snoozed', { by: 'human:ann' });
    const accepts = s.sheet(2, 'accept');
    for (const fp of accepts.fps) move(s.db, fp, 'rejected', { by: 'human:ann', reason: 'not-worth-it' });
    assert.deepEqual(syncTrust(s.db), []);
    const sl = trustReport(s.db, { slice: SLICE }).slices[0];
    assert.deepEqual([sl.level, sl.start, sl.n, sl.precision], [0, 0, 2, 0]);
  } finally { s.done(); }
});

test('triage apply "2 reject; rest keep" on 10 rows appends 10 marks (8 swept) and no keep transition', () => {
  const s = fresh();
  try {
    const { run, fps } = s.sheet(10);
    const before = Number(/** @type {any} */ (s.db.prepare('SELECT COUNT(*) AS n FROM transitions').get()).n);
    const r = applyDecisions(s.db, run, { by: 'human:ann', decisions: '1 reject not-worth-it; 2 reject not-worth-it; rest keep' });
    assert.equal(r.out.marks, 10);
    const m = marks(s.db);
    assert.deepEqual([m.length, m.filter((x) => x.swept === 1).length, m.filter((x) => x.mark === 'reject').length], [10, 8, 2]);
    assert.equal(Number(/** @type {any} */ (s.db.prepare('SELECT COUNT(*) AS n FROM transitions').get()).n) - before, 2, 'only the two rejects moved');
    assert.ok(m.every((x) => x.slice === SLICE && x.band === 'ranked' && x.predicted_verdict === 'accept' && x.judged === 1), 'frozen as on the sheet');
    assert.ok(fps.length === 10);
    applyDecisions(s.db, run, { by: 'human:ann', decisions: 'rest keep' });
    assert.equal(marks(s.db).length, 10, 'a repeated answer adds nothing');
  } finally { s.done(); }
});

test('20 swept keeps earn nothing; with 5 explicit keeps, one earned event; a reversal drops it; a delegate never counts', () => {
  const s = fresh();
  try {
    const a = s.sheet(20);
    applyDecisions(s.db, a.run, { by: 'human:ann', decisions: 'rest keep' });
    assert.deepEqual(syncTrust(s.db), [], 'rest keep alone is not a record');
    assert.deepEqual([trustReport(s.db, { slice: SLICE }).slices[0].n, trustReport(s.db, { slice: SLICE }).slices[0].explicit], [20, 0]);

    const b = s.sheet(20);
    const ev = applyDecisions(s.db, b.run, { by: 'human:ann', decisions: '1,2,3,4,5 keep; rest keep' }).out.trust_events;
    assert.deepEqual(ev?.map((/** @type {any} */ e) => [e.slice, e.from, e.to, e.n, e.agreement]), [[SLICE, 0, 1, 20, 1]]);
    assert.match(ev[0].reason, /^earned: accept precision 20 of the last 20 predicted accepts kept or accepted \(5 explicit\)$/);
    assert.equal(trustReport(s.db, { slice: SLICE }).slices[0].level, 1);

    // L1: the next run's ranked accepts are machine pre-triaged; a person's reject of one is a reversal
    const c = s.sheet(3);
    const pre = pretriageRun(s.db, c.run);
    assert.equal(pre.pretriaged.length, 3);
    const down = (() => { move(s.db, c.fps[0], 'rejected', { by: 'human:ann', reason: 'not-worth-it' }); return syncTrust(s.db); })();
    assert.deepEqual(down.map((e) => [e.from, e.to]), [[1, 0]]);

    // a delegate's verdicts never count: 20 delegate accepts earn nothing
    const d = s.sheet(20);
    for (const fp of d.fps) { move(s.db, fp, 'pushed', { by: 'skill:dowser-sync' }); move(s.db, fp, 'accepted', { by: 'delegate:temper' }); }
    assert.deepEqual(syncTrust(s.db), []);
    assert.equal(trustReport(s.db, { slice: SLICE }).slices[0].level, 0);
  } finally { s.done(); }
});

test('every slice starts at L0; an L0 slice shows would_pretriage (the next rung, in shadow)', () => {
  const s = fresh();
  try {
    const { run } = s.sheet(2);
    const pre = pretriageRun(s.db, run);
    assert.deepEqual([pre.pretriaged.length, pre.would_pretriage.length], [0, 2]);
    const fp = String(propose(s.db, run, candidate({ lens: 'doc-drift', kind: 'stale', topic: 'readme port', anchors: ['README.md'], predicted_verdict: 'accept' }), { kinds: KINDS }).fp);
    assert.ok(fp);
    const tech = trustReport(s.db, { slice: 'technical|doc-drift|-|-' }).slices[0];
    assert.deepEqual([tech.level, tech.start], [0, 0], 'a technical slice no longer starts at L1 unearned');
    runFinish(s.db, { runId: run, lenses: {} });
  } finally { s.done(); }
});
