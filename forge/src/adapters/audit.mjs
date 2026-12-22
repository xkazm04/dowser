// @ts-check
// The backlog check's ports on Forge: Claude through @forge/llm, a public repository's archive through @forge/api's fetch
// (permissions.external.fetch.backend: codeload.github.com), the async queue of the consumer module.
//
// @forge/llm, as measured on the development site (2026-12-22): `tool_calls[].function.arguments` arrives as a JSON string
// although the types say object; claude-haiku-5-5 takes no temperature or top_p; usage is
// {input_tokens, output_tokens}. Limits (developer.atlassian.com/platform/forge/limits-llm): 100 requests and 500,000 tokens a
// minute per site, and an hourly usage quota whose 429 carries FORGE_LLMS_USAGE_QUOTA_EXCEEDED.
import { fetch } from '@forge/api';
import { Queue } from '@forge/events';
import { openRepo } from '../core/audit/archive.mjs';
import { ModelQuotaError } from '../core/audit/errors.mjs';

/**
 * @typedef {import('../core/ports.mjs').ModelMessage} ModelMessage
 * @typedef {import('../core/ports.mjs').ToolCall} ToolCall
 */

/** The manifest's consumer queue. */
const QUEUE = 'dowser-check-queue';
/** An answer may be 6,000 tokens long, thinking included. */
const CALL_MS = 90_000;
/** Below Forge's 100 requests a minute, so the steps of four agents do not run into it. */
const PER_MINUTE = 90;
/**
 * Below Forge's 500,000 tokens a minute, input and output together. Measured on the development site (2026-12-22): 21 tickets
 * without this pace spent 516,000 tokens in their first minute, and the last two tickets got nothing but 429.
 */
const TOKENS_PER_MINUTE = 430_000;
/** A prompt's size before the model has counted it: about 3 characters a token for code and JSON, and room for the answer. */
const sizeOf = (/** @type {any} */ prompt) => Math.ceil(JSON.stringify(prompt).length / 3) + 1000;
const RATE_WAITS_MS = [10_000, 25_000, 40_000];

/**
 * The Forge calls and the clock this adapter uses, behind one object so a test can script them. Production never swaps it.
 * @type {{chat: (p: any) => Promise<any>, fetch: (url: string, init?: any) => Promise<any>, push: (body: {runId: string}) => Promise<unknown>, now: () => number, sleep: (ms: number) => Promise<void>}}
 */
const port = {
  // Loaded inside an invocation: @forge/llm asks for the Forge runtime while its module loads and throws without one, which
  // at the top of this file would take every other function of the app down with it.
  chat: async (p) => (await import('@forge/llm')).chat(p), fetch: /** @type {any} */ (fetch), push: (body) => new Queue({ key: QUEUE }).push({ body }),
  now: () => Date.now(), sleep: (ms) => new Promise((r) => { setTimeout(r, ms); }),
};

/** Test seam. @param {Partial<typeof port>} over @returns {() => void} restores */
export function useAuditPorts(over) {
  const before = { ...port };
  Object.assign(port, over);
  calls.length = 0;
  return () => { Object.assign(port, before); calls.length = 0; };
}

/** The last minute's requests: when each started and what it took (estimated until its answer says). @type {{at: number, tokens: number}[]} */
const calls = [];

/** Waits until one more request of this size fits the minute. A request larger than the whole minute goes alone. @param {number} tokens */
async function pace(tokens) {
  for (;;) {
    const now = port.now();
    while (calls.length && now - calls[0].at >= 60_000) calls.shift();
    const used = calls.reduce((n, c) => n + c.tokens, 0);
    if (!calls.length || (calls.length < PER_MINUTE && used + tokens <= TOKENS_PER_MINUTE)) {
      const call = { at: now, tokens };
      calls.push(call);
      return call;
    }
    await port.sleep(60_000 - (now - calls[0].at) + 50);
  }
}

/** @param {unknown} content @returns {string} */
const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '');

/** @param {unknown} a @returns {Record<string, any>} the parsed arguments, or {} when they do not parse */
function argsOf(a) {
  let v = a;
  if (typeof a === 'string') { try { v = JSON.parse(a); } catch { return {}; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : {};
}

/** @param {ModelMessage} m @returns {any} */
function wire(m) {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, name: m.name, content: [{ type: 'text', text: m.content }] };
  if (m.role === 'user') return { role: 'user', content: [{ type: 'text', text: m.content }] };
  return {
    role: 'assistant', content: m.content ? [{ type: 'text', text: m.content }] : [],
    ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((t, index) => ({ id: t.id, type: 'function', index, function: { name: t.name, arguments: JSON.stringify(t.args) } })) } : {}),
  };
}

/** The model did not answer in time. */
class ModelTimeout extends Error { constructor() { super('the model did not answer in time'); this.name = 'ModelTimeout'; } }

/** One request, given up after CALL_MS. @param {any} prompt */
async function ask(prompt) {
  const call = await pace(sizeOf(prompt));
  /** @type {NodeJS.Timeout | undefined} */
  let t;
  try {
    const out = await Promise.race([port.chat(prompt), new Promise((_, no) => { t = setTimeout(() => no(new ModelTimeout()), CALL_MS); })]);
    const took = Number(out?.usage?.input_tokens ?? 0) + Number(out?.usage?.output_tokens ?? 0);
    if (took > 0) call.tokens = took;
    return out;
  } finally { clearTimeout(t); }
}

/** @type {import('../core/ports.mjs').Model} */
export const model = {
  async turn({ model: name, system, messages, tools, toolChoice, maxTokens }) {
    const prompt = {
      model: name, max_completion_tokens: maxTokens,
      messages: [{ role: 'system', content: [{ type: 'text', text: system }] }, ...messages.map(wire)],
      ...(tools.length ? {
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
        tool_choice: typeof toolChoice === 'object' ? { type: 'function', function: { name: toolChoice.name } } : toolChoice ?? 'auto',
      } : {}),
    };
    let retried = false;
    let waits = 0;
    /** @type {any} */
    let out;
    for (;;) {
      try { out = await ask(prompt); break; } catch (e) {
        const { status, code } = /** @type {any} */ (e);
        if (code === 'FORGE_LLMS_USAGE_QUOTA_EXCEEDED') throw new ModelQuotaError();
        if (status === 429 && waits < RATE_WAITS_MS.length) { await port.sleep(RATE_WAITS_MS[waits++]); continue; } // the minute's limit: it passes
        const passing = e instanceof ModelTimeout || (Number.isInteger(status) ? status >= 500 : true); // no status: the request never arrived
        if (!passing || retried) throw e;
        retried = true;
        await port.sleep(1000);
      }
    }
    const m = out?.choices?.[0]?.message;
    /** @type {ToolCall[]} */
    const toolCalls = (m?.tool_calls ?? []).map((/** @type {any} */ t) => ({ id: String(t.id), name: String(t.function?.name), args: argsOf(t.function?.arguments) }));
    return { content: textOf(m?.content), toolCalls, usage: { input: Number(out?.usage?.input_tokens ?? 0), output: Number(out?.usage?.output_tokens ?? 0) } };
  },
};

/** @type {import('../core/ports.mjs').Repo} */
export const repo = { open: (r) => openRepo((url, init) => port.fetch(url, init), r) };

/** @type {import('../core/ports.mjs').CheckQueue} */
export const checkQueue = { async push({ runId }) { await port.push({ runId }); } };
