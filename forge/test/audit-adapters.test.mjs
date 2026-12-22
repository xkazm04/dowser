// @ts-check
// The check's Forge adapters: @forge/llm's wire shape, its limits and retries, and closing a Jira issue as the person.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { jira, pickDone, useForgeApi } from '../src/adapters/atlassian.mjs';
import { checkQueue, model, repo, useAuditPorts } from '../src/adapters/audit.mjs';
import { ModelQuotaError } from '../src/core/audit/errors.mjs';

/** @type {(() => void)[]} */
const undo = [];
afterEach(() => { while (undo.length) undo.pop()?.(); });

/** @type {import('../src/core/ports.mjs').ModelTool} */
const TOOL = { name: 'read_file', description: 'Reads.', parameters: { type: 'object', properties: {} } };
/** @type {Parameters<typeof model['turn']>[0]} */
const ASK = { model: 'claude-haiku-5-5', system: 'S', messages: [{ role: 'user', content: 'U' }], tools: [TOOL], maxTokens: 6000 };
const answer = (/** @type {any} */ args) => ({ choices: [{ finish_reason: 'tool_use', message: { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }], tool_calls: [{ id: 'a', type: 'function', index: 0, function: { name: 'read_file', arguments: args } }] } }], usage: { input_tokens: 12, output_tokens: 3 } });
const fail = (/** @type {number | undefined} */ status, /** @type {string} */ code = 'X') => Object.assign(new Error('no'), { ...(status ? { status } : {}), code });

/** @param {((p: any) => any)[]} script */
function llm(script) {
  /** @type {any[]} */
  const sent = [];
  /** @type {number[]} */
  const slept = [];
  let now = 0;
  undo.push(useAuditPorts({ chat: async (p) => { sent.push(p); const s = script[Math.min(sent.length, script.length) - 1]; return s(p); }, now: () => now, sleep: async (ms) => { slept.push(ms); now += ms; } }));
  return { sent, slept };
}
const boom = (/** @type {Error} */ e) => () => { throw e; };

test('the request and the answer: arguments as a string or an object, usage, tool choice', async () => {
  const { sent } = llm([() => answer('{"path":"a.js"}'), () => answer({ path: 'b.js' }), () => answer('{"path":'), () => ({ choices: [{ message: { role: 'assistant', content: '' } }] })]);
  assert.deepEqual(await model.turn(ASK), { content: 'Looking.', toolCalls: [{ id: 'a', name: 'read_file', args: { path: 'a.js' } }], usage: { input: 12, output: 3 } });
  assert.deepEqual((await model.turn({ ...ASK, toolChoice: { name: 'read_file' } })).toolCalls[0].args, { path: 'b.js' });
  assert.deepEqual((await model.turn(ASK)).toolCalls[0].args, {}, 'arguments cut in the middle');
  assert.deepEqual(await model.turn(ASK), { content: '', toolCalls: [], usage: { input: 0, output: 0 } });
  assert.deepEqual(sent[0], { model: 'claude-haiku-5-5', max_completion_tokens: 6000, messages: [{ role: 'system', content: [{ type: 'text', text: 'S' }] }, { role: 'user', content: [{ type: 'text', text: 'U' }] }], tools: [{ type: 'function', function: TOOL }], tool_choice: 'auto' });
  assert.deepEqual(sent[1].tool_choice, { type: 'function', function: { name: 'read_file' } });
});

test('the hour’s quota is its own error, the minute’s limit is waited out, a failure is tried once more', async () => {
  llm([boom(fail(429, 'FORGE_LLMS_USAGE_QUOTA_EXCEEDED'))]);
  await assert.rejects(model.turn(ASK), ModelQuotaError);
  const rate = llm([boom(fail(429)), boom(fail(429)), () => answer('{}')]);
  await model.turn(ASK);
  assert.deepEqual(rate.slept, [10_000, 25_000]);
  const five = llm([boom(fail(503)), () => answer('{}')]);
  await model.turn(ASK);
  assert.equal(five.sent.length, 2);
  for (const [status, tries] of /** @type {[number | undefined, number][]} */ ([[500, 2], [undefined, 2], [400, 1]])) {
    const t = llm([boom(fail(status))]);
    await assert.rejects(model.turn(ASK), { message: 'no' });
    assert.equal(t.sent.length, tries, String(status));
  }
});

