// @ts-check
// C2 (tiger triage-memory 2026-11-25): every decision reaches the team's memory. A runner's local reject, snooze or
// merge of a card never pushed is filed in the inbox as a decided item (share_decisions=on; off by default), so a
// teammate's fresh store suppresses it; a returning runner pulls exactly the cards of verdicts it never held. The
// inbox is never overwritten: an fp it holds open answers `conflict`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runStart } from '../lib/store.mjs';
import { exportOffers, ingestReflect } from '../lib/reflect.mjs';
import { hydrate } from '../lib/hydrate.mjs';
import { ingestPush, ingestVerdicts, outbox } from '../lib/sync.mjs';
import { PREFS } from '../lib/memory.mjs';
import { callTool, emptyBackend } from '../../../tools/mock-forge-mcp.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

const PK = 'github-com-acme-shop';
const card = (/** @type {string} */ topic, /** @type {Record<string, unknown>} */ over = {}) => candidate({ lens: 'opportunity', kind: 'gap', topic, anchors: [`src/${topic}.js`], title: `T ${topic}`, predicted_verdict: 'accept', ...over });

/** A store in its own home. @param {string} tag */
function machine(tag) {
  const dir = tempDir(`team-${tag}`);
  const db = openStore(join(dir, 'dowser.db'));
  return { db, done: () => { db.close(); removeDir(dir); } };
}

/** The inbox's items by status. @param {any} b */
const inbox = (b) => Object.values(b.projects[PK].items).map((/** @type {any} */ it) => [it.fp, it.status]).sort();

test('share_decisions is a known preference; absent means off, and nothing is sent', () => {
  assert.deepEqual(PREFS.share_decisions, ['on', 'off']);
  const a = machine('off');
  try {
    const run = String(runStart(a.db, { mode: 'full' }).id);
    const fp = String(propose(a.db, run, card('billing-export'), { kinds: KINDS }).fp);
    move(a.db, fp, 'verified', { by: 'skill:dowser-verify' });
    move(a.db, fp, 'rejected', { by: 'human:ann', reason: 'not-our-direction' });
    assert.equal('decided_json' in exportOffers(a.db, PK), false);
  } finally { a.done(); }
});

