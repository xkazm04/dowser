// @ts-check
// C2 (tiger triage-inbox 2026-11-25): the sample's second act. A dowser-sample/2 bundle carries a later real scan of the
// same repository (`runs`); `sample.next` replays it onto the judge's decisions through the push code: a rejection
// holds, a snoozed card whose evidence grew comes back reopened, new cards arrive new, every run-1 card gets its code
// state from the bundled re-check, Learning sees two pushes, and a repeat answers `already` and writes no row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps } from './helpers.mjs';
import { runResolver } from '../src/core/app.mjs';
import { SAMPLE_KEY, checkSample, loadSample, nextSample } from '../src/core/sample.mjs';
import { evidenceKey } from '../src/shared/fingerprint.mjs';
import { nextBundledRun } from '../src/core/sample-bundle.mjs';
import BUNDLED from '../src/sample/self-scan.json' with { type: 'json' };

/** @param {any} d @param {string} key @param {Record<string, unknown>} [p] */
const res = async (d, key, p = {}) => /** @type {any} */ (await runResolver(d, key, p, ME, 'inbox'));

/** Run 1 of the bundle (its top level), whatever schema the bundled file has. */
const run1 = () => {
  const { runs: _, ...one } = /** @type {any} */ (structuredClone(BUNDLED));
  return { ...one, schema: 'dowser-sample/1' };
};

/**
 * A /2 bundle: run 1 as bundled, plus a later run that re-finds run-1 cards A and B (B with one more quote), finds one
 * new card, and carries the quote re-check of all six run-1 cards at its head (the first quote of each marked gone).
 */
function bundle() {
  const one = run1();
  const [A, B, ...rest] = one.proposals;
  const grownB = { ...structuredClone(B), evidence: [...B.evidence, { type: 'code', ref: 'skill/install.mjs:7', quote: 'const extra = true;' }] };
  const fresh = { ...structuredClone(rest[0]), fp: '0123456789abcdef', topic: 'a later finding', title: 'A later finding' };
  // a new card needs its own fingerprint: re-derive it as the push checks it
  return import('../src/shared/fingerprint.mjs').then(({ fingerprint }) => {
    fresh.fp = fingerprint({ lens: fresh.lens, kind: fresh.kind, topic: fresh.topic, anchors: fresh.anchors }, [fresh.kind]);
    const head = 'b'.repeat(40);
    const deliveries = one.proposals.map((/** @type {any} */ p) => {
      const quoted = p.evidence.filter((/** @type {any} */ e) => (e.type === 'code' || e.type === 'doc') && e.quote);
      return { fp: p.fp, state: 'partly', found: quoted.length - 1, total: quoted.length, checked_at: '2026-11-25T12:00:00.000Z', head_sha: head,
        gone: [evidenceKey(quoted[0]).key] };
    });
    return { ...one, schema: 'dowser-sample/2', runs: [{
      source: { repo_url: one.source.repo_url, head_sha: head, scanned_at: '2026-11-25T11:00:00.000Z', run_id: 'r-later-1' },
      lens_kinds_json: one.lens_kinds_json, proposals: [structuredClone(A), grownB, fresh], deliveries_json: JSON.stringify(deliveries),
    }] };
  });
}

test('a /2 bundle checks whole; a /1 bundle still loads', async () => {
  const b = await bundle();
  assert.equal(checkSample(b).runs?.length, 1);
  assert.throws(() => checkSample({ ...b, runs: [{ ...b.runs[0], source: { ...b.runs[0].source, run_id: b.source.run_id } }] }), /repeats an earlier run/);
  assert.throws(() => checkSample({ ...run1(), runs: [] }), /only in dowser-sample\/2/);
});

