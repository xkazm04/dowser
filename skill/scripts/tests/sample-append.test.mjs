// @ts-check
// C2 (tiger triage-inbox 2026-11-25): sample-capture --base appends a later scan as dowser-sample/2 `runs`, with the
// skill's quote re-check (findQuote) of every earlier card at the new run's head. Measured here on this repository:
// the bundled sample's six cards at 9b60614 (the scope's premise: 4 partly / 2 present / 0 resolved).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { REPO_EVIDENCE, appendRun, namedRefs, parseArgs, repoOnly } from '../../../tools/sample-capture.mjs';
import { checkSample } from '../../../forge/src/core/sample.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const HEAD = '9b6061488a1d4cc69bbf1e263df75a3de945bd3e';
const bundled = () => JSON.parse(readFileSync(new URL('../../../forge/src/sample/self-scan.json', import.meta.url), 'utf8'));
const hasCommit = spawnSync('git', ['cat-file', '-e', `${HEAD}^{commit}`], { cwd: ROOT }).status === 0;

test('appendRun: the re-check of every earlier card at the later head, gone keys, overlap, and a bundle Forge loads', { skip: !hasCommit && 'commit 9b60614 is not in this clone' }, async () => {
  const base = bundled();
  const { runs: _, ...one } = base;
  const later = { ...structuredClone(one), source: { ...one.source, run_id: 'r-later-test', head_sha: HEAD, scanned_at: '2026-11-25T12:00:00.000Z' },
    proposals: [structuredClone(one.proposals[0])] };
  const { doc, overlap, states } = await appendRun(one, later, ROOT);
  assert.deepEqual(states, { present: 2, partly: 4, resolved: 0 }, 'the scope premise, re-measured');
  assert.deepEqual(overlap, [one.proposals[0].fp]);
  assert.equal(doc.schema, 'dowser-sample/2');
  const d = JSON.parse(doc.runs[0].deliveries_json);
  assert.equal(d.length, 6);
  assert.ok(d.every((/** @type {any} */ e) => e.head_sha === HEAD && e.total >= 1));
  assert.ok(d.filter((/** @type {any} */ e) => e.state === 'partly').every((/** @type {any} */ e) => e.gone.length === e.total - e.found && e.gone.every((/** @type {string} */ k) => k.includes('\n'))));
  assert.equal(checkSample(doc).runs?.length, 1, 'Forge checks it whole');
  await assert.rejects(appendRun(doc, later, ROOT), /already in --base/);
  const noQuote = { ...one, proposals: [{ ...one.proposals[0], evidence: one.proposals[0].evidence.filter((/** @type {any} */ e) => e.type !== 'code' && e.type !== 'doc') }] };
  await assert.rejects(appendRun(noQuote, { ...later, source: { ...later.source, run_id: 'r-x' } }, ROOT), /no quoted code or doc line/);
});

