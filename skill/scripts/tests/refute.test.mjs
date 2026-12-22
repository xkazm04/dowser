// @ts-check
// The shadow refuter (tiger scan-engine L2): `excerpt` gives a fresh reader the card's Claim and Falsified-if lines
// and each evidence row with the lines around it, never the title or rationale; `refute` records the reader's verdict
// in an append-only table and moves no band, score or status; `quality` reports the accept rate by verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { move, openStore, propose, runStart } from '../lib/store.mjs';
import { verifyRun } from '../lib/verify.mjs';
import { evaluationOf, excerptOf, recordRefutations, refutationOf, validateRefutation } from '../lib/refute.mjs';
import { qualityReport } from '../lib/quality.mjs';
import { KINDS, candidate, gitRepo, removeDir, tempDir } from './_fixture.mjs';

const git = (/** @type {string} */ root, /** @type {string[]} */ ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const CODE = ['function reserve(id) {', '  const short = find(id);', "  if (short) throw new Error('Out of stock');", '}', '', 'function route(req, res) {',
  '  try {', '    reserve(req.id);', '  } catch {', "    res.status(409).json({ message: 'One item sold out. Review your cart.' });", '  }', '}', ''].join('\n');
const BODY = ['## Summary', 's', '## Description', 'SECRET-DESCRIPTION', '## Flow', 'f', '## Expected impact', 'e', '## Evaluation',
  'Claim: user - a sold-out item ends in a raw error', 'Before: 1', 'After: 0', 'Method: quote - read it', 'Falsified if: the error is caught with a way forward'].join('\n');

test('evaluationOf reads the Claim and Falsified-if lines; validateRefutation wants every row labelled once', () => {
  assert.deepEqual(evaluationOf(BODY), { claim: 'user - a sold-out item ends in a raw error', falsified_if: 'the error is caught with a way forward' });
  assert.deepEqual(evaluationOf('## Summary\ns'), {});
  const fp = 'a'.repeat(16);
  assert.equal(validateRefutation({ fp, verdict: 'refuted', rows: [{ n: 1, label: 'contradicts' }] }, 1).ok, true);
  const why = (/** @type {unknown} */ v, /** @type {number} */ n) => { const r = validateRefutation(v, n); return r.ok ? '' : r.why; };
  assert.match(why({ fp, verdict: 'maybe', rows: [{ n: 1, label: 'supports' }] }, 1), /verdict/);
  assert.match(why({ fp, verdict: 'stands', rows: [{ n: 1, label: 'supports' }] }, 2), /label each of the 2/);
  assert.match(why({ fp, verdict: 'stands', rows: [{ n: 1, label: 'supports' }, { n: 1, label: 'filler' }] }, 2), /twice/);
  assert.match(why({ fp, verdict: 'stands', rows: [{ n: 1, label: 'supports' }], band: 'reserve' }, 1), /unknown key band/);
});

test('excerpt shows 6 lines each side of the found quote and no title, rationale or description; refute records and moves nothing', () => {
  const repo = tempDir('refute-repo');
  const home = tempDir('refute-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'src/stock.js': CODE });
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const fp = String(propose(db, run, candidate({ lens: 'ux-friction', kind: 'dead-end', topic: 'sold out raw error', anchors: ['src/stock.js#reserve'],
      title: 'SECRET-TITLE', rationale: 'SECRET-RATIONALE', body: BODY,
      evidence: [{ type: 'code', ref: 'src/stock.js:3', quote: "if (short) throw new Error('Out of stock');" }, { type: 'code', ref: 'src/stock.js', quote: 'reserve(req.id);' }] }), { kinds: KINDS }).fp);
    verifyRun(db, repo, run);
    const before = /** @type {any} */ (db.prepare('SELECT status, band, score FROM proposals WHERE fp = ?').get(fp));
    const ex = excerptOf(db, repo, fp);
    assert.equal(ex.claim, 'user - a sold-out item ends in a raw error');
    assert.equal(ex.rows.length, 2);
    assert.equal(ex.rows[0].ref, 'src/stock.js:3');
    assert.match(ex.rows[0].lines, /^ 1\| function reserve/);
    assert.match(ex.rows[0].lines, />3\| {3}if \(short\)/);
    assert.match(ex.rows[1].lines, /catch/, 'the lines around the call show the catch');
    assert.doesNotMatch(JSON.stringify(ex), /SECRET-(TITLE|RATIONALE|DESCRIPTION)/, 'the reader is not primed');

    const r = recordRefutations(db, repo, run, [
      { fp, verdict: 'refuted', rows: [{ n: 1, label: 'context' }, { n: 2, label: 'contradicts' }], cite: 'row 2 line 9: catch', model: 'haiku' },
      { fp, verdict: 'stands', rows: [{ n: 1, label: 'supports' }] },
      { fp: 'b'.repeat(16), verdict: 'stands', rows: [{ n: 1, label: 'supports' }] },
    ], 'tool:test');
    assert.equal(r.recorded, 1);
    assert.deepEqual(r.refused?.map((/** @type {any} */ x) => x.why), ['rows: label each of the 2 excerpt rows once', `no proposal ${'b'.repeat(16)}`]);
    assert.equal(refutationOf(db, fp)?.verdict, 'refuted');
    assert.deepEqual(db.prepare('SELECT status, band, score FROM proposals WHERE fp = ?').get(fp), before, 'shadow mode: nothing moved');
    assert.throws(() => db.prepare('DELETE FROM refutations').run(), /append-only/);

    // quality: the accept rate by verdict, once a person decided
    move(db, fp, 'pushed', { by: 'skill:dowser-sync' });
    move(db, fp, 'rejected', { by: 'forge:jane', reason: 'false-positive' });
    const slice = qualityReport(db).slices.find((s) => s.lens === 'ux-friction');
    assert.deepEqual(slice?.refuter, { refuted: { n: 1, accepted: 0, accept_rate: 0 } });
  } finally { db.close(); removeDir(home); removeDir(repo); }
});
