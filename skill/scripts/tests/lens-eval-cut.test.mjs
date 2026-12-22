// @ts-check
// lens-eval cuts at the budget in the scorer (budget_scope: cut) and scores the order: a one-lens eval scan gets every
// free run slot, so the store's own `ranked` band never left a seeded item out. The cut ranks the survivors in the
// store's order up to the budget, and ndcg_at_budget, p1_worst_rank and impact_err read that order. `--rescore`
// re-scores a saved capture at $0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emittedOf, evalRow, expectedFor, scoreLens } from '../lib/score.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/lens-fixture/', import.meta.url));
const TOOL = fileURLToPath(new URL('../../../tools/lens-eval.mjs', import.meta.url));
const expected = JSON.parse(readFileSync(join(FIXTURE, '_expected.json'), 'utf8'));

const EXP = [
  { lens: 'doc-drift', id: 'a', anchor: 'docs/a.md', priority: 1, expected_impact: 7, why: 'w' },
  { lens: 'doc-drift', id: 'b', anchor: 'docs/b.md', priority: 1, expected_impact: 6, why: 'w' },
  { lens: 'doc-drift', id: 'c', anchor: 'docs/c.md', priority: 2, why: 'w' },
  { lens: 'doc-drift', id: 'd', anchor: 'docs/d.md', priority: 2, why: 'w' },
  { lens: 'doc-drift', id: 'e', anchor: 'docs/e.md', priority: 3, why: 'w' },
  { lens: 'doc-drift', id: 'f', anchor: 'docs/f.md', priority: 3, why: 'w' },
];
/** @param {string} id @param {number | undefined} score @param {Record<string, unknown>} [more] */
const card = (id, score, more = {}) => ({ lens: 'doc-drift', fp: `fp-${id}`, title: id, anchors: [`docs/${id}.md`], score, confidence: 'high', band: 'ranked', ...more });

test('cut: 6 survivors with budget 4 give 4 ranked and 2 reserve, and a seeded item ranked 5th is a reserve hit', () => {
  // the store ranked all six (free slots); the cut ranks a, c, d, e and leaves b (5th) and f in reserve
  const s = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 4, cut: true,
    emitted: [card('a', 60), card('c', 50), card('d', 45), card('e', 40), card('b', 30), card('f', 20)] });
  assert.equal(s.budget_scope, 'cut');
  assert.deepEqual(s.reserve_hits, ['b', 'f']);
  assert.equal(s.recall, 1);
  assert.equal(s.recall_at_budget, 1, 'four distinct seeded items in the cut');
  assert.equal(s.priority1_found, 1, 'b is priority 1 and fell below the cut');
  assert.equal(s.p1_worst_rank, 5);
  assert.ok(/** @type {number} */ (s.ndcg_at_budget) < 1);
  // the same cards scored without the cut read full, as every ranked-scope row has since 2026-10-30
  const ranked = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 4,
    emitted: [card('a', 60), card('c', 50), card('d', 45), card('e', 40), card('b', 30), card('f', 20)] });
  assert.deepEqual([ranked.budget_scope, ranked.priority1_found, 'reserve_hits' in ranked, 'ndcg_at_budget' in ranked], ['ranked', 2, false, false]);
});

test('cut: order is the store\'s (score, then confidence, evidence count, fp), whatever order the cards arrive in', () => {
  const s = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 2, cut: true, emitted: [
    card('c', 40, { confidence: 'low' }), card('a', 40, { confidence: 'high' }), card('b', undefined), card('d', 40, { confidence: 'high', evidence: [{ ref: 'x' }, { ref: 'y' }] }),
  ] });
  // d (two evidence rows) before a (none) at equal score and confidence; c low; b unscored last
  assert.deepEqual(s.reserve_hits?.sort(), ['b', 'c']);
  assert.equal(s.p1_worst_rank, 4, 'b, unscored, is last');
});

test('cut: P14\'s five-seed replay reads nDCG@4 1.000 in ideal order and 0.674 reversed, band recall 1.0 in both', () => {
  // P14's five seeds are the in-scope opportunity items of fixture v4/v5 (v6 added two more, left out of this replay)
  const P14 = ['opp-order-tracking-link', 'opp-orders-csv-export', 'opp-guest-checkout-default', 'opp-receipt-self-resend', 'opp-orders-status-filter'];
  const seeds = expectedFor(expected, 'opportunity').filter((e) => P14.includes(e.id));
  assert.equal(seeds.length, 5);
  const ideal = [...seeds].sort((x, y) => (x.priority ?? 9) - (y.priority ?? 9));
  /** @param {typeof seeds} order */
  const emit = (order) => order.map((e, i) => ({ lens: 'opportunity', fp: `fp${i}`, title: e.id, anchors: [e.anchor], score: 100 - i, confidence: 'high', band: 'ranked' }));
  const up = scoreLens({ expected, lens: 'opportunity', budget: 4, cut: true, emitted: emit(ideal) });
  const down = scoreLens({ expected, lens: 'opportunity', budget: 4, cut: true, emitted: emit([...ideal].reverse()) });
  assert.deepEqual([up.ndcg_at_budget, up.priority1_found, up.recall_at_budget, up.p1_worst_rank], [1, 2, 1, 2]);
  assert.deepEqual([down.ndcg_at_budget, down.priority1_found, down.recall_at_budget, down.p1_worst_rank], [0.674, 1, 1, 5]);
  // the store's ranked band (every survivor ranked) cannot tell them apart
  const bandUp = scoreLens({ expected, lens: 'opportunity', budget: 4, emitted: emit(ideal) });
  const bandDown = scoreLens({ expected, lens: 'opportunity', budget: 4, emitted: emit([...ideal].reverse()) });
  assert.deepEqual([bandUp.recall_at_budget, bandUp.priority1_found], [bandDown.recall_at_budget, bandDown.priority1_found]);
});

