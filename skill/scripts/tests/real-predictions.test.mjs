// @ts-check
// C1 (tiger triage-memory 2026-11-25): trust and quality score only real predictions. A line with neither a judge
// verdict nor a decided precedent is stored with no prediction; a store-made `:memory` placeholder an older store
// holds reads as absent, so it never counts for or against a slice; `coverage` sits beside the agreement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runStart } from '../lib/store.mjs';
import { show } from '../lib/memory.mjs';
import { qualityReport } from '../lib/quality.mjs';
import { trustReport } from '../lib/trust.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

test('a line with no verdict and no precedent stores no prediction; the warning stays', () => {
  const home = tempDir('real-pred');
  const db = openStore(join(home, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
    const r = propose(db, run, candidate({ topic: 'lonely card', anchors: ['src/lonely.js'] }), { kinds: KINDS });
    assert.equal(r.warning, 'no-predicted-verdict');
    const card = /** @type {any} */ (show(db, String(r.fp))).card;
    assert.deepEqual(['predicted_verdict', 'predicted_why', 'predicted_by'].filter((k) => k in card), []);
  } finally { db.close(); removeDir(home); }
});

test('placeholder predictions are absent for trust and quality; coverage is the predicted share', () => {
  const home = tempDir('real-pred');
  const db = openStore(join(home, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
    /** @param {string} topic @param {string | undefined} predicted @param {'accepted' | 'snoozed'} to */
    const card = (topic, predicted, to) => {
      const fp = String(propose(db, run, candidate({ lens: 'doc-drift', kind: 'stale', topic, anchors: [`docs/${topic}.md`],
        ...(predicted ? { predicted_verdict: predicted, predicted_why: 'judged' } : {}) }), { kinds: KINDS }).fp);
      move(db, fp, 'verified', { by: 'skill:dowser-verify' });
      db.prepare("UPDATE proposals SET band = 'ranked' WHERE fp = ?").run(fp);
      move(db, fp, to, { by: 'human:ann' });
      return fp;
    };
    for (let i = 0; i < 5; i++) card(`judged ${i}`, i < 4 ? 'accept' : 'defer', i < 4 ? 'accepted' : 'snoozed');
    // an older store's placeholder: a `defer` the store wrote with no precedent behind it
    for (let i = 0; i < 7; i++) {
      const fp = card(`legacy ${i}`, undefined, 'accepted');
      db.prepare("UPDATE proposals SET predicted_verdict = 'defer', predicted_why = 'no recorded decision on similar work; a person decides', predicted_by = 'dowser-doc-drift@1.0.0:memory' WHERE fp = ?").run(fp);
    }
    // S1: the trust window counts the judge's predicted accepts (4, all accepted); coverage stays the predicted share
    const slice = trustReport(db, { slice: 'technical|doc-drift|-|-' }).slices[0];
    assert.deepEqual([slice.n, slice.precision, slice.coverage], [4, 1, 0.417], '4 of 4 predicted accepts accepted; 5 of 12 decided items carried a prediction');
    const q = /** @type {any} */ (qualityReport(db)).slices[0];
    assert.deepEqual(q.prediction, { n: 5, agreed: 5, rate: 1, coverage: 0.417 });
    assert.equal(q.decided.n, 12);
  } finally { db.close(); removeDir(home); }
});
