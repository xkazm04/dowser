// @ts-check
// Tiger scan-engine C4: scoreReplay scores a replayed scan (one lens, fresh home, at a decided run's own commit)
// against that run's labels: hit_at_budget, reject_in_cut, nDCG at the cut, fp_stable and anchor_dupe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreReplay } from '../lib/score.mjs';

/** @param {string} fp @param {'positive' | 'negative' | 'unlabelled'} label @param {Record<string, unknown>} [o] */
const L = (fp, label, o = {}) => ({ fp, lens: 'ux-friction', anchors: [`src/${fp}.js#f`], label, gain: 3, decider: 'human', ...o });
/** @param {string} fp @param {number} score @param {string} [anchorOf] */
const C = (fp, score, anchorOf = fp) => ({ fp, lens: 'ux-friction', anchors: [`src/${anchorOf}.js#f`], score, confidence: 'high', title: fp });
const labels = [L('a', 'positive'), L('b', 'positive'), L('c', 'positive', { gain: 2 }), L('r', 'negative'), L('u', 'unlabelled')];

test('a replay ranking a rejected card above an accepted one reads a lower hit_at_budget and reject_in_cut 1', () => {
  const good = scoreReplay({ labels, lens: 'ux-friction', budget: 3, emitted: [C('a', 90), C('b', 80), C('c', 70), C('r', 60)] });
  const bad = scoreReplay({ labels, lens: 'ux-friction', budget: 3, emitted: [C('r', 95), C('a', 90), C('b', 80), C('c', 70)] });
  assert.deepEqual([good.hit_at_budget, good.reject_in_cut, good.ndcg_at_budget], [1, 0, 1]);
  assert.deepEqual([bad.hit_at_budget, bad.reject_in_cut], [0.667, 1]);
  assert.ok(/** @type {number} */ (bad.ndcg_at_budget) < 1);
  assert.deepEqual(good.by_decider, { human: { n: 3, hit_at_budget: 1 } });
});

test('a re-worded card on the same anchors under a new fp counts in anchor_dupe, an exact fp in fp_stable; a new card is unlabelled, not false', () => {
  const s = scoreReplay({ labels, lens: 'ux-friction', budget: 4, emitted: [C('a', 90), C('x1', 85, 'b'), C('new', 50)] });
  assert.equal(s.labelled, 4);
  assert.equal(s.fp_stable, 1, 'a came back under its own fp');
  assert.equal(s.anchor_dupe, 1, 'b came back re-worded under fp x1');
  assert.equal(s.unlabelled_new, 1);
  assert.equal(s.hit_at_budget, 0.667, 'a and b of three positives');
});

test('per_run narrows the cut; with no positives the hit and ndcg are absent, never 0', () => {
  const s = scoreReplay({ labels, lens: 'ux-friction', budget: 4, per_run: 1, emitted: [C('a', 90), C('b', 80)] });
  assert.deepEqual([s.per_run, s.hit_at_budget], [1, 1]);
  const none = scoreReplay({ labels: [L('r', 'negative')], lens: 'ux-friction', budget: 4, emitted: [C('r', 90)] });
  assert.deepEqual(['hit_at_budget' in none, 'ndcg_at_budget' in none, none.reject_in_cut], [false, false, 1]);
});