test('no more than 90 requests start in a minute', async () => {
  const { slept } = llm([() => answer('{}')]);
  for (let i = 0; i < 90; i++) await model.turn(ASK);
  assert.deepEqual(slept, []);
  await model.turn(ASK);
  assert.deepEqual(slept, [60050]);
});

test('no more than 430,000 tokens start in a minute, counted as the answers report them', async () => {
  const big = { ...answer('{}'), usage: { input_tokens: 99_000, output_tokens: 1_000 } };
  const { sent, slept } = llm([() => big]);
  for (let i = 0; i < 4; i++) await model.turn(ASK);
  assert.deepEqual(slept, [], '400,000 fit, and the small prompt after them');
  await model.turn(ASK);
  assert.deepEqual([sent.length, slept], [5, []]);
  await model.turn(ASK);
  assert.deepEqual([sent.length, slept], [6, [60_050]], '500,000 are spent: the next one waits for the minute');
});

test('requests under way count by their size, so agents that start together do not overshoot', async () => {
  const { slept } = llm([() => answer('{}')]);
  const long = { ...ASK, system: 'x'.repeat(660_000) }; // about 221,000 tokens each
  await Promise.all([model.turn(long), model.turn(long)]);
  assert.equal(slept.length, 1);
});

test('the queue gets the run id; the repository goes through the fetch of the port', async () => {
  /** @type {any[]} */
  const pushed = [];
  undo.push(useAuditPorts({ push: async (b) => { pushed.push(b); }, fetch: async () => new Response('', { status: 404 }) }));
  await checkQueue.push({ runId: 'check-00000001' });
  assert.deepEqual(pushed, [{ runId: 'check-00000001' }]);
  await assert.rejects(repo.open({ repo: 'acme/shop' }), { code: 'not-found' });
});

const step = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ category = 'done', /** @type {object} */ fields = {}) => ({ id, to: { name, statusCategory: { key: category } }, fields });
const REASON = { resolution: { required: true, hasDefaultValue: false, name: 'Resolution' } };

test('the closing step: done over won’t do, never one that asks for a field', () => {
  assert.deepEqual(pickDone([step('1', 'In progress', 'indeterminate'), step('2', 'Won’t do'), step('3', 'Done')]), { id: '3', name: 'Done' });
  assert.deepEqual(pickDone([step('2', 'Shipped to all'), step('3', 'Done', 'done', REASON)]), { id: '2', name: 'Shipped to all' });
  assert.deepEqual(pickDone([step('3', 'Done', 'done', REASON)]), { blocked: 'Resolution' });
  assert.deepEqual(pickDone([step('1', 'To do', 'new')]), {});
});

/** Jira as the person. @param {string} category @param {any[]} transitions */
function site(category, transitions) {
  /** @type {{url: string, body?: any}[]} */
  const calls = [];
  const res = (/** @type {any} */ body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() });
  const requestJira = async (/** @type {string} */ url, /** @type {any} */ o) => {
    calls.push({ url, ...(o?.body ? { body: JSON.parse(o.body) } : {}) });
    if (o?.method === 'POST') return res({}, 204);
    return url.includes('/transitions') ? res({ transitions }) : res({ fields: { status: { name: 'Now', statusCategory: { key: category } } } });
  };
  undo.push(useForgeApi(/** @type {any} */ ({
    asUser: () => ({ requestJira }), asApp: () => { throw new Error('closing is the person’s own act'); },
    route: (/** @type {TemplateStringsArray} */ s, /** @type {any[]} */ ...v) => String.raw({ raw: s }, ...v),
  })));
  return calls;
}

test('closeIssue moves the issue as the person, and leaves a done one alone', async () => {
  const calls = site('new', [step('31', 'Done')]);
  assert.deepEqual(await jira.closeIssue?.('SHOP-1'), { status: 'Done' });
  assert.deepEqual(calls.at(-1), { url: '/rest/api/3/issue/SHOP-1/transitions', body: { transition: { id: '31' } } });
  const done = site('done', []);
  assert.deepEqual(await jira.closeIssue?.('SHOP-1'), { status: 'Now' });
  assert.equal(done.length, 1);
  site('new', [step('31', 'Done', 'done', REASON)]);
  await assert.rejects(async () => jira.closeIssue?.('SHOP-1'), { code: 'forbidden', message: /Resolution/ });
  await assert.rejects(async () => jira.closeIssue?.('../x'), /not an issue key/);
});