test('the bundled sample is public: every card, in every run, cites only repository evidence and links nowhere else', () => {
  const doc = bundled();
  for (const run of [doc, ...(doc.runs ?? [])]) {
    for (const p of run.proposals) {
      assert.ok(p.evidence.length > 0, `${p.fp} keeps evidence`);
      for (const e of p.evidence) {
        assert.ok(REPO_EVIDENCE.includes(e.type), `${p.fp}: ${e.type} ${e.ref} is not repository evidence`);
        if (e.url !== undefined) assert.match(e.url, /^https:\/\/github\.com\/xkazm04\/dowser\//, `${p.fp}: ${e.url}`);
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(doc), /atlassian\.net/, 'no link into a dogfood world');
  assert.doesNotMatch(JSON.stringify(doc), /\b(DOW-\d+|PAGE-\d+)\b/, 'no card argues from a dogfood ticket or page');
  assert.equal(doc.runs[0].proposals.length, 1, 'the later run keeps the one card whose case stands on repository evidence');
  assert.deepEqual(Object.keys(JSON.parse(doc.runs[0].lens_kinds_json)), ['security-cra'], 'kinds only for the lenses its cards use');
});

test('repoOnly: a card whose own text still names a removed ticket or page is dropped; a ref merely inside a longer token is not a name', () => {
  const code = { type: 'code', ref: 'a.mjs:1', quote: 'x' };
  const card = (/** @type {string} */ fp, /** @type {string} */ lens, /** @type {string} */ body, /** @type {any[]} */ evidence) => ({ fp, lens, title: 't', body, evidence });
  const doc = {
    schema: 'dowser-sample/2', lens_kinds_json: JSON.stringify({ opportunity: ['k'] }), proposals: [card('a', 'opportunity', 'plain', [code])],
    runs: [{
      lens_kinds_json: JSON.stringify({ opportunity: ['k'], 'doc-drift': ['d'], 'security-cra': ['s'] }),
      proposals: [
        card('demand', 'opportunity', 'DOW-60 and DOW-67 ask for it.', [code, { type: 'ticket', ref: 'DOW-60' }, { type: 'ticket', ref: 'DOW-67' }]),
        card('page', 'doc-drift', 'PAGE-11 says "at most 4".', [code, { type: 'page', ref: 'PAGE-11', quote: 'at most 4' }]),
        card('stands', 'security-cra', 'SECURITY.md promises it; see PAGE-130 and XPAGE-13.', [code, { type: 'page', ref: 'PAGE-13', quote: 'q' }]),
      ],
      deliveries_json: JSON.stringify([{ fp: 'a', state: 'present' }]),
    }],
  };
  const r = repoOnly(doc);
  assert.deepEqual(r.dropped, ['demand', 'page']);
  assert.deepEqual(r.named, { demand: ['DOW-60', 'DOW-67'], page: ['PAGE-11'] });
  assert.deepEqual(r.doc.runs[0].proposals.map((/** @type {any} */ p) => [p.fp, p.evidence.length]), [['stands', 1]]);
  assert.equal(r.doc.runs[0].lens_kinds_json, JSON.stringify({ 'security-cra': ['s'] }), 'the run keeps kinds for its remaining lenses');
  assert.equal(r.doc.lens_kinds_json, doc.lens_kinds_json, 'a run that lost no card keeps its kinds as they were');
  assert.deepEqual(JSON.parse(r.doc.runs[0].deliveries_json).map((/** @type {any} */ d) => d.fp), ['a']);
  assert.deepEqual(namedRefs({ fp: 'x', impact_why: 'weak: (DOW-79) asks', evidence: [{ ref: 'DOW-79' }] }, ['DOW-79']), ['DOW-79'], 'any field but evidence counts');
  assert.deepEqual(namedRefs({ fp: 'x', evidence: [{ ref: 'DOW-79', quote: 'DOW-79' }] }, ['DOW-79']), [], 'the evidence list itself is not the card words');
});

test('repoOnly: strips ticket and page rows in the base and later runs, drops a card left with none and its delivery entry', () => {
  const card = (/** @type {string} */ fp, /** @type {any[]} */ evidence) => ({ fp, lens: 'opportunity', evidence });
  const code = { type: 'code', ref: 'a.mjs:1', quote: 'x', url: 'https://github.com/o/r/blob/abc/a.mjs#L1' };
  const ticket = { type: 'ticket', ref: 'DOW-1', url: 'https://example.atlassian.net/browse/DOW-1' };
  const page = { type: 'page', ref: 'PAGE-1', quote: 'p', url: 'https://example.atlassian.net/wiki/pages/1' };
  const doc = {
    schema: 'dowser-sample/2', proposals: [card('a', [code, ticket]), card('b', [page])],
    runs: [{ proposals: [card('c', [ticket, code, { type: 'git', ref: 'abc1234' }])],
      deliveries_json: JSON.stringify([{ fp: 'a', state: 'present' }, { fp: 'b', state: 'present' }]) }],
  };
  const before = JSON.stringify(doc);
  const r = repoOnly(doc);
  assert.equal(JSON.stringify(doc), before, 'pure: the input is unchanged');
  assert.deepEqual(r.dropped, ['b']);
  assert.deepEqual(r.removed.map((x) => `${x.fp}:${x.ref}`), ['a:DOW-1', 'b:PAGE-1', 'c:DOW-1']);
  assert.deepEqual(r.doc.proposals.map((/** @type {any} */ p) => [p.fp, p.evidence.map((/** @type {any} */ e) => e.type)]), [['a', ['code']]]);
  assert.deepEqual(r.doc.runs[0].proposals[0].evidence.map((/** @type {any} */ e) => e.type), ['code', 'git']);
  assert.deepEqual(JSON.parse(r.doc.runs[0].deliveries_json).map((/** @type {any} */ d) => d.fp), ['a']);
  const args = ['--home', 'h', '--repo', 'r', '--repo-url', 'https://github.com/o/r', '--out', 'o.json'];
  assert.equal(parseArgs(args).repoOnly, undefined);
  assert.equal(parseArgs([...args, '--repo-only']).repoOnly, true, 'a flag without a value');
});
