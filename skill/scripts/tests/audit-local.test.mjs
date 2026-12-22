// @ts-check
// A whole backlog check through the local Forge (the page's own calls, a scripted model, a small repository), and the demo
// backlog's rules (tools/demo/backlog-seed.mjs). No network, no `claude`, no private file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeDir, tempDir } from './_fixture.mjs';
import { localForge } from '../../../tools/local-forge.mjs';
import { judge, seedLocal } from '../../../tools/demo/backlog-seed.mjs';
import { attemptsOf, record, use } from '../../../tools/demo/record-run.mjs';

const FILE = 'export function toCsv(rows) {\n  return rows.map((r) => r.join(",")).join("\\n");\n}\n';

test('the seeded backlog is checked while the page polls: every ticket gets its verdict', async () => {
  const dir = tempDir('audit-local');
  const db = join(dir, 'forge.db');
  const made = await seedLocal(db, 'DWB', [
    { summary: 'Export rows as CSV', description: 'As a person I want **CSV**.', created_at: '2026-11-01T10:00:00.000Z' },
    { summary: 'Export rows as PDF', description: 'And PDF.', created_at: '2026-11-02T10:00:00.000Z' },
  ]);
  assert.equal(made.length, 2);
  assert.deepEqual(await seedLocal(db, 'DWB', [{ summary: 'Export rows as CSV', description: 'x', created_at: '2026-11-01T10:00:00.000Z' }]), [made[0]], 'a second seed adds nothing');

  /** @type {() => void} */
  let open = () => {};
  const gate = new Promise((r) => { open = () => r(undefined); });
  const forge = localForge({ db, ports: {
    model: { async turn(r) {
      await gate;
      const forced = typeof r.toolChoice === 'object' ? r.toolChoice.name : undefined;
      if (!r.tools.some((t) => t.name === 'submit_verdict')) return { content: '', toolCalls: forced ? [{ id: 'g', name: forced, args: { gaps: [] } }] : [], usage: { input: 1, output: 1 } };
      const csv = JSON.stringify(r.messages[0]).includes('as CSV');
      return { content: '', toolCalls: [{ id: 'x', name: 'submit_verdict', args: { asks: [{ ask: 'export', works_now: csv }], verdict: csv ? 'built' : 'real', confidence: 'high', headline: csv ? 'It writes CSV.' : 'No PDF.', quotes: [{ path: 'src/csv.js', line: 2, text: 'return rows.map((r) => r.join(",")).join("\\n");' }] } }], usage: { input: 1000, output: 100 } };
    } },
    repo: { async open() { return { repo: 'o/n', headSha: 'a'.repeat(40), files: new Map([['src/csv.js', FILE]]), sizes: new Map([['src/csv.js', FILE.length]]), totalFiles: 1 }; } },
  } });
  try {
    const call = async (/** @type {string} */ key, /** @type {object} */ payload) => /** @type {any} */ (await forge.resolver(key, payload, 'inbox'));
    const { run_id } = await call('audit.start', { source: 'jira', jira_project: 'DWB', repo_url: 'https://github.com/o/n' });
    assert.ok(run_id);
    const mid = await call('audit.events', { run_id, after: 0 }); // answers although the model has not
    assert.ok(['queued', 'running'].includes(mid.status), JSON.stringify(mid));
    open();
    await forge.idle();
    const got = await call('audit.get', { run_id });
    assert.equal(got.run.status, 'done', JSON.stringify(got.run));
    assert.deepEqual(got.items.map((/** @type {any} */ i) => [i.title, i.verdict]).sort(), [['Export rows as CSV', 'built'], ['Export rows as PDF', 'real']]);
    assert.deepEqual(got.items.map((/** @type {any} */ i) => i.title), ['Export rows as CSV', 'Export rows as PDF'], 'the oldest first');
    assert.deepEqual(got.backlog, { open: 2, checked: 2 });
    assert.match((await call('audit.preview', { run_id, key: got.items[0].key })).text, /^Looks already done\. It writes CSV\./);
  } finally { open(); await forge.idle(); forge.close(); removeDir(dir); }
});

test('the judge fails a false "built" and lets two right answers stand', () => {
  const p = (/** @type {string} */ title, /** @type {string[]} */ right) => ({ store: 'dowser', title, right, what: '', facts: [] });
  const j = judge([p('a', ['real']), p('b', ['built', 'contradicted'])], [{ title: 'a', verdict: 'built' }, { title: 'b', verdict: 'contradicted' }, { title: 'c', verdict: 'built' }, { title: 'b' }]);
  assert.deepEqual([j.judged, j.right, j.false_built], [2, 1, ['a']]);
});

test('a recording is what the calls answered, in order, and says which try it was', async () => {
  const home = tempDir('record-run');
  const slot = join(home, 'slot.json');
  try {
    const events = [1, 2, 3].map((seq) => ({ seq, at_ms: seq * 10, type: 'ticket.assigned', data: { agent: 1, key: `K-${seq}` } }));
    const whole = { run: { id: 'r', repo: 'o/n', status: 'done', started_at: '2026-12-22T01:00:00.000Z' }, items: [{ key: 'K-2' }, { key: 'K-1', verdict: 'real' }], gaps: [] };
    const call = async (/** @type {string} */ key, /** @type {any} */ p) => {
      if (key === 'audit.start') return { run_id: 'r' };
      if (key === 'audit.get') return whole;
      return p.after < 2 ? { events: events.slice(0, 2), status: 'running', next: 2 } : { events: events.slice(2), status: 'done', next: 3 };
    };
    await assert.rejects(record(async () => ({ error: 'unavailable', message: 'no' }), { home, limit: 2 }), /unavailable: no/);
    const rec = await record(call, { home, limit: 2, pollMs: 1 });
    assert.deepEqual(rec, { recorded_at: whole.run.started_at, attempt: 2, attempts: 2, repo: 'o/n', ...whole, events });
    await record(call, { home, limit: 2, pollMs: 1 });
    use(home, 2, slot);
    assert.equal(attemptsOf(home), 3);
    assert.deepEqual(JSON.parse(readFileSync(slot, 'utf8')), { ...rec, attempts: 3 }, 'picked from three, and it says so');
    assert.ok(!existsSync(join(home, 'attempt-1.json')));
  } finally { removeDir(home); }
});

test('the answer sheet of the demo backlog can never be committed', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  assert.match(execFileSync('git', ['check-ignore', '.spark/demo/backlog-picks.json'], { cwd: root, encoding: 'utf8' }), /backlog-picks/);
});