test('cut: a repeat card on a counted item gains nothing; decoys gain nothing; impact_err averages the best cards', () => {
  const s = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 3, cut: true,
    emitted: [card('a', 60, { impact: 9 }), card('a', 55, { impact: 1, anchors: ['docs/a.md'] }), card('b', 50, { impact: 6 })] });
  // gains [3, 0, 3] against the ideal [3, 3, 2]
  const want = (3 + 0 + 3 / 2) / (3 + 3 / Math.log2(3) + 2 / 2);
  assert.equal(s.ndcg_at_budget, Math.round(want * 1000) / 1000);
  assert.equal(s.impact_err, 1, 'a: |9 - 7| from its best card, b: |6 - 6|; mean 1');
});

test('cut: per_run below the budget narrows the cut and is recorded', () => {
  const cards = [card('a', 60), card('b', 50), card('c', 45), card('d', 40)];
  const four = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 4, cut: true, emitted: cards });
  const two = scoreLens({ expected: EXP, lens: 'doc-drift', budget: 4, cut: true, per_run: 2, emitted: cards });
  assert.equal('per_run' in four, false);
  assert.equal(two.per_run, 2);
  assert.deepEqual(two.reserve_hits, ['c', 'd']);
});

test('emittedOf carries fp, score, confidence and impact for the cut', () => {
  const { emitted } = emittedOf([{ fp: 'f1', card: { fp: 'f1', lens: 'doc-drift', title: 't', anchors: [], status: 'verified', band: 'ranked', score: 42, confidence: 'medium', impact: 6 }, evidence: [{ ref: 'r' }] }]);
  assert.deepEqual([emitted[0].fp, emitted[0].score, emitted[0].confidence, emitted[0].impact, emitted[0].evidence?.length], ['f1', 42, 'medium', 6, 1]);
});

test('--rescore reproduces a capture\'s row exactly at $0, and --per-run 2 gives a different row', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dowser-rescore-'));
  try {
    const seeds = expectedFor(expected, 'doc-drift').filter((e) => !e.decoy && !e.excluded_by_direction);
    const shown = seeds.map((e, i) => ({ fp: `fp${i}`, card: { fp: `fp${i}`, lens: 'doc-drift', kind: e.kind, title: e.id, anchors: [e.anchor], status: 'verified', band: 'ranked', score: 50 - i * 3, confidence: 'high' }, evidence: [{ ref: e.anchor }] }));
    const capture = 'lens-eval-captures/t-doc-drift.json';
    mkdirSync(join(dir, 'lens-eval-captures'));
    writeFileSync(join(dir, capture), JSON.stringify({ format: 'lens-eval-capture/1', ts: '2026-11-25T00:00:00.000Z', lens: 'doc-drift', lens_version: '0.3.4', budget: 4, fixture_version: expected.fixture_version, capture, shown }));
    const { emitted, dropped } = emittedOf(shown);
    const row = evalRow(scoreLens({ expected, emitted, lens: 'doc-drift', verify_dropped: dropped, budget: 4, cut: true }),
      { ts: '2026-11-25T00:00:00.000Z', lens: 'doc-drift', lens_version: '0.3.4', verify_dropped: dropped, fixture_version: expected.fixture_version, capture });
    writeFileSync(join(dir, 'evals.jsonl'), JSON.stringify(row) + '\n');
    const run = (/** @type {string[]} */ ...extra) => {
      const r = spawnSync(process.execPath, [TOOL, '--rescore', capture, '--evals', join(dir, 'evals.jsonl'), ...extra], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    const same = run();
    assert.equal(same.matches_row, true);
    assert.deepEqual(same.row, row);
    const two = run('--per-run', '2');
    assert.equal(two.matches_row, false);
    assert.equal(two.row.per_run, 2);
    assert.notDeepEqual(two.row.reserve_hits, row.reserve_hits);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fixture v5: every in-scope seeded item carries an expected_impact from its pack\'s Impact table (1-10)', () => {
  assert.equal(expected.fixture_version, 6);
  const seeded = expected.items.filter((/** @type {any} */ i) => !i.decoy && !i.excluded_by_direction);
  for (const i of seeded) assert.ok(Number.isInteger(i.expected_impact) && i.expected_impact >= 1 && i.expected_impact <= 10, i.id);
  assert.ok(!expected.items.some((/** @type {any} */ i) => (i.decoy || i.excluded_by_direction) && i.expected_impact !== undefined), 'decoys and excluded items carry none');
});
