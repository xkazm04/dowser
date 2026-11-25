// @ts-check
// S3 (tiger triage-memory 2026-11-25): accepted work teaches by how it turned out. Exemplars are proven accepts first
// (rated right, or resolved in the code), then unrated; an accept rated wrong, abandoned in Jira or found again is
// never an exemplar but a counter_exemplar, and a lookalike of it is predicted `reject`. Jira's fates reach the skill
// through dowser_reflect_sync (`fates`, paged by `fates_since`), stored append-only; a person's rating outranks them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { getProposal, move, openStore, propose, runStart } from '../lib/store.mjs';
import { contextPack } from '../lib/memory.mjs';
import { exportOffers, ingestReflect } from '../lib/reflect.mjs';
import { ingestPush, ingestVerdicts, outbox } from '../lib/sync.mjs';
import { callTool, emptyBackend } from '../../../tools/mock-forge-mcp.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

const card = (/** @type {string} */ topic, /** @type {Record<string, unknown>} */ over = {}) => candidate({ lens: 'opportunity', kind: 'gap', topic, anchors: [`src/${topic}.js`], title: `T ${topic}`, predicted_verdict: 'accept', ...over });

test('exemplars: the oldest accept, rated right and resolved, comes first; the newest, rated wrong, is only a counter_exemplar', () => {
  const dir = tempDir('outcome-teaching');
  const db = openStore(join(dir, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full' }).id);
    const fps = ['one', 'two', 'three', 'four', 'five', 'six'].map((t, i) => {
      const fp = String(propose(db, run, card(`idea-${t}`), { kinds: KINDS }).fp);
      move(db, fp, 'verified', { by: 'skill:dowser-verify' });
      move(db, fp, 'accepted', { by: 'human:ann' });
      db.prepare('UPDATE proposals SET decided_at = ? WHERE fp = ?').run(`2026-11-0${i + 1}T10:00:00.000Z`, fp);
      return fp;
    });
    const [oldest] = fps;
    const newest = fps[5];
    db.prepare("INSERT INTO outcomes (fp, ref, rating, issue_ref, decided_by, recorded_at) VALUES (?, 'DW-1', 'right', 'SHOP-1', 'forge:bob', '2026-11-20T00:00:00Z')").run(oldest);
    db.prepare("INSERT INTO deliveries (fp, run_id, state, found, total, checked_at) VALUES (?, ?, 'resolved', 0, 1, '2026-11-20T00:00:00Z')").run(oldest, run);
    db.prepare("INSERT INTO outcomes (fp, ref, rating, note, issue_ref, decided_by, recorded_at) VALUES (?, 'DW-6', 'wrong', 'users never opened it', 'SHOP-6', 'forge:bob', '2026-11-21T00:00:00Z')").run(newest);
    const ctx = /** @type {any} */ (contextPack(db, { runId: run, lens: 'opportunity' }));
    assert.equal(ctx.exemplars[0].fp, oldest, 'proven first');
    assert.equal(ctx.exemplars.length, 5);
    assert.equal(ctx.exemplars.some((/** @type {any} */ e) => e.fp === newest), false, 'a wrong accept is never an exemplar');
    assert.deepEqual(ctx.counter_exemplars, [{ fp: newest, title: 'T idea-six', outcome: 'wrong', why: 'rated wrong: users never opened it' }]);
    assert.deepEqual(ctx.near.filter((/** @type {any} */ n) => n.outcome).map((/** @type {any} */ n) => [n.fp, n.outcome]).sort(), [[oldest, 'right'], [newest, 'wrong']].sort());
  } finally { db.close(); removeDir(dir); }
});

test('mock: an issue resolved Won\'t Do comes back as one fate (a replay adds none); a lookalike is predicted reject, "abandoned in Jira"', () => {
  const PK = 'github-com-acme-shop';
  const b = emptyBackend();
  const dir = tempDir('outcome-fates');
  const db = openStore(join(dir, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full' }).id);
    const fp = String(propose(db, run, card('webhook-retry-ui', { anchors: ['src/hooks.js#retry'] }), { kinds: KINDS }).fp);
    move(db, fp, 'verified', { by: 'skill:dowser-verify' });
    ingestPush(db, callTool(b, 'dowser_proposals_push', /** @type {any} */ (outbox(db, { projectKey: PK, runId: run }))));
    callTool(b, 'mock_decide', { fp, status: 'accepted', decided_by: 'forge:bob' });
    ingestVerdicts(db, callTool(b, 'dowser_verdicts_pull', { project_key: PK, cursor: '0' }));
    const ref = String(getProposal(db, fp)?.external_ref);
    callTool(b, 'mock_fate', { ref, fate: 'abandoned', status: "Won't Do" });

    const one = ingestReflect(db, callTool(b, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(db, PK))));
    assert.equal(one.out.fates_added, 1);
    const args = exportOffers(db, PK);
    assert.equal(typeof args.fates_since, 'string', 'the next sync pages forward from the newest fate');
    const two = ingestReflect(db, callTool(b, 'dowser_reflect_sync', /** @type {any} */ (args)));
    assert.equal(two.out.fates_added, 0, 'the boundary fate comes back and is not stored twice');
    assert.equal(Number(/** @type {any} */ (db.prepare('SELECT COUNT(*) AS n FROM fates').get()).n), 1);
    assert.equal(getProposal(db, fp)?.status, 'accepted', 'a fate never moves a status');

    const look = propose(db, run, card('webhook-retry-backoff', { anchors: ['src/hooks.js#retry'], predicted_verdict: undefined }), { kinds: KINDS });
    const p = /** @type {any} */ (getProposal(db, String(look.fp)));
    assert.equal(p.predicted_verdict, 'reject');
    assert.match(p.predicted_why, /^counter-precedent "T webhook-retry-ui" \([0-9a-f]{16}\) accepted, then abandoned in Jira \(Won't Do\)$/);
    const ctx = /** @type {any} */ (contextPack(db, { runId: run, lens: 'opportunity' }));
    assert.deepEqual(ctx.counter_exemplars.map((/** @type {any} */ c) => [c.fp, c.fate, c.why]), [[fp, 'abandoned', "abandoned in Jira (Won't Do)"]]);

    // a person's rating outranks the fate: rated right, it is an exemplar again
    db.prepare("INSERT INTO outcomes (fp, ref, rating, issue_ref, decided_by, recorded_at) VALUES (?, ?, 'right', 'MOCK-1', 'forge:bob', '2030-01-01T00:00:00Z')").run(fp, ref);
    const after = /** @type {any} */ (contextPack(db, { runId: run, lens: 'opportunity' }));
    assert.equal(after.counter_exemplars, undefined);
    assert.equal(after.exemplars[0].fp, fp);
  } finally { db.close(); removeDir(dir); }
});
