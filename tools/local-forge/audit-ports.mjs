// @ts-check
// The backlog check's ports on one machine (local-forge and the truth bench): the real model, the real archives, an
// in-process queue. The engine (forge/src/core/audit) runs unchanged on top.
//
// Model: one `claude -p` per turn, on the operator's Claude plan. The CLI has no way to hand the caller an unexecuted
// tool call, so the port's tools are described in the system prompt and the answer is forced into
// {content, calls: [{name, args}]} by --json-schema, each `args` held to that tool's own parameter schema. What the model
// is asked therefore reads as on Forge, but the wire is not the same: token counts include the CLI's own wrapper, and the
// transcript is sent as text. The process runs in an empty temp folder with every tool, setting, hook, MCP server and
// CLAUDE.md off, so nothing of this repository or this person reaches it.
//
// Queue: the run goes on while the page polls. local-forge runs one core call at a time, because `tx` keeps the one
// connection's transaction open across awaits. A run that held that lock would freeze the page, and one that ignored it
// would write into someone else's transaction. So the run gets ports that take the lock for ONE statement (or one tx) each.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRepo } from '../../forge/src/core/audit/archive.mjs';
import { ModelQuotaError } from '../../forge/src/core/audit/errors.mjs';
import { runAudit } from '../../forge/src/core/audit/index.mjs';
import { resolveClaude } from '../claude-bin.mjs';

/**
 * @typedef {import('../../forge/src/core/ports.mjs').Model} Model
 * @typedef {import('../../forge/src/core/ports.mjs').Repo} Repo
 * @typedef {import('../../forge/src/core/ports.mjs').CheckQueue} CheckQueue
 * @typedef {import('../../forge/src/core/ports.mjs').Deps} Deps
 * @typedef {Parameters<Model['turn']>[0]} TurnInput
 * @typedef {Awaited<ReturnType<Model['turn']>>} TurnOutput
 * @typedef {{input: number, output: number, usd: number}} Wire
 * @typedef {<T>(fn: () => Promise<T>) => Promise<T>} Serial
 */

/** At most this many `claude` processes at once. */
export const POOL = 6;
const TURN_MS = 180_000;

// ------------------------------------------------------------------------------------------------- model

/**
 * The JSON schema of one turn. `toolChoice` as the port means it: required = at least one call, {name} = exactly that one.
 * @param {TurnInput['tools']} tools @param {TurnInput['toolChoice']} choice
 */
export function turnSchema(tools, choice) {
  const allowed = typeof choice === 'object' ? tools.filter((t) => t.name === choice.name) : tools;
  if (typeof choice === 'object' && !allowed.length) throw new Error(`toolChoice names ${choice.name}, which is not one of the tools`);
  const calls = {
    type: 'array', description: 'The tools to call now, in order.',
    items: { anyOf: allowed.map((t) => ({ type: 'object', properties: { name: { type: 'string', enum: [t.name] }, args: t.parameters }, required: ['name', 'args'], additionalProperties: false })) },
    ...(choice === 'required' || typeof choice === 'object' ? { minItems: 1 } : {}),
    ...(typeof choice === 'object' ? { maxItems: 1 } : {}),
  };
  return { type: 'object', properties: { content: { type: 'string', description: 'What you say beside the calls; may be empty.' }, ...(allowed.length ? { calls } : {}) },
    required: ['content', ...(allowed.length ? ['calls'] : [])], additionalProperties: false };
}

/** The system prompt with the tools spelled out. @param {TurnInput} r */
export function systemText(r) {
  if (!r.tools.length) return r.system;
  const tools = r.tools.map((t) => `### ${t.name}\n${t.description}\nArguments (JSON Schema): ${JSON.stringify(t.parameters)}`).join('\n\n');
  return `${r.system}\n\n# Tools\nThe only tool you can call directly is StructuredOutput: answer with it, once, at once. The tools below cannot be called by name. To use one, put it in "calls" of the StructuredOutput input. They run after your turn, and their results come back in the next one.\n\n${tools}\n\n# How to answer\nMake exactly one tool call: StructuredOutput. A direct call to any other name fails.`;
}

/** The conversation as text. Bodies are JSON strings, so nothing inside one can pose as another turn. @param {TurnInput['messages']} messages */
export function transcript(messages) {
  const lines = messages.map((m) => {
    if (m.role === 'user') return JSON.stringify({ role: 'user', content: m.content });
    if (m.role === 'tool') return JSON.stringify({ role: 'tool', id: m.toolCallId, name: m.name, content: m.content });
    return JSON.stringify({ role: 'assistant', content: m.content, ...(m.toolCalls?.length ? { calls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })) } : {}) });
  });
  if (messages.length === 1 && messages[0].role === 'user') return messages[0].content;
  return `The conversation so far, one JSON message a line (you are "assistant"):\n${lines.join('\n')}\n\nGive your next turn.`;
}

