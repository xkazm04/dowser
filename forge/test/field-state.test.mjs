// @ts-check
// The backlog check's field map: the reducer over the event stream, and the deterministic layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, emptyField, fieldState, RECENT } from '../static/app/src/field/state.js';
import { boxesTouch, groupFiles, layoutField, polyArea, powerCells } from '../static/app/src/field/layout.js';
import { demoEvents, demoFiles } from '../static/app/src/dev/field-demo.js';

/** @param {[string, any][]} list */
const stream = (list) => list.map(([type, data], i) => ({ seq: i + 1, at_ms: i * 100, type, data }));
const START = /** @type {[string, any][]} */ ([
  ['run.started', { repo: 'acme/shop', ref: 'main', tickets: [{ key: 'S-1', title: 'One' }, { key: 'S-2', title: 'Two' }] }],
  ['repo.mapped', { files: [['a/x.js', 100], ['b/y.js', 900]], total_files: 7 }],
]);
const quote = { path: 'a/x.js', line: 3, text: 'let x' };

test('an empty field is idle and carries no unmeasured values', () => {
  const s = emptyField();
  assert.equal(s.status, 'idle');
  for (const key of ['usage', 'ms', 'error', 'last', 'repo']) assert.ok(!(key in s), key);
});

test('a run moves from tickets waiting to verdicts, with agents, heat and struck quotes', () => {
  const s = fieldState(stream([...START,
    ['ticket.assigned', { agent: 1, key: 'S-1' }],
    ['code.searched', { agent: 1, key: 'S-1', query: 'x', hits: 1, paths: ['a/x.js'] }],
    ['code.read', { agent: 1, key: 'S-1', path: 'a/x.js', from: 1, to: 40 }],
    ['code.read', { agent: 1, key: 'S-1', path: 'a/x.js', from: 40, to: 80 }],
    ['quote.checked', { agent: 1, key: 'S-1', path: 'b/y.js', line: 9, held: false, text: 'never there' }],
    ['quote.checked', { agent: 1, key: 'S-1', path: 'a/x.js', line: 3, held: true, text: 'let x' }],
  ]));
  assert.equal(s.totalFiles, 7);
  assert.deepEqual(s.heat, { 'a/x.js': 2 });
  assert.deepEqual(s.tickets[0].reads, ['a/x.js']);
  assert.deepEqual(s.tickets[0].struck, [{ path: 'b/y.js', line: 9, text: 'never there' }]);
  assert.deepEqual(s.agents, [{ agent: 1, key: 'S-1', path: 'a/x.js', doing: 'checking' }]);
  assert.ok(!('verdict' in s.tickets[1]));
});

test('a verdict counts once, frees its agent and keeps the place it was found', () => {
  const v = { agent: 2, key: 'S-2', verdict: 'built', confidence: 'high', headline: 'It is there', quotes: [quote] };
  const s = fieldState(stream([...START, ['ticket.assigned', { agent: 2, key: 'S-2' }], ['ticket.verdict', v], ['ticket.verdict', v]]));
  assert.deepEqual(s.counts, { built: 1, contradicted: 0, real: 0, unclear: 0 });
  assert.deepEqual(s.agents, [{ agent: 2, path: 'a/x.js' }]);
  assert.equal(s.tickets[1].headline, 'It is there');
});

test('an event already seen changes nothing, and the input state is never changed', () => {
  const events = stream([...START, ['code.read', { agent: 1, key: 'S-1', path: 'a/x.js', from: 1, to: 9 }]]);
  const s = fieldState(events), frozen = JSON.stringify(s);
  assert.equal(applyEvent(s, events[2]), s);
  assert.equal(applyEvent(s, null), s);
  applyEvent(s, { seq: 4, at_ms: 400, type: 'code.read', data: { agent: 1, key: 'S-1', path: 'b/y.js', from: 1, to: 9 } });
  assert.equal(JSON.stringify(s), frozen);
});

