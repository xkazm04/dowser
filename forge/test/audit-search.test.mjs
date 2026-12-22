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

test('a pattern that could run forever does not run, and the rest is quick', () => {
  for (const p of ['(a+)+$', '(a|aa)*b', '(?=x)y', '(a)\\1', 'a+b+c+d+', 'x{1,9999}', '(']) assert.equal(safePattern(p), undefined, p);
  const line = 'a'.repeat(5000);
  const t0 = performance.now();
  for (const p of ['a*a*a*b', '.*a.*a.*a.*b', 'a?a?a?a?a?b', '[ab]+[ab]+[ab]+c', '(a|b)(a|b)(a|b)c']) assert.equal(safePattern(p)?.(line), false, p);
  assert.ok(performance.now() - t0 < 3000);
  assert.equal(safePattern('export (async )?function\\s+\\w+')?.('  export async   function  run() {'), true);
  assert.equal(safePattern('a.*b.*c')?.('c b a'), false);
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
