// @ts-check
// Proof-carrying cards (tiger scan-engine L1): literal done checks (exists, count, agree) red at the scan, a
// model-free done-replay over shipped fixes that reports contract_hit per kind, the calibrated switch-over of
// delivery, and the claim-expired flag on pushed, undecided cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { assertedChecks, move, openStore, propose, runStart } from '../lib/store.mjs';
import { contractOf, evalCheck, validateChecks, valueAfter } from '../lib/checks.mjs';
import { calibrationOf, claimExpiredOf, doneReplay } from '../lib/proof.mjs';
import { verifyRun } from '../lib/verify.mjs';
import { checkDeliveries } from '../lib/delivery.mjs';
import { KINDS, candidate, gitRepo, removeDir, tempDir, writeFiles } from './_fixture.mjs';

const git = (/** @type {string} */ root, /** @type {string[]} */ ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const commit = (/** @type {string} */ root, /** @type {Record<string, string>} */ files, /** @type {string} */ msg) => {
  writeFiles(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', msg);
  return git(root, 'rev-parse', 'HEAD');
};

const DOC3 = 'The store runs with `PRAGMA user_version = 3`. A file with another version is refused.\n';
const DOC4 = 'The store runs with `PRAGMA user_version = 4`. A file with another version is refused.\n';
const CODE4 = 'export const USER_VERSION = 4;\n';
/** DW-15's contract: the doc's version equals the code's. */
const AGREE = { kind: 'agree', doc: { path: 'docs/data-model.md', anchor: 'PRAGMA user_version = ' }, code: { path: 'src/store.mjs', anchor: 'USER_VERSION = ' } };
const TWO_SITES = { 'src/a.js': "histCache.set(key, 'error');\n", 'src/b.js': "histCache.set(key, 'error');\n" };
const COUNT = { kind: 'count', text: "histCache.set(key, 'error')", pathspecs: ['src'], before: 2, after: { op: '==', n: 0 } };

test('validateChecks: at most 3, closed shapes, and a count whose after already holds is refused', () => {
  assert.equal(validateChecks([AGREE, COUNT, { kind: 'exists', path: 'SECURITY.md' }]).ok, true);
  const why = (/** @type {unknown} */ l) => { const v = validateChecks(l); return v.ok ? '' : v.why; };
  assert.match(why([AGREE, AGREE, AGREE, AGREE]), /at most 3/);
  assert.match(why([{ kind: 'shell', cmd: 'rm' }]), /kind:must be one of exists\|count\|agree/);
  assert.match(why([{ ...COUNT, before: 0 }]), /already holds/);
  assert.match(why([{ kind: 'exists', path: '../etc/passwd' }]), /repo-relative/);
  assert.match(why([{ ...COUNT, flags: ['-P'] }]), /unknown key flags/);
  assert.deepEqual(valueAfter('a = 3`. b', 'a = '), { value: '3' });
  assert.deepEqual(valueAfter('a = 3; a = 4', 'a = '), { why: 'anchor-not-unique' });
});

test('DW-15 shape: agree reads 3 vs 4 (red) before the fix and 4 vs 4 (green) after; a one-of-two-site fix reads partly-met', () => {
  const repo = tempDir('checks-eval');
  try {
    gitRepo(repo, { 'docs/data-model.md': DOC3, 'src/store.mjs': CODE4, ...TWO_SITES });
    const before = git(repo, 'rev-parse', 'HEAD');
    const fixed = commit(repo, { 'docs/data-model.md': DOC4, 'src/a.js': 'histCache.delete(key);\n' }, 'docs: store version 4 (DW-15)');
    const b = evalCheck(repo, before, /** @type {any} */ (AGREE));
    assert.deepEqual([b.state, b.doc, b.code], ['red', '3', '4']);
    const a = evalCheck(repo, fixed, /** @type {any} */ (AGREE));
    assert.deepEqual([a.state, a.doc, a.code], ['green', '4', '4']);
    const half = evalCheck(repo, fixed, /** @type {any} */ (COUNT));
    assert.deepEqual([half.state, half.count], ['partial', 1]);
    assert.equal(contractOf([half]), 'partly-met');
    const both = commit(repo, { 'src/b.js': 'histCache.delete(key);\n' }, 'drop the second error entry');
    assert.equal(contractOf([evalCheck(repo, both, /** @type {any} */ (COUNT)), evalCheck(repo, both, /** @type {any} */ (AGREE))]), 'met');
    assert.equal(evalCheck(repo, both, { kind: 'exists', path: 'SECURITY.md' }).state, 'red', 'an absence claim is red while the file is missing');
  } finally { removeDir(repo); }
});

test('verify: a hand-edited wrong Before drops with probe-mismatch, a check already green with check-not-red, a red one verifies', () => {
  const repo = tempDir('checks-verify-repo');
  const home = tempDir('checks-verify-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'docs/data-model.md': DOC3, 'src/store.mjs': CODE4, ...TWO_SITES });
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const ev = [{ type: 'code', ref: 'src/a.js:1', quote: "histCache.set(key, 'error');" }];
    const card = (/** @type {string} */ topic, /** @type {unknown[]} */ checks) => String(propose(db, run, { ...candidate({ topic, anchors: ['src/a.js'], evidence: ev }), checks }, { kinds: KINDS }).fp);
    const wrong = card('wrong before', [{ ...COUNT, before: 3 }]);
    const green = card('already agrees', [{ ...AGREE, doc: { path: 'src/store.mjs', anchor: 'USER_VERSION = ' } }]);
    const good = card('two error entries', [COUNT, AGREE]);
    const bad = propose(db, run, { ...candidate({ topic: 'too many' }), checks: [COUNT, COUNT, COUNT, COUNT] }, { kinds: KINDS });
    assert.match(String(bad.result), /^invalid:checks:at most 3/);
    const out = verifyRun(db, repo, run);
    const by = Object.fromEntries(out.results.map((r) => [r.fp, r]));
    assert.deepEqual([by[wrong].result, by[wrong].note], ['dropped', 'probe-mismatch:check0']);
    assert.deepEqual([by[green].result, by[green].note], ['dropped', 'check-not-red:check0']);
    assert.equal(by[good].result, 'verified');
    assert.deepEqual(by[good].done_checks?.map((c) => c.state), ['red', 'red']);
  } finally { db.close(); removeDir(home); removeDir(repo); }
});

test('a re-propose with corrected checks asserts the new set; the old rows stay (append-only); a repeat adds none', () => {
  const repo = tempDir('checks-repropose-repo');
  const home = tempDir('checks-repropose-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, TWO_SITES);
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const line = (/** @type {unknown[]} */ checks) => propose(db, run, { ...candidate({ topic: 'two error entries' }), checks }, { kinds: KINDS });
    const fp = String(line([{ ...COUNT, before: 3 }]).fp);
    line([COUNT]);
    line([COUNT]);
    assert.deepEqual(assertedChecks(db, fp), [COUNT]);
    assert.equal(/** @type {any} */ (db.prepare('SELECT COUNT(*) AS n FROM checks WHERE fp = ?').get(fp)).n, 2);
    assert.throws(() => db.prepare('DELETE FROM checks').run(), /append-only/);
  } finally { db.close(); removeDir(home); removeDir(repo); }
});

test('done-replay: red at the parent of the first naming commit, green at the last; contract_hit per kind; --record switches delivery', () => {
  const repo = tempDir('checks-replay-repo');
  const home = tempDir('checks-replay-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'docs/data-model.md': DOC3, 'src/store.mjs': CODE4, ...TWO_SITES });
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const fp = String(propose(db, run, candidate({ topic: 'doc names version 3', anchors: ['docs/data-model.md'],
      evidence: [{ type: 'doc', ref: 'docs/data-model.md:1', quote: 'PRAGMA user_version = 3' }] }), { kinds: KINDS }).fp);
    move(db, fp, 'verified', { by: 'skill:dowser-verify' });
    move(db, fp, 'pushed', { by: 'skill:dowser-sync' });
    db.prepare("UPDATE proposals SET external_ref = 'DW-15' WHERE fp = ?").run(fp);
    move(db, fp, 'accepted', { by: 'forge:jane' });
    commit(repo, { 'docs/data-model.md': DOC4 }, 'docs and guided triage: store version 4 (DW-15)');
    const head = git(repo, 'rev-parse', 'HEAD');
    // a card scanned before checks existed: its contract comes from a label, nothing is written
    const r = doneReplay(db, repo, { head, labels: { [fp]: [AGREE] } });
    assert.equal(r.replayed, 1);
    assert.deepEqual(r.contract_hit, { agree: { n: 1, hits: 1, rate: 1 } });
    assert.deepEqual([r.cards[0].before, r.cards[0].after], [['agree red 3 vs 4'], ['agree green 4 vs 4']]);
    assert.equal(r.calibrated.agree, false, 'n = 1 is below the bar');
    assert.deepEqual(assertedChecks(db, fp), [], 'a label is not stored');

    // stored checks, and a recorded calibration at the bar: delivery reads the contract instead of the quotes
    const run2 = String(runStart(db, { mode: 'incremental', headSha: head }).id);
    propose(db, run2, { ...candidate({ topic: 'doc names version 3', anchors: ['docs/data-model.md'],
      evidence: [{ type: 'doc', ref: 'docs/data-model.md:1', quote: 'PRAGMA user_version = 3' }] }), checks: [AGREE] }, { kinds: KINDS });
    const shadow = checkDeliveries(db, repo, run2);
    assert.deepEqual(shadow.contracts?.map((c) => [c.contract, c.switched]), [['met', false]], 'printed beside, not used');
    db.prepare("INSERT INTO sync_state (key, value) VALUES ('check_calibration', ?)").run(JSON.stringify({ kinds: { agree: { n: 12, hits: 11 } } }));
    assert.equal(calibrationOf(db).kinds.agree?.calibrated, true);
    const run3 = String(runStart(db, { mode: 'incremental', headSha: head }).id);
    const live = checkDeliveries(db, repo, run3);
    assert.deepEqual(live.contracts?.map((c) => [c.contract, c.switched]), [['met', true]]);
    const rec = doneReplay(db, repo, { head, record: true });
    assert.equal(rec.recorded, true);
    assert.deepEqual(calibrationOf(db).kinds.agree, { n: 1, hits: 1, rate: 1, calibrated: false }, 'record replaces the tally');
  } finally { db.close(); removeDir(home); removeDir(repo); }
});

test('claim expired: a pushed, undecided card whose checks all went green is flagged at that commit, and cleared when they regress', () => {
  const repo = tempDir('checks-expiry-repo');
  const home = tempDir('checks-expiry-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, TWO_SITES);
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const fp = String(propose(db, run, { ...candidate({ topic: 'two error entries', anchors: ['src/a.js'],
      evidence: [{ type: 'code', ref: 'src/a.js:1', quote: "histCache.set(key, 'error');" }] }), checks: [COUNT] }, { kinds: KINDS }).fp);
    move(db, fp, 'verified', { by: 'skill:dowser-verify' });
    move(db, fp, 'pushed', { by: 'skill:dowser-sync' });
    const sha = commit(repo, { 'src/a.js': 'histCache.delete(key);\n', 'src/b.js': 'histCache.delete(key);\n' }, 'unrelated cleanup');
    const run2 = String(runStart(db, { mode: 'incremental', headSha: sha }).id);
    assert.deepEqual(checkDeliveries(db, repo, run2).claim_expired, [{ fp, title: 'Password compared in plaintext', sha }]);
    assert.equal(claimExpiredOf(db, fp)?.sha, sha);
    const back = commit(repo, TWO_SITES, 'revert the cleanup');
    const run3 = String(runStart(db, { mode: 'incremental', headSha: back }).id);
    assert.equal(checkDeliveries(db, repo, run3).claim_restored?.[0]?.fp, fp);
    assert.equal(claimExpiredOf(db, fp), undefined);
  } finally { db.close(); removeDir(home); removeDir(repo); }
});