/**
 * How hard the model thinks. @forge/llm has no such setting, so on Forge the model runs at its own default, which is `medium`
 * for claude-haiku-5-5 (platform.claude.com, model overview, read 2026-12-22). The CLI's default may differ, so it is named.
 */
export const EFFORT = 'medium';

/** The CLI's flags for one turn. @param {{model: string, schema: object, systemFile: string}} o */
export const turnArgs = (o) => ['-p', '--model', o.model, '--effort', EFFORT, '--output-format', 'json', '--json-schema', JSON.stringify(o.schema), '--system-prompt-file', o.systemFile,
  '--tools', '', '--safe-mode', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--no-chrome'];

/**
 * One turn out of the CLI's result line. Throws ModelQuotaError when the plan's limit is reached.
 * `maxTokens` is held here, because the CLI has no such limit and Forge has one: an answer that came out longer (thinking
 * counts, as on Forge) is a cut turn, `cut: true` with no text, no call and `maxTokens` billed. Forge may still hand over
 * the first part of such an answer; an empty one is the harder case for the engine.
 * @param {string} stdout @param {readonly string[]} names @param {() => string} id @param {number} [maxTokens]
 * `usage` is the request that gave the answer, which is what Forge would send. The CLI may have made another before it: the
 * model calls one of our tools by name, is refused, and then answers. `wire` is all of them, with the CLI's own price
 * (the Claude API's list price, cached input at its discount): what the turn took here.
 * @returns {TurnOutput & {wire: Wire, cut?: true}}
 */
export function parseTurn(stdout, names, id, maxTokens = Infinity) {
  /** @type {any} */
  let r;
  try { r = JSON.parse(stdout); } catch { throw new Error(`claude answered no JSON: ${stdout.slice(0, 200)}`); }
  if (r.is_error || r.subtype !== 'success') {
    if (r.api_error_status === 429 || /usage limit|rate limit|hit your .*limit/i.test(String(r.result ?? ''))) throw new ModelQuotaError();
    throw new Error(`claude failed (${r.subtype ?? r.terminal_reason}): ${String(r.result ?? '').slice(0, 200)}`);
  }
  const out = r.structured_output;
  if (!out || typeof out !== 'object') throw new Error('claude gave no structured answer');
  const count = (/** @type {any} */ u) => ({ input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens ?? 0 });
  const all = r.usage ?? {};
  const wire = { ...count(all), usd: Number(r.total_cost_usd ?? 0) };
  const usage = count(Array.isArray(all.iterations) && all.iterations.length ? all.iterations.at(-1) : all);
  if (usage.output > maxTokens) return { content: '', toolCalls: [], usage: { input: usage.input, output: maxTokens }, wire, cut: true };
  return {
    content: typeof out.content === 'string' ? out.content : '',
    toolCalls: (Array.isArray(out.calls) ? out.calls : []).filter((/** @type {any} */ c) => names.includes(c?.name))
      .map((/** @type {any} */ c) => ({ id: id(), name: c.name, args: c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {} })),
    usage, wire,
  };
}

/** The environment without what a surrounding Claude Code session sets. */
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_EFFORT|MAX_THINKING_TOKENS|MCP_)/.test(k) && k !== 'CLAUDE_CODE_OAUTH_TOKEN' && k !== 'CLAUDE_CODE_GIT_BASH_PATH') delete env[k];
  return { ...env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
}

/**
 * The Model port over the Claude Code CLI. `stats` counts what the bench must report: calls, retries, and turns cut
 * at the caller's `maxTokens`.
 * @param {{pool?: number, timeoutMs?: number}} [o]
 * @returns {{turn: (r: TurnInput) => Promise<TurnOutput & {wire: Wire}>, stats: {turns: number, retries: number, cut: number}, close: () => void}}
 */