test('reject A, snooze B, accept C, then sample.next: A held, B reopened with its delta, a second push group, code state on all six', async () => {
  const d = makeDeps();
  const b = await bundle();
  assert.equal((await loadSample(d, ME, b)).created, 6);
  const runIds = () => new Set(d.db.raw.prepare('SELECT DISTINCT run_id FROM pushes WHERE project_key = ?').all(SAMPLE_KEY).map((r) => String(r.run_id)));
  assert.deepEqual(nextBundledRun(runIds(), b), { head_sha: 'b'.repeat(40), scanned_at: '2026-11-25T11:00:00.000Z' }, 'the strip can offer the next scan');
  const refs = (await res(d, 'inbox.list', { project_key: SAMPLE_KEY })).groups.flatMap((/** @type {any} */ g) => g.items);
  const byFp = Object.fromEntries(refs.map((/** @type {any} */ c) => [c.fp, c.ref]));
  const [A, B, C] = b.proposals;
  await res(d, 'settings.set', { project_key: SAMPLE_KEY, jira_project_key: 'SHOP', issue_type_id: '10001' });
  assert.equal((await res(d, 'verdict.reject', { refs: [byFp[A.fp]], reason: 'not-worth-it' })).error, undefined);
  assert.equal((await res(d, 'verdict.snooze', { refs: [byFp[B.fp]] })).error, undefined);
  assert.equal((await res(d, 'verdict.accept', { ref: byFp[C.fp] })).error, undefined);
  d.clock.tick(3_600_000);

  const out = await nextSample(d, ME, b);
  assert.deepEqual({ created: out.created, updated: out.updated, reopened: out.reopened, held: out.held, rechecked: out.rechecked, run_id: out.run_id },
    { created: 1, updated: 2, reopened: 1, held: 1, rechecked: 6, run_id: 'r-later-1' });

  const a = (await res(d, 'proposal.get', { ref: byFp[A.fp] })).card;
  assert.equal(a.status, 'rejected', 'a rejection holds');
  const open = (await res(d, 'inbox.list', { project_key: SAMPLE_KEY })).groups;
  assert.equal(open[0].run_id, 'r-later-1', 'a second push group, newest first');
  const bCard = open.flatMap((/** @type {any} */ g) => g.items).find((/** @type {any} */ c) => c.fp === B.fp);
  assert.equal(bCard.change, 'reopened');
  assert.equal(bCard.delta.since, 'decision');
  assert.equal(bCard.delta.new_evidence, 1);
  // code state on every run-1 card, decided or not
  for (const p of b.proposals) {
    const c = (await res(d, 'proposal.get', { ref: byFp[p.fp] })).card;
    assert.equal(c.code_sha, 'b'.repeat(40), p.title);
    assert.equal(c.code_total - c.code_found, 1);
    assert.equal(c.evidence.filter((/** @type {any} */ e) => e.gone).length <= 1, true);
  }
  // Learning sees two pushes, so the retro draws a trend
  const pushes = (await res(d, 'reflect.data', { project_key: SAMPLE_KEY })).pushes;
  assert.deepEqual(pushes.map((/** @type {any} */ p) => p.run_id), ['r-later-1', b.source.run_id]);
  // nothing left to offer, and a repeat writes nothing
  assert.equal(nextBundledRun(runIds(), b), undefined);
  const rows = d.db.raw.prepare('SELECT (SELECT COUNT(*) FROM pushes) + (SELECT COUNT(*) FROM proposals) + (SELECT COUNT(*) FROM evidence) + (SELECT COUNT(*) FROM deliveries) AS n').get()?.n;
  assert.deepEqual(await nextSample(d, ME, b), { project_key: SAMPLE_KEY, created: 0, already: true });
  assert.equal(d.db.raw.prepare('SELECT (SELECT COUNT(*) FROM pushes) + (SELECT COUNT(*) FROM proposals) + (SELECT COUNT(*) FROM evidence) + (SELECT COUNT(*) FROM deliveries) AS n').get()?.n, rows);
});

test('sample.next before the sample is loaded is bad-input; a bundle without later runs answers already', async () => {
  const d = makeDeps();
  const b = await bundle();
  await assert.rejects(nextSample(d, ME, b), /load the sample first/);
  await loadSample(d, ME, run1());
  assert.deepEqual(await nextSample(d, ME, run1()), { project_key: SAMPLE_KEY, created: 0, already: true });
});

test('budgeted and resumable: a cut-short replay finishes on the next call', async () => {
  const d = makeDeps();
  const b = await bundle();
  await loadSample(d, ME, b);
  const first = await nextSample(d, ME, b, { budgetMs: -1 });
  assert.equal(first.more, true);
  const second = await nextSample(d, ME, b);
  assert.equal(second.more, undefined);
  assert.equal(second.rechecked, 6);
  assert.equal((await nextSample(d, ME, b)).already, true);
});
