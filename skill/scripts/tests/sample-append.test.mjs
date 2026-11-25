// @ts-check
// C2 (tiger triage-inbox 2026-11-25): sample-capture --base appends a later scan as dowser-sample/2 `runs`, with the
// skill's quote re-check (findQuote) of every earlier card at the new run's head. Measured here on this repository:
// the bundled sample's six cards at 9b60614 (the scope's premise: 4 partly / 2 present / 0 resolved).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { appendRun } from '../../../tools/sample-capture.mjs';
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