test('local decisions reach the inbox as decided items; a fresh teammate suppresses them; a returning runner pulls the unknown cards', () => {
  const b = emptyBackend();
  const A = machine('a');
  const B = machine('b');
  const C = machine('c');
  try {
    // A pushes one card (the inbox exists, one open item), then rejects and snoozes two others it never pushed
    const runA = String(runStart(A.db, { mode: 'full' }).id);
    const open = String(propose(A.db, runA, card('open-item'), { kinds: KINDS }).fp);
    move(A.db, open, 'verified', { by: 'skill:dowser-verify' });
    ingestPush(A.db, callTool(b, 'dowser_proposals_push', /** @type {any} */ (outbox(A.db, { projectKey: PK, runId: runA }))));
    const rej = String(propose(A.db, runA, card('billing-export'), { kinds: KINDS }).fp);
    const snz = String(propose(A.db, runA, card('dark-mode-toggle'), { kinds: KINDS }).fp);
    for (const fp of [rej, snz]) move(A.db, fp, 'verified', { by: 'skill:dowser-verify' });
    move(A.db, rej, 'rejected', { by: 'human:ann', reason: 'not-our-direction', note: 'we are dropping billing exports' });
    move(A.db, snz, 'snoozed', { by: 'human:ann' });
    const acc = String(propose(A.db, runA, card('offline-accept'), { kinds: KINDS }).fp);
    move(A.db, acc, 'verified', { by: 'skill:dowser-verify' });
    move(A.db, acc, 'accepted', { by: 'human:ann' });

    // (1) reflect sync files both as decided; the open list is unchanged; the offline accept stays local
    const args = exportOffers(A.db, PK, { shareDecisions: true, quotes: 'omit' });
    const sent = JSON.parse(String(args.decided_json));
    assert.deepEqual(sent.map((/** @type {any} */ r) => [r.fp, r.status]).sort(), [[rej, 'rejected'], [snz, 'snoozed']].sort(), 'never an accept');
    assert.ok(sent.every((/** @type {any} */ r) => r.evidence.every((/** @type {any} */ e) => !('quote' in e))), 'quotes withheld under quotes=omit');
    const reply = callTool(b, 'dowser_reflect_sync', /** @type {any} */ (args));
    assert.deepEqual(reply.decided.map((/** @type {any} */ d) => d.result), ['filed', 'filed']);
    assert.deepEqual(inbox(b).filter(([, s]) => s === 'open'), [[open, 'open']], 'the open list is unchanged');
    assert.deepEqual(inbox(b).filter(([fp]) => fp === rej || fp === snz), [[rej, 'rejected'], [snz, 'snoozed']].sort());
    const ing = ingestReflect(A.db, reply);
    assert.deepEqual(ing.out.decided, { filed: 2 });
    // (4) a second sync adds nothing
    assert.equal('decided_json' in exportOffers(A.db, PK, { shareDecisions: true }), false, 'filed once');

    // (2) fresh B hydrates: the same line is suppressed; new evidence type and twice the keys resurfaces it
    assert.equal(hydrate(B.db, callTool(b, 'dowser_memory_pull', { project_key: PK, after: '0' })).code, 0);
    const runB = String(runStart(B.db, { mode: 'full' }).id);
    assert.equal(propose(B.db, runB, card('billing-export'), { kinds: KINDS }).result, 'suppressed');
    const grown = card('billing-export', { evidence: [
      { type: 'code', ref: 'src/auth.js:2', quote: 'return check(user.password);' }, { type: 'ticket', ref: 'SHOP-1' }] });
    assert.equal(propose(B.db, runB, grown, { kinds: KINDS }).result, 'evidence-grew');

    // (3) returning C: its store holds other work; the inbox's verdicts on A's cards are unknown to it
    const runC = String(runStart(C.db, { mode: 'full' }).id);
    propose(C.db, runC, card('something-else'), { kinds: KINDS });
    const page = callTool(b, 'dowser_verdicts_pull', { project_key: PK, cursor: '0' });
    const first = ingestVerdicts(C.db, page);
    assert.equal(first.out.summary.unknown, 2);
    assert.equal(first.out.pull_fps, [rej, snz].sort().join(','));
    const pulled = callTool(b, 'dowser_memory_pull', { project_key: PK, after: '0', fps: String(first.out.pull_fps) });
    assert.equal(pulled.items.length, 2);
    assert.equal('rules' in pulled, false);
    assert.equal(hydrate(C.db, pulled).out.added, 2);
    const second = ingestVerdicts(C.db, { verdicts: [], cursor: String(page.cursor) });
    assert.deepEqual(second.out.retried?.map((/** @type {any} */ r) => r.outcome), ['in-sync', 'in-sync']);
    assert.equal(second.out.pending, undefined, 'nothing pending');
  } finally { A.done(); B.done(); C.done(); }
});

test('an fp the inbox holds open stays open: the answer is conflict, and it is not sent again', () => {
  const b = emptyBackend();
  const D = machine('d');
  const A = machine('a2');
  try {
    const runD = String(runStart(D.db, { mode: 'full' }).id);
    const fp = String(propose(D.db, runD, card('shared-work'), { kinds: KINDS }).fp);
    move(D.db, fp, 'verified', { by: 'skill:dowser-verify' });
    ingestPush(D.db, callTool(b, 'dowser_proposals_push', /** @type {any} */ (outbox(D.db, { projectKey: PK, runId: runD }))));
    // A found the same work, never pushed it, and rejected it on its sheet
    const runA = String(runStart(A.db, { mode: 'full' }).id);
    assert.equal(String(propose(A.db, runA, card('shared-work'), { kinds: KINDS }).fp), fp);
    move(A.db, fp, 'verified', { by: 'skill:dowser-verify' });
    move(A.db, fp, 'rejected', { by: 'human:ann', reason: 'not-worth-it' });
    const reply = callTool(b, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(A.db, PK, { shareDecisions: true })));
    assert.deepEqual(reply.decided.map((/** @type {any} */ d) => [d.result, d.current]), [['conflict', 'open']]);
    assert.equal(b.projects[PK].items[fp].status, 'open', 'the inbox is never overwritten');
    assert.deepEqual(ingestReflect(A.db, reply).out.decided_conflicts.map((/** @type {any} */ c) => c.result), ['conflict']);
    assert.equal('decided_json' in exportOffers(A.db, PK, { shareDecisions: true }), false);
  } finally { D.done(); A.done(); }
});
