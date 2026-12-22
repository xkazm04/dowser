// @ts-check
// What a person does with checked tickets (core/audit/apply.mjs): comment, close, create; once each, whatever is retried.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessFor } from '../src/core/access.mjs';
import { runResolver } from '../src/core/app.mjs';
import { APPLY_MS, CLOSE_BAR_MET, applyRun } from '../src/core/audit/apply.mjs';
import { ME, makeDeps } from './helpers.mjs';

const QUOTE = { path: 'src/a b.js', line: 7, text: 'export const x = 1;' };
const SHA = 'b'.repeat(40);
const GAP = { title: 'Failed saves are swallowed', why: 'A person thinks it was saved.', lens: 'ux-friction', path: 'src/a.js', line: 3, quote: 'catch {}' };

/** @param {'jira' | 'github'} source @param {object[]} [gaps] */
async function setup(source, gaps = [GAP]) {
  const d = makeDeps();
  const at = d.now().toISOString();
  const row = async (/** @type {string} */ table, /** @type {Record<string, any>} */ r) => d.db.exec(`INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`, Object.values(r));
  await row('audit_runs', { id: 'check-00000001', status: 'done', source, repo: 'acme/shop', head_sha: SHA, started_by: `forge:${ME}`, started_at: at, tickets: 5, gaps_json: JSON.stringify(gaps), ...(source === 'jira' ? { jira_project: 'SHOP' } : {}) });
  const k = (/** @type {number} */ n) => (source === 'jira' ? `SHOP-${n}` : `#${n}`);
  for (const [i, v] of ['built', 'contradicted', 'real', 'unclear', undefined].entries()) {
    await row('audit_items', { run_id: 'check-00000001', ticket_key: k(i + 1), ord: i, title: `Ticket ${i + 1}`, ...(source === 'github' ? { url: `https://github.com/acme/shop/issues/${i + 1}` } : {}),
      ...(v ? { verdict: v, confidence: 'high', headline: `It is ${v}.`, quotes_json: JSON.stringify(v === 'unclear' ? [] : [QUOTE]) } : {}) });
  }
  const run = (await d.db.query('SELECT * FROM audit_runs'))[0];
  /** @param {string} action @param {string[]} keys @param {object} [more] @returns {Promise<any>} */
  const apply = (action, keys, more = {}) => runResolver(d, 'audit.apply', { run_id: 'check-00000001', action, keys, ...more }, ME, 'inbox');
  /** With closing switched on. @param {string[]} keys */
  const close = (keys) => applyRun(d, run, { action: 'close', keys }, accessFor(d, ME), { canClose: true });
  return { d, apply, close, run };
}

test('a comment carries the proof with a link to the exact line, and twice is once', async () => {
  const { d, apply } = await setup('jira');
  assert.deepEqual(await apply('comment', ['SHOP-1', 'SHOP-2']), { results: [{ key: 'SHOP-1', ok: true }, { key: 'SHOP-2', ok: true }] });
  const again = await apply('comment', ['SHOP-1']);
  assert.equal(again.results[0].ok, true);
  assert.equal(d.jira.comments.length, 2);
  const body = JSON.stringify(d.jira.comments[0].body);
  assert.match(body, /Already done/);
  assert.match(body, new RegExp(`https://github.com/acme/shop/blob/${SHA}/src/a%20b.js#L7`));
  assert.match(body, /export const x = 1;/);
  /** @type {any} */
  const { items } = await runResolver(d, 'audit.get', { run_id: 'check-00000001' }, ME, 'inbox');
  assert.deepEqual([items[0].applied?.as, items[2].applied], ['comment', undefined]);
});

test('two tabs at once comment once', async () => {
  const { d, apply } = await setup('jira');
  await Promise.all([apply('comment', ['SHOP-1']), apply('comment', ['SHOP-1']), apply('comment', ['SHOP-1'])]);
  assert.equal(d.jira.comments.length, 1);
});

test('no proof, no right, not in the check: refused in plain words, the rest goes on', async () => {
  const { d, apply } = await setup('jira');
  const { results } = await apply('comment', ['SHOP-4', 'SHOP-5', 'SHOP-99', 'SHOP-3']);
  assert.deepEqual(results.map((/** @type {any} */ r) => r.ok), [false, false, false, true]);
  d.perms.deny.add('ADD_COMMENTS:SHOP-1');
  assert.match((await apply('comment', ['SHOP-1'])).results[0].message, /permission to comment/);
  assert.equal(d.jira.comments.length, 1);
});

test('a refusal frees the ticket, an unknown outcome does not', async () => {
  const { d, apply } = await setup('jira');
  const real = d.jira.addComment;
  d.jira.addComment = async () => { throw Object.assign(new Error('Jira answered 403'), { status: 403 }); };
  assert.equal((await apply('comment', ['SHOP-1'])).results[0].ok, false);
  d.jira.addComment = real;
  assert.equal((await apply('comment', ['SHOP-1'])).results[0].ok, true);
  d.jira.addComment = async (key, body) => { await real(key, body); throw new Error('socket closed'); };
  assert.equal((await apply('comment', ['SHOP-2'])).results[0].ok, false);
  d.jira.addComment = real;
  assert.match((await apply('comment', ['SHOP-2'])).results[0].message, /Look in Jira/);
  assert.equal(d.jira.comments.length, 2, 'never a second comment');
});

