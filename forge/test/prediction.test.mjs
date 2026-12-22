// @ts-check
// "Did Dowser call it?" (C1): the card's predicted verdict is stamped on each verdict at decision time and
// reflect.data scores people's verdicts against it, per lens, with the newest misses; a delegate's verdicts and merges
// stay out; a re-push that changes a card's prediction after its verdict leaves the score unchanged; verdicts from
// before v044 get their prediction once from the stored card (backfillPredictions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';
import { backfillPredictions } from '../src/core/reflect.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'inbox'));

/**
 * A /2 record carrying a predicted verdict.
 * @param {string} topic @param {'accept' | 'reject' | 'defer'} verdict @param {Record<string, unknown>} [over]
 */
const predicted = (topic, verdict, over = {}) => ({
  ...record({ topic, anchors: [`src/${topic.replace(/ /g, '-')}.js`], ...(over.lens ? { lens: String(over.lens), kind: 'stale-doc' } : {}) }),
  predicted_verdict: verdict, predicted_why: `why ${topic}`, ...over,
});

/** Six cards: four the person will agree with, two contrary (DW-5 overrated, DW-6 underrated). */
const SIX = [
  predicted('alpha', 'accept'), predicted('beta', 'reject'), predicted('gamma', 'defer'), predicted('delta', 'accept'),
  predicted('eps', 'accept'), predicted('zeta', 'reject', { lens: 'doc-drift' }),
];

async function seeded() {
  const d = makeDeps();
  const out = await tool(d, 'dowser_proposals_push', pushArgs(SIX, { run_id: 'r-1' }));
  assert.equal(out.results.filter((/** @type {any} */ r) => r.result === 'created').length, 6);
  await res(d, 'settings.set', { project_key: PK, jira_project_key: 'SHOP', issue_type_id: '10001' });
  return d;
}

/** Decides the six: accept DW-1, reject DW-2, snooze DW-3, accept DW-4 (agreed); reject DW-5, accept DW-6 (misses). */
async function decideSix(/** @type {any} */ d) {
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-1' })).error, undefined);
  assert.equal((await res(d, 'verdict.reject', { refs: ['DW-2'], reason: 'not-worth-it' })).error, undefined);
  assert.equal((await res(d, 'verdict.snooze', { refs: ['DW-3'] })).error, undefined);
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-4' })).error, undefined);
  d.clock.tick(1000);
  assert.equal((await res(d, 'verdict.reject', { refs: ['DW-5'], reason: 'false-positive', note: 'the quote is a test fixture' })).error, undefined);
  d.clock.tick(1000);
  assert.equal((await res(d, 'verdict.accept', { ref: 'DW-6' })).error, undefined);
}

test('six verdicts against known predictions, two contrary: n 6, agreed 4, both misses with Dowser\'s why', async () => {
  const d = await seeded();
  assert.equal((await res(d, 'reflect.data', { project_key: PK })).prediction, undefined, 'nothing scored yet: no figure, not a zero');
  await decideSix(d);
  const p = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.deepEqual({ n: p.n, agreed: p.agreed, overrated: p.overrated, underrated: p.underrated, rate: p.rate }, { n: 6, agreed: 4, overrated: 1, underrated: 1, rate: 0.67 });
  assert.deepEqual(p.lenses, [
    { lens: 'opportunity', n: 5, agreed: 4, overrated: 1, underrated: 0, rate: 0.8 },
    { lens: 'doc-drift', n: 1, agreed: 0, overrated: 0, underrated: 1 },
  ], 'a lens under 5 decisions has counts and no rate');
  assert.deepEqual(p.misses.map((/** @type {any} */ m) => [m.ref, m.predicted, m.status, m.predicted_why, m.reason ?? null, m.note ?? null]), [
    ['DW-6', 'reject', 'accepted', 'why zeta', null, null],
    ['DW-5', 'accept', 'rejected', 'why eps', 'false-positive', 'the quote is a test fixture'],
  ], 'newest miss first, Dowser\'s why beside the person\'s reason');
});

