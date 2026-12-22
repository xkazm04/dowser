// @ts-check
// The agent's read-only tools (core/audit/search.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstLook, keyTerms, listFiles, pathTest, readFile, repoIndex, safePattern, searchCode } from '../src/core/audit/search.mjs';
import { snapshot } from './helpers.mjs';

const ix = repoIndex(snapshot({
  'src/export/csv.js': 'export function toCsv(rows) {\n  return rows.map(join).join("\\n");\n}\n',
  'src/webhooks/deliver.js': `${'// filler\n'.repeat(300)}const delay = base * 2 ** attempt;\nqueue.push(job, { delay });\n`,
  'test/csv.test.js': 'test("toCsv", () => toCsv([]));\ntoCsv(1);\ntoCsv(2);\n',
  'CHANGELOG.md': '- toCsv toCsv delay retry webhook\n',
  'docs/guide.md': 'Call toCsv to export.\n',
}));

test('search: as written, then as a pattern, then by its words; code before tests and prose', () => {
  const r = searchCode(ix, { query: 'TOCSV' });
  assert.equal(r.paths[0], 'src/export/csv.js');
  assert.match(r.text, /^src\/export\/csv\.js\n1\| export function toCsv/);
  assert.equal(r.paths.at(-1), 'CHANGELOG.md');
  assert.equal(searchCode(ix, { query: 'rows.map(join)' }).hits, 1, 'brackets are text first');
  assert.deepEqual(searchCode(ix, { query: 'delay\\s*=.*attempt|nothing' }).paths, ['src/webhooks/deliver.js']);
  assert.match(searchCode(ix, { query: 'delay queue' }).text, /all of its words/);
  assert.deepEqual(searchCode(ix, { query: 'toCsv', path: 'test/' }).paths, ['test/csv.test.js']);
  assert.equal(searchCode(ix, { query: 'zebra' }).hits, 0);
  assert.equal(searchCode(ix, {}).hits, 0);
});

test('no pattern takes more than a few milliseconds on a long line; the ones that could do not run', () => {
  const g = '(a|[ab]|[ac]|[ad])';
  for (const p of ['(a+)+$', '(a|aa)*b', '(?=x)y', '(a)\\1', 'a+b+c+d+', 'x{1,9999}', '(', 'a*a*a*b', 'a*a*a*a?a?b', 'a*a*a*a?a?a?a?b', `${g}a*a*a*b`, `${g}${g}a*a*a*b`, `${g}${g}${g}a*a*a*b`,
    'a*a?b', 'a?a*b', `${g}a*b`, `a*${g}b`, `${g}?a+b`, '[ab]+[ab]+c', 'a{1,50}a{1,50}b', 'a{2,}a{2,}b', '\\\\*\\\\*\\\\*b', `${g}xa*b${g}${g}`]) assert.equal(safePattern(p), undefined, p);
  const lines = ['a'.repeat(10_000), 'ab'.repeat(5000), 'a '.repeat(5000), '\\'.repeat(10_000)];
  const run = ['a*b', '[ab]+c', 'a{1,60}b', 'a?a?a?a?a?a?b', `${g}${g}${g}b`, `${g}${g}b`, '.*a.*a.*a.*b', 'a\\s*\\s*\\s*\\s*\\s*b', 'a a?a?b*c', Array(16).fill('a*b').join('|'), Array(40).fill('a?a?b').join('|')];
  let ran = 0;
  for (const p of run) {
    const test1 = safePattern(p);
    if (!test1) continue;
    ran++;
    for (const l of lines) {
      test1(l); // compiled once
      let best = Infinity;
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); test1(l); best = Math.min(best, performance.now() - t0); }
      assert.ok(best < 10, `${p}: ${best.toFixed(1)} ms`);
    }
  }
  assert.ok(ran >= 8, String(ran));
});

test('the patterns a person would write still run', () => {
  assert.equal(safePattern('export (async )?function\\s+\\w+')?.('  export async   function  run() {'), true);
  assert.equal(safePattern('\\w+\\s*\\(')?.('call (x)'), true);
  assert.equal(safePattern('a.*b.*c')?.('c b a'), false);
  assert.equal(safePattern('body?.cancel|\\.cancel\\(')?.('await res.body.cancel()'), true);
  assert.match(searchCode(ix, { query: 'delay+.base*.2*' }).text, /all of its words/, 'a refused one is searched by its words');
});

test('read: numbered, capped, and honest about what is not there', () => {
  const r = readFile(ix, { path: 'src/webhooks/deliver.js', from: 100, to: 9999 });
  assert.deepEqual([r.from, r.to], [100, 299]);
  assert.match(r.text, /lines 100 to 299 of 303/);
  assert.equal(readFile(ix, { path: './deliver.js', from: 301, to: 301 }).path, 'src/webhooks/deliver.js');
  const none = readFile(ix, { path: 'src/csv.js' });
  assert.equal(none.path, undefined);
  assert.match(none.text, /no file src\/csv\.js.*src\/export\/csv\.js/s);
  assert.equal(readFile(ix, {}).path, undefined);
});

test('list: glob, folder, part of a name', () => {
  assert.equal(listFiles(ix, { pattern: 'src/**/*.js' }), 'src/export/csv.js\nsrc/webhooks/deliver.js');
  assert.equal(listFiles(ix, { pattern: '*.test.js' }), 'test/csv.test.js');
  assert.equal(listFiles(ix, { pattern: 'webhook' }), 'src/webhooks/deliver.js');
  const t0 = performance.now();
  assert.equal(pathTest(`${'*a'.repeat(90)}`)(`${'a'.repeat(300)}b`), false);
  assert.ok(performance.now() - t0 < 500);
});

test('the first look finds the file of a ticket without the model', () => {
  const l = firstLook(ix, { title: 'Retry failed webhooks with a growing delay', body: 'Please.' });
  assert.equal(l.paths[0], 'src/webhooks/deliver.js');
  assert.match(l.text, /301\| const delay = base \* 2 \*\* attempt;/);
  assert.equal(keyTerms({ title: 'x', body: 'see `parseThing` in the code' })[0].term, 'parsething');
  assert.equal(firstLook(ix, { title: 'Zebra' }).hits, 0);
});