test('closing is off until the measured bar is met', async () => {
  const { d, apply } = await setup('jira');
  assert.equal(CLOSE_BAR_MET, false);
  assert.equal((await apply('close', ['SHOP-1'])).error, 'forbidden');
  assert.equal(/** @type {any} */ (await runResolver(d, 'audit.options', {}, ME, 'inbox')).can_close, false);
  assert.equal(d.jira.comments.length, 0);
});

test('switched on, only a built ticket closes: the comment first, once, also when the move fails and is retried', async () => {
  const { d, close, apply } = await setup('jira');
  await apply('comment', ['SHOP-1']);
  const real = d.jira.closeIssue;
  d.jira.closeIssue = async () => { throw new Error('Jira answered 503'); };
  const first = (await close(['SHOP-1'])).results[0];
  assert.equal(first.ok, false);
  assert.match(first.message ?? '', /The proof is on the ticket, but it was not closed/);
  d.jira.closeIssue = real;
  assert.deepEqual((await close(['SHOP-1', 'SHOP-2', 'SHOP-3'])).results.map((r) => r.ok), [true, false, false]);
  assert.equal((await close(['SHOP-1'])).results[0].ok, true);
  assert.deepEqual([d.jira.comments.length, d.jira.statuses['SHOP-1'].name, d.jira.statuses['SHOP-3']], [1, 'Done', undefined]);
});

test('a slow Jira: the answer says there is more', async (t) => {
  const { d, apply } = await setup('jira');
  let ms = 0;
  t.mock.method(Date, 'now', () => ms);
  const real = d.jira.addComment;
  d.jira.addComment = async (key, body) => { ms += APPLY_MS + 1; return real(key, body); };
  const first = await apply('comment', ['SHOP-1', 'SHOP-2']);
  assert.deepEqual([first.results.length, first.more], [1, true]);
  const rest = await apply('comment', ['SHOP-2']);
  assert.deepEqual([rest.results[0].ok, rest.more], [true, undefined]);
});

test('GitHub tickets and gaps become Jira issues, once', async () => {
  const { d, apply } = await setup('github');
  assert.equal((await apply('comment', ['#1'])).error, 'bad-input');
  const made = await apply('create', ['#3', 'gap:1', '#1', 'gap:2']);
  assert.deepEqual(made.results.map((/** @type {any} */ r) => r.issue_key), ['SHOP-41', 'SHOP-42', undefined, undefined]);
  const again = await apply('create', ['#3', 'gap:1']);
  assert.deepEqual(again.results.map((/** @type {any} */ r) => [r.ok, r.issue_key]), [[true, 'SHOP-41'], [true, 'SHOP-42']]);
  assert.deepEqual(d.jira.created.map((c) => [c.projectKey, c.issueTypeId, c.summary]), [['SHOP', '10001', 'Ticket 3'], ['SHOP', '10001', GAP.title]]);
  assert.match(JSON.stringify(d.jira.created[0].description), /github\.com\/acme\/shop\/issues\/3/);
  /** @type {any} */
  const got = await runResolver(d, 'audit.get', { run_id: 'check-00000001' }, ME, 'inbox');
  assert.equal(got.items.length, 5, 'the gap’s claim is not a ticket');
  d.perms.deny.add('CREATE_ISSUES:SHOP');
  assert.equal((await apply('create', ['#4'])).error, 'forbidden');
});

test('with several Jira projects the call must name one; a gap in the inbox is accepted there', async () => {
  const { d, apply } = await setup('github', [{ ...GAP, ref: 'DW-1' }]);
  const type = [{ id: '1', name: 'Bug' }, { id: '2', name: 'Task' }];
  d.jira.listProjects = async () => [{ key: 'SHOP', name: 'Shop', issue_types: type }, { key: 'OPS', name: 'Ops', issue_types: type }];
  assert.equal((await apply('create', ['#3'])).error, 'bad-input');
  assert.equal((await apply('create', ['#3'], { jira_project: 'OPS' })).results[0].issue_key, 'OPS-41');
  assert.equal(d.jira.created[0].issueTypeId, '2');
  assert.match((await apply('create', ['gap:1'], { jira_project: 'OPS' })).results[0].message, /DW-1/);
});

test('bad calls', async () => {
  const { apply } = await setup('jira');
  for (const [a, k] of /** @type {[string, any][]} */ ([['delete', ['SHOP-1']], ['comment', []], ['comment', 'SHOP-1'], ['comment', [5]], ['comment', Array.from({ length: 26 }, (_, i) => `SHOP-${i}`)]])) assert.equal((await apply(a, k)).error, 'bad-input');
});