test('a delegate\'s verdicts and a merge change n by 0', async () => {
  const d = await seeded();
  await decideSix(d);
  await tool(d, 'dowser_proposals_push', pushArgs([predicted('eta', 'accept'), predicted('theta', 'reject'), predicted('iota', 'accept')], { run_id: 'r-2' }));
  assert.equal((await res(d, 'settings.set', { project_key: PK, delegate_until: '2026-10-31', delegate_accepts_per_day: 5, delegate_rejects_per_day: 5 })).error, undefined);
  const rec = await tool(d, 'dowser_verdicts_record', { project_key: PK, verdicts_json: JSON.stringify([{ ref: 'DW-7', verdict: 'reject', reason: 'not-worth-it' }, { ref: 'DW-8', verdict: 'snooze' }]) });
  assert.deepEqual(rec.results.map((/** @type {any} */ r) => r.result), ['recorded', 'recorded']);
  assert.equal((await res(d, 'verdict.merge', { ref: 'DW-9', into: 'DW-1' })).error, undefined);
  const p = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.deepEqual([p.n, p.agreed], [6, 4]);
});

test('a re-push that changes a card\'s prediction after its verdict leaves the score unchanged', async () => {
  const d = await seeded();
  await decideSix(d);
  const before = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  // the reopen-free path: the same fps re-pushed with flipped predictions and the same evidence
  const flipped = SIX.map((r) => ({ ...r, predicted_verdict: r.predicted_verdict === 'accept' ? 'reject' : 'accept', predicted_why: 'changed later' }));
  d.clock.tick(60_000);
  await tool(d, 'dowser_proposals_push', pushArgs(flipped, { run_id: 'r-2' }));
  const stored = /** @type {any} */ (d.db.raw.prepare("SELECT record_json FROM proposals WHERE ref = 'DW-1'").get());
  assert.equal(JSON.parse(stored.record_json).predicted_verdict, 'reject', 'the card itself now carries the new prediction');
  const after = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.deepEqual(after, before);
});

test('backfill: verdicts logged before v044 get their prediction once from the stored card', async () => {
  const d = await seeded();
  await decideSix(d);
  // as an installation upgraded from v035 holds them: no prediction on the verdict rows, none marked done
  d.db.raw.exec('UPDATE verdicts SET predicted_verdict = NULL, predicted_why = NULL');
  d.db.raw.exec("DELETE FROM counters WHERE name = 'predictions_backfill_v1'");
  const p = (await res(d, 'reflect.data', { project_key: PK })).prediction;
  assert.deepEqual([p.n, p.agreed], [6, 4], 'day one: a figure from the stored cards');
  assert.deepEqual(await backfillPredictions(d), { stamped: 0 }, 'done once; never again');
  // a card without a prediction is never stamped, and does not keep the backfill from finishing
  const d2 = makeDeps();
  await tool(d2, 'dowser_proposals_push', pushArgs([record()], { run_id: 'r-1' }));
  await res(d2, 'verdict.reject', { refs: ['DW-1'], reason: 'not-worth-it' });
  assert.deepEqual(await backfillPredictions(d2, { page: 1 }), { stamped: 0 });
  assert.equal((await res(d2, 'reflect.data', { project_key: PK })).prediction, undefined);
});

test('backfill pages and stops at its budget, then resumes', async () => {
  const d = await seeded();
  await decideSix(d);
  d.db.raw.exec('UPDATE verdicts SET predicted_verdict = NULL, predicted_why = NULL');
  d.db.raw.exec("DELETE FROM counters WHERE name = 'predictions_backfill_v1'");
  const first = await backfillPredictions(d, { page: 2, budgetMs: 0 });
  assert.deepEqual(first, { stamped: 0, more: true }, 'no time left: nothing written, more to do');
  const second = await backfillPredictions(d, { page: 2 });
  assert.deepEqual(second, { stamped: 6 });
  const why = /** @type {any} */ (d.db.raw.prepare("SELECT predicted_verdict, predicted_why FROM verdicts WHERE external_ref = 'DW-5'").get());
  assert.deepEqual([why.predicted_verdict, why.predicted_why], ['accept', 'why eps']);
});
