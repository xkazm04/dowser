// @ts-check
// The truth bench (tools/audit-eval): its arithmetic, its frozen data and the rules that keep held-out issues held out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BAR, HELDOUT_BUILT, casesOf, pct, rate, score } from '../../../tools/audit-eval/score.mjs';
import { choose } from '../../../tools/audit-eval/mine.mjs';
import { parseArgs, runCase } from '../../../tools/audit-eval/run.mjs';

const read = (/** @type {string} */ f) => JSON.parse(readFileSync(new URL(`../../../tools/audit-eval/${f}`, import.meta.url), 'utf8'));
/** @type {import('../../../tools/audit-eval/score.mjs').Issue[]} */
const ISSUES = read('cases.json').issues;

test('the interval stays honest at none of n, and nothing measured is not zero', () => {
  const none = rate(0, 42);
  assert.equal(none.rate, 0);
  assert.ok(/** @type {number} */ (none.high) > 0.08 && /** @type {number} */ (none.high) < 0.09);
  const half = rate(5, 10);
  assert.ok(Math.abs(/** @type {number} */ (half.low) - 0.2366) < 0.001 && Math.abs(/** @type {number} */ (half.high) - 0.7634) < 0.001);
  assert.deepEqual(rate(0, 0), { k: 0, n: 0 });
  assert.match(pct(rate(0, 0)), /not measured/);
});

/** @param {string} id @param {'real' | 'built'} truth @param {any} verdict */
const res = (id, truth, verdict) => ({ id: `${id}@${truth === 'real' ? 'before' : 'fixed'}`, truth, repo: 'o/n', sha: 'x', names_issue: false, verdict, confidence: 'high', headline: '', quotes: [], struck: [], ms: 1, at: '' });

test('false built counts only open work called built, and the bar needs every case and enough of them', () => {
  const s = score([res('a', 'real', 'built'), res('b', 'real', 'real'), res('a', 'built', 'built'), res('b', 'built', 'unclear')], 4);
  assert.deepEqual([s.false_built.k, s.false_built.n, s.missed_built.k, s.accuracy.k, s.both_right.k, s.both_right.n], [1, 2, 1, 2, 0, 2]);
  assert.equal(s.bar_met, false);
  const many = Array.from({ length: BAR.minN }, (_, i) => res(`i${i}`, 'real', 'real'));
  assert.equal(score(many, many.length).bar_met, true);
  assert.equal(score(many, many.length + 1).bar_met, false, 'a pass with a case missing decides nothing');
  assert.equal(score(many.slice(1), many.length - 1).bar_met, false, 'too few');
  assert.equal(score([...many.slice(3), ...['x', 'y', 'z'].map((k) => res(k, 'real', 'built'))], many.length).bar_met, false, '3 of 40 is over 5%');
});

test('the data: two commits an issue, a reason, many repositories, and the split that picks.json gives', () => {
  assert.ok(ISSUES.length >= 30);
  assert.ok(new Set(ISSUES.map((i) => i.repo)).size >= 8);
  assert.ok(ISSUES.every((i) => i.repo.split('/')[0] !== 'xkazm04'));
  for (const i of ISSUES) {
    assert.match(i.before, /^[0-9a-f]{40}$/); assert.match(i.fixed, /^[0-9a-f]{40}$/);
    assert.notEqual(i.before, i.fixed);
    assert.ok(i.why.length > 20 && i.title && i.body && i.url.includes(i.repo), i.id);
  }
  assert.equal(new Set(ISSUES.map((i) => i.id)).size, ISSUES.length);
  const want = choose(/** @type {{repo: string, issue: number}[]} */ (read('picks.json').picks)).map((p) => `${p.repo}#${p.issue} ${p.split}`);
  assert.deepEqual(ISSUES.map((i) => `${i.id} ${i.split}`), want);
});

test('held-out has enough open tickets for the bar, and no issue is on both sides', () => {
  const held = casesOf(ISSUES, 'heldout');
  assert.ok(held.filter((c) => c.truth === 'real').length >= BAR.minN);
  assert.equal(held.filter((c) => c.truth === 'built').length, HELDOUT_BUILT);
  const tune = casesOf(ISSUES, 'tune');
  assert.equal(tune.length, 20);
  assert.ok(!tune.some((t) => held.some((h) => h.issue.id === t.issue.id)));
});

test('the published result is the logged held-out pass, as it ran', () => {
  const lines = readFileSync(new URL('../../../tools/audit-eval/runs.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const p = read('held-out.json');
  const run = lines.find((l) => l.event === 'finished' && l.split === 'heldout' && l.engine === p.engine);
  const s = run.score;
  assert.deepEqual([p.cases, p.right, p.false_built.k, p.false_built.n, p.missed_built.k, p.missed_built.n, p.unclear, p.struck, p.quotes, p.cost_usd, p.close_bar, p.bar_met],
    [s.answered, s.accuracy.k, s.false_built.k, s.false_built.n, s.missed_built.k, s.missed_built.n, s.unclear.k, s.struck.k, s.struck.n, s.cost_usd, BAR.falseBuilt, s.bar_met]);
});

test('held-out is refused without --final, and is never run in part', () => {
  assert.throws(() => parseArgs(['--split', 'heldout']), /final measurement/);
  assert.throws(() => parseArgs(['--split', 'heldout', '--final', '--limit', '3']), /whole/);
  assert.throws(() => parseArgs(['--split', 'tune', '--final']), /belong/);
  assert.throws(() => parseArgs([]), /required/);
  assert.equal(parseArgs(['--split', 'tune', '--jobs', '99']).jobs, 6);
});

const FILE = 'export function toCsv(rows) {\n  return rows.map((r) => r.join(",")).join("\\n");\n}\n';
/** @type {import('../../../tools/audit-eval/score.mjs').Case} */
const CASE = { id: 'o/n#7@fixed', truth: 'built', sha: 'a'.repeat(40), issue: { ...ISSUES[0], id: 'o/n#7', repo: 'o/n', issue: 7, title: 'Export rows as CSV', body: 'toCsv please' } };
/** @type {NonNullable<import('../../../forge/src/core/ports.mjs').Deps['repo']>} */
const REPO = { async open({ ref }) { return { repo: 'o/n', headSha: String(ref), files: new Map([['src/csv.js', FILE]]), sizes: new Map([['src/csv.js', FILE.length]]), totalFiles: 1 }; } };
/** @param {object} args */
const scripted = (args) => ({ async turn() { return { content: '', toolCalls: [{ id: 'x', name: 'submit_verdict', args }], usage: { input: 1000, output: 100 } }; } });
const ANSWER = { asks: [{ ask: 'CSV', works_now: true }], verdict: 'built', confidence: 'high', headline: 'It writes CSV.' };

test('a case goes through the real engine at the case\'s commit, and keeps held and struck quotes apart', async () => {
  const held = { path: 'src/csv.js', line: 2, text: 'return rows.map((r) => r.join(",")).join("\\n");' };
  const r = await runCase(CASE, { repo: REPO, model: scripted({ ...ANSWER, quotes: [held, { path: 'src/csv.js', line: 1, text: 'export function toExcel(rows) {' }] }) });
  assert.equal(r.verdict, 'built');
  assert.equal(r.sha, CASE.sha);
  assert.deepEqual(r.quotes.map((q) => q.line), [2]);
  assert.deepEqual(r.struck.map((q) => q.text), ['export function toExcel(rows) {']);
});

test('a run that gave no verdict is a fault, never an answer', async () => {
  await assert.rejects(runCase(CASE, { repo: REPO, model: { async turn() { throw new Error('down'); } } }), /no verdict/);
});