test('one event at a time and all at once end in the same state', () => {
  const events = demoEvents();
  let s = emptyField();
  for (const e of events) s = applyEvent(s, e);
  assert.deepEqual(s, fieldState(events));
});

test('the end of a run: finished keeps the program\'s numbers, failed keeps the reason, an unknown event only moves on', () => {
  const done = fieldState(stream([...START, ['run.finished', { counts: { built: 1, contradicted: 0, real: 1, unclear: 0 }, gaps: 0, usage: { input: 10, output: 2, cost_usd: 0.01 }, ms: 900 }]]));
  assert.equal(done.status, 'done');
  assert.deepEqual([done.counts.real, done.usage?.input, done.ms, done.agents.length], [1, 10, 900, 0]);
  const failed = fieldState(stream([...START, ['run.failed', { code: 'QUOTA', message: 'No budget' }], ['something.new', {}]]));
  assert.deepEqual([failed.status, failed.error?.code, failed.lastSeq], ['failed', 'QUOTA', 4]);
});

test('a ticket the run did not announce is added, and `recent` stays bounded', () => {
  let s = fieldState(stream(START));
  for (let i = 0; i < RECENT + 20; i++) s = applyEvent(s, { seq: 3 + i, at_ms: i, type: 'code.read', data: { agent: 1, key: 'S-9', path: 'a/x.js', from: 1, to: 2 } });
  assert.equal(s.tickets.length, 3);
  assert.equal(s.recent.length, RECENT);
  assert.equal(s.heat['a/x.js'], RECENT + 20);
});

test('folder groups cover every file once', () => {
  const groups = groupFiles(demoFiles, '', 14, 0.022);
  assert.equal(groups.reduce((n, g) => n + g.files.length, 0), demoFiles.length);
  assert.equal(new Set(groups.flatMap((g) => g.files.map((f) => f[0]))).size, demoFiles.length);
  assert.ok(groups.length >= 10 && groups.length <= 26, String(groups.length));
});

test('cell areas follow their weights', () => {
  const weights = [5, 1, 3, 8, 2, 2, 9, 1], sum = 31;
  const cells = powerCells(weights, [[0, 0], [1400, 0], [1400, 500], [0, 500]]);
  cells.forEach((c, i) => assert.ok(Math.abs(polyArea(c.poly) / 700000 - weights[i] / sum) < 0.02, `cell ${i}`));
});

const many = /** @type {[string, number][]} */ (Array.from({ length: 1500 }, (_, i) => [`pkg${i % 11}/src/m${i % 47}/file${i}.ts`, (i * 7919) % 60000]));
for (const [name, files, w, h] of /** @type {[string, [string, number][], number, number][]} */ ([
  ['this repository, wide', demoFiles, 1440, 520], ['this repository, gadget', demoFiles, 400, 260],
  ['40 files', demoFiles.slice(0, 40), 1440, 520], ['40 files, gadget', demoFiles.slice(0, 40), 400, 260],
  ['1,500 files', many, 1440, 520], ['1,500 files, gadget', many, 400, 260], ['one file', [['readme.md', 10]], 400, 260],
])) {
  test(`layout, ${name}: every file on the stage, names apart, same picture twice`, () => {
    const a = layoutField(files, w, h);
    assert.deepEqual(a, layoutField(files, w, h));
    assert.equal(a.stars.length, files.length);
    for (const s of a.stars) assert.ok(s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= h && s.r > 0, s.path);
    const labels = a.regions.flatMap((r) => (r.label ? [r.label] : []));
    assert.ok(labels.length > 0);
    labels.forEach((x, i) => labels.slice(i + 1).forEach((y) => assert.ok(!boxesTouch(x, y), `${x.text} / ${y.text}`)));
  });
}

test('no files: an empty layout, not a crash', () => assert.deepEqual(layoutField([], 1440, 520).stars, []));