export function localModel(o = {}) {
  const pool = Math.min(o.pool ?? POOL, POOL);
  const claude = resolveClaude();
  /** @type {Set<import('node:child_process').ChildProcess>} */
  const live = new Set();
  /** @type {(() => void)[]} */
  const waiting = [];
  let busy = 0;
  let n = 0;
  let closed = false;
  const stats = { turns: 0, retries: 0, cut: 0 };
  /** @type {string | undefined} */
  let dir;

  /** @param {string[]} args @param {string} input @param {string} cwd @returns {Promise<string>} */
  const run = (args, input, cwd) => new Promise((done, fail) => {
    const p = spawn(claude.command, [...claude.args, ...args], { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: claude.shell });
    live.add(p);
    let out = '';
    let err = '';
    const t = setTimeout(() => { p.kill(); fail(new Error('claude took too long')); }, o.timeoutMs ?? TURN_MS);
    p.stdout.setEncoding('utf8').on('data', (c) => { out += c; });
    p.stderr.setEncoding('utf8').on('data', (c) => { err += c; });
    p.once('error', (e) => { clearTimeout(t); live.delete(p); fail(e); });
    p.once('close', (code) => {
      clearTimeout(t);
      live.delete(p);
      if (out.trim()) done(out); else fail(new Error(`claude exited ${code}: ${err.slice(0, 200)}`));
    });
    p.stdin.on('error', () => { /* it exited first: `close` tells why */ });
    p.stdin.end(input);
  });

  return {
    stats,
    async turn(r) {
      if (closed) throw new Error('the local model is closed');
      if (busy >= pool) await new Promise((go) => waiting.push(() => go(undefined))); else busy++;
      try {
        dir ??= mkdtempSync(join(tmpdir(), 'dowser-model-'));
        const systemFile = join(dir, `system-${++n}.txt`);
        writeFileSync(systemFile, systemText(r));
        const args = turnArgs({ model: r.model, schema: turnSchema(r.tools, r.toolChoice), systemFile });
        const names = (typeof r.toolChoice === 'object' ? [r.toolChoice.name] : r.tools.map((t) => t.name));
        const id = () => `call_${++n}`;
        const once = async () => parseTurn(await run(args, transcript(r.messages), /** @type {string} */ (dir)), names, id, r.maxTokens);
        /** @type {ReturnType<typeof parseTurn>} */
        let out;
        try { out = await once(); } catch (e) {
          if (e instanceof ModelQuotaError || closed) throw e;
          stats.retries++;
          out = await once();
        }
        stats.turns++;
        rmSync(systemFile, { force: true });
        const { cut, ...turn } = out;
        if (cut) stats.cut++;
        return turn;
      } finally {
        const next = waiting.shift();
        if (next) next(); else busy--;
      }
    },
    close() {
      closed = true;
      for (const p of live) p.kill();
      if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch { /* a dying process still holds it; the OS cleans its temp folder */ }
    },
  };
}

// -------------------------------------------------------------------------------------------------- repo

/** The Repo port: the engine's own archive reader over plain fetch. @param {(url: string, init?: any) => Promise<any>} [fetchLike] @returns {Repo} */
export const localRepo = (fetchLike = fetch) => ({ open: (r) => openRepo(fetchLike, r) });

// ------------------------------------------------------------------------------------------------- queue

/**
 * `deps` for work that runs beside the caller's own calls: every method of every port that touches the shared connection takes
 * the lock for itself alone. Inside a held lock (a statement of a `tx`) it goes straight through, or it would wait for itself.
 * @param {Deps} deps @param {Serial} serial @returns {Deps}
 */
export function besideDeps(deps, serial) {
  const held = new AsyncLocalStorage();
  /** @template {object} T @param {T} port @returns {T} */
  const gate = (port) => /** @type {T} */ (Object.fromEntries(Object.entries(port).map(([k, f]) => [k,
    typeof f === 'function' ? (/** @type {any[]} */ ...a) => (held.getStore() ? f(...a) : serial(() => held.run(true, async () => f(...a)))) : f])));
  return { ...deps, db: gate(deps.db), ...(deps.jira ? { jira: gate(deps.jira) } : {}), ...(deps.users ? { users: gate(deps.users) } : {}), ...(deps.sources ? { sources: gate(deps.sources) } : {}) };
}

/**
 * The CheckQueue port: starts the run in this process and answers at once. `idle()` resolves when no run is going.
 * @param {() => Deps} deps @param {Serial} serial @param {(d: Deps, runId: string) => Promise<void>} [consume]
 * @returns {CheckQueue & {idle: () => Promise<void>}}
 */
export function localCheckQueue(deps, serial, consume = runAudit) {
  /** @type {Set<Promise<void>>} */
  const going = new Set();
  return {
    async push({ runId }) {
      const run = new Promise((go) => setImmediate(go)).then(() => consume(besideDeps(deps(), serial), runId))
        .catch((e) => { console.error('[local-forge] the check stopped:', e); });
      going.add(run);
      run.finally(() => going.delete(run));
    },
    async idle() { while (going.size) await Promise.all(going); },
  };
}
