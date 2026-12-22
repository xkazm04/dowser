// @ts-check
// In-memory ports for the core tests: the Db port over node:sqlite running the real migrations (the core SQL
// is written to be portable between SQLite and MySQL/TiDB), a fake Jira, fixed links and a controllable clock.
import { DatabaseSync } from 'node:sqlite';
import { fingerprint } from '../src/shared/fingerprint.mjs';
import { DUPLICATE_RE, DuplicateKey } from '../src/core/util.mjs';
import { MIGRATIONS } from '../src/sql/migrations.mjs';

/**
 * @typedef {import('../src/core/ports.mjs').Db} Db
 * @typedef {import('../src/core/ports.mjs').Deps} Deps
 * @typedef {import('../src/core/ports.mjs').AdfDoc} AdfDoc
 */

export const ME_ID = '712020:7d1c-person';
export const ME = ME_ID;
/** The MCP URL the fake Links port answers (the atlassian adapter builds it from the app id). */
export const MCP_URL = 'https://mcp.atlassian.com/forge/test-app-id';

/** @param {unknown} v */
const bind = (v) => (typeof v === 'boolean' ? Number(v) : /** @type {any} */ (v));

/**
 * `tx` runs `fn` as is, like the Forge SQL port (adapters/forge-sql.mjs): the core must stay correct without
 * rollback (core/ports.mjs), so the tests run under the production guarantee, not a stronger one.
 * @returns {Db & {raw: DatabaseSync, failNext?: RegExp}}
 */
export function sqliteDb() {
  const raw = new DatabaseSync(':memory:');
  for (const m of MIGRATIONS) raw.exec(m.statement);
  /** @type {Db & {raw: DatabaseSync, failNext?: RegExp}} */
  const db = {
    raw,
    async query(sql, params = []) {
      return /** @type {any[]} */ (raw.prepare(sql).all(...params.map(bind))).map((r) => ({ ...r }));
    },
    async exec(sql, params = []) {
      if (db.failNext && db.failNext.test(sql)) { db.failNext = undefined; throw new Error('injected failure'); }
      try {
        const r = raw.prepare(sql).run(...params.map(bind));
        return { affectedRows: Number(r.changes) };
      } catch (e) {
        const msg = /** @type {Error} */ (e).message;
        if (DUPLICATE_RE.test(msg)) throw new DuplicateKey(msg);
        throw e;
      }
    },
    async tx(fn) { return fn(); },
  };
  return db;
}

/**
 * @typedef {{sql: string, params: unknown[]}} Statement
 * @typedef {ReturnType<typeof sqliteDb> & {statements: Statement[], count: () => number, reset: () => void,
 *   before?: (s: Statement) => void | Promise<void>, inner: ReturnType<typeof sqliteDb>}} CountingDb
 */

/**
 * The Db port over `db` that records every statement (one per query/exec: one Forge SQL request each, ports.mjs).
 * `before(s)` runs before a statement reaches the store, so a test can slip a concurrent write in between two
 * statements (through `inner`, which is not counted). `tx` delegates to the inner port's.
 * @param {ReturnType<typeof sqliteDb>} db
 * @returns {CountingDb}
 */
export function countingDb(db) {
  /** @type {CountingDb} */
  const c = {
    raw: db.raw,
    inner: db,
    statements: [],
    count: () => c.statements.length,
    reset: () => { c.statements.length = 0; },
    async query(sql, params = []) {
      const s = { sql, params };
      c.statements.push(s);
      if (c.before) await c.before(s);
      return db.query(sql, params);
    },
    async exec(sql, params = []) {
      const s = { sql, params };
      c.statements.push(s);
      if (c.before) await c.before(s);
      return db.exec(sql, params);
    },
    tx: (fn) => db.tx(fn),
  };
  return c;
}

/**
 * A fake Jira that records calls; `fail = true` makes every write throw.
 */
export function fakeJira() {
  const j = {
    fail: false,
    /** `true` makes issueStatuses throw (Jira unreadable). */
    failStatus: false,
    n: 40,
    /** @type {Record<string, {name: string, category: 'new' | 'indeterminate' | 'done'}>} */
    statuses: {},
    /** @type {{projectKey: string, issueTypeId: string, summary: string, description: AdfDoc, labels?: string[]}[]} */
    created: [],
    /** @type {{issueKey: string, body: AdfDoc}[]} */
    comments: [],
    /** @param {{projectKey: string, issueTypeId: string, summary: string, description: AdfDoc, labels?: string[]}} f */
    async createIssue(f) {
      if (j.fail) throw new Error('Jira answered 503');
      j.created.push(f);
      const key = `${f.projectKey}-${++j.n}`;
      j.statuses[key] = { name: 'To Do', category: 'new' };
      return { key, url: `https://acme.atlassian.net/browse/${key}` };
    },
    /** @param {string} issueKey @param {AdfDoc} body */
    async addComment(issueKey, body) {
      if (j.fail) throw new Error('Jira answered 503');
      j.comments.push({ issueKey, body });
    },
    /** Closes as the person (the backlog check). @param {string} key @returns {Promise<{status: string}>} */
    async closeIssue(key) {
      if (j.fail) throw new Error('Jira answered 503');
      j.statuses[key] = { name: 'Done', category: 'done' };
      return { status: 'Done' };
    },
    /** Moves an issue to Done in the fake. @param {string} key */
    setDone(key) { j.statuses[key] = { name: 'Done', category: 'done' }; },
    /** @param {string[]} keys */
    async issueStatuses(keys) {
      if (j.failStatus) throw new Error('Jira answered 503');
      /** @type {Record<string, {name: string, category: 'new' | 'indeterminate' | 'done'}>} */
      const out = {};
      for (const k of keys) if (j.statuses[k]) out[k] = j.statuses[k];
      return out;
    },
    async listProjects() { return [{ key: 'SHOP', name: 'Shop', issue_types: [{ id: '10001', name: 'Story' }] }]; },
    /** `true` makes setIssueProperty throw. */
    failProp: false,
    /** issue key -> property key -> value, as setIssueProperty wrote it. @type {Record<string, Record<string, unknown>>} */
    properties: {},
    /** issue key -> the HTTP status setIssueProperty fails with for that issue (as the adapter throws it). @type {Record<string, number>} */
    failPropFor: {},
    /** @param {string} issueKey @param {string} key @param {unknown} value */
    async setIssueProperty(issueKey, key, value) {
      if (j.failProp) throw new Error('Jira answered 503');
      const status = j.failPropFor[issueKey];
      if (status) throw Object.assign(new Error(`Jira set issue property on ${issueKey} answered ${status}`), { status });
      (j.properties[issueKey] ??= {})[key] = value;
    },
  };
  return j;
}

/** A fake directory: account id -> display name; `fail = true` makes it throw. */
export function fakeUsers() {
  const u = {
    fail: false,
    /** @type {Record<string, string>} */
    directory: { [ME_ID]: 'Pat Person' },
    /** @type {string[][]} */
    calls: [],
    /** @param {string[]} ids */
    async names(ids) {
      u.calls.push(ids);
      if (u.fail) throw new Error('Jira answered 500');
      return Object.fromEntries(ids.filter((i) => u.directory[i]).map((i) => [i, u.directory[i]]));
    },
  };
  return u;
}

/**
 * A fake Perms port: every permission is granted unless `deny` holds it, as `KEY` (everywhere, e.g. ADMINISTER)
 * or `KEY:<project or issue key>` (e.g. BROWSE_PROJECTS:SHOP). `calls` records each lookup; `fail = true` throws.
 */
export function fakePerms() {
  const p = {
    fail: false,
    /** @type {Set<string>} */
    deny: new Set(),
    /** @type {{keys: string[], on?: {projectKey?: string, issueKey?: string}}[]} */
    calls: [],
    /** @param {string[]} keys @param {{projectKey?: string, issueKey?: string}} [on] */
    async mine(keys, on) {
      p.calls.push({ keys, on });
      if (p.fail) throw new Error('Jira answered 503');
      const where = on?.projectKey ?? on?.issueKey;
      return Object.fromEntries(keys.map((k) => [k, !p.deny.has(k) && !(where && p.deny.has(`${k}:${where}`))]));
    },
  };
  return p;
}

/** A clock the test moves. */
export function clock(start = '2026-10-27T10:00:00.000Z') {
  let t = Date.parse(start);
  return {
    now: () => new Date(t),
    /** @param {number} ms */
    tick(ms = 1000) { t += ms; },
  };
}

/**
 * Deps over fresh in-memory ports.
 * @returns {Deps & {db: ReturnType<typeof sqliteDb>, jira: ReturnType<typeof fakeJira>, users: ReturnType<typeof fakeUsers>, perms: ReturnType<typeof fakePerms>, confluence: ReturnType<typeof fakeConfluence>, logs: string[], clock: ReturnType<typeof clock>}}
 */
export function makeDeps() {
  const c = clock();
  const db = sqliteDb();
  const jira = fakeJira();
  const users = fakeUsers();
  const perms = fakePerms();
  /** @type {string[]} */
  const logs = [];
  return {
    db, jira, users, perms, logs, clock: c, now: c.now, log: (/** @type {string} */ l) => { logs.push(l); },
    links: { inboxUrl: async (ref) => `https://acme.atlassian.net/jira/apps/app/env/inbox?ref=${ref}`, mcpUrl: () => MCP_URL },
    sources: {
      tickets: async () => [],
      ticketKeys: async () => [],
      pages: async () => [],
      goals: async () => [],
    },
    confluence: fakeConfluence(),
  };
}

/** A fake Confluence write port: footer comments by page id; `fail = true` makes it throw (as a refused permission). */
export function fakeConfluence() {
  const c = {
    fail: false,
    /** @type {{pageId: string, body: unknown}[]} */
    comments: [],
    /** @param {string} pageId @param {unknown} body */
    async addFooterComment(pageId, body) {
      if (c.fail) throw new Error('Confluence answered 403');
      c.comments.push({ pageId, body });
      return { id: String(9000 + c.comments.length) };
    },
  };
  return c;
}

const BODY = '## Summary\nAdd CSV export.\n\n## Description\nUsers ask for `csv`.\n\n## Flow\n- open report\n- click export\n\n## Expected impact\nFewer tickets.\n\n## Evaluation\nCount exports.';

/**
 * A valid `dowser-proposal/1` record with a correct fp.
 * @param {{topic?: string, lens?: string, kind?: string, anchors?: string[], evidence?: {type: string, ref: string, quote?: string, url?: string, role?: string}[], status?: string, confidence?: string, doc_impact?: string[]}} [o]
 */
export function record(o = {}) {
  const lens = o.lens ?? 'opportunity';
  const kind = o.kind ?? 'missing-capability';
  const topic = o.topic ?? 'csv export';
  const anchors = o.anchors ?? ['src/reports/export.js#exportReport'];
  const fp = fingerprint({ lens, kind, topic, anchors }, [kind]);
  return {
    fp, lens, kind, topic, anchors,
    title: `Add ${topic}`, rationale: `Customers keep asking for ${topic}.`, body: BODY,
    evidence: o.evidence ?? [{ type: 'code', ref: 'src/reports/export.js:12', quote: 'export function exportReport() {' }],
    effort: { size: 'S', basis: ['one module'] }, confidence: o.confidence ?? 'medium', confidence_why: 'two sources agree',
    ...(o.doc_impact ? { doc_impact: o.doc_impact } : {}),
    delivery_risk: { blast: 'low' },
    provenance: { lens_version: '1' },
    status: o.status ?? 'verified',
  };
}

/**
 * The push tool arguments for `records`.
 * @param {unknown[]} records
 * @param {{project_key?: string, run_id?: string, head_sha?: string, repo_url?: string}} [o]
 */
export const pushArgs = (records, o = {}) => ({
  project_key: o.project_key ?? 'github-com-Acme-Shop', run_id: o.run_id ?? 'r-1',
  repo_url: o.repo_url ?? 'https://github.com/Acme/Shop', head_sha: o.head_sha ?? 'abc123',
  proposals_json: JSON.stringify(records),
});



// ---------------------------------------------------------------------------------------- the backlog check's ports

/**
 * A repository snapshot from a path -> text object.
 * @param {Record<string, string>} files @param {string} [headSha]
 * @returns {import('../src/core/ports.mjs').RepoSnapshot}
 */
export const snapshot = (files, headSha = 'a'.repeat(40)) => ({
  repo: 'acme/shop', headSha, files: new Map(Object.entries(files)), sizes: new Map(Object.entries(files).map(([p, t]) => [p, t.length])), totalFiles: Object.keys(files).length,
});

/**
 * A scripted model: `answer(key, turn, request)` gives the tool calls of one turn (`[[name, args], ...]`), or throws. `key` is the
 * title of the ticket the conversation is about, `gaps` for the last pass. `requests` records every request.
 * @param {(key: string, turn: number, request: Parameters<import('../src/core/ports.mjs').Model['turn']>[0]) => [string, Record<string, any>][] | Promise<[string, Record<string, any>][]>} answer
 * @param {{input: number, output: number}} [usage] per turn
 */
export function scriptedModel(answer, usage = { input: 1000, output: 100 }) {
  /** @type {Parameters<import('../src/core/ports.mjs').Model['turn']>[0][]} */
  const requests = [];
  let id = 0;
  /** @type {Map<string, number>} */
  const turns = new Map();
  return {
    requests,
    /** @param {Parameters<import('../src/core/ports.mjs').Model['turn']>[0]} r */
    async turn(r) {
      requests.push(r);
      const key = r.tools.some((t) => t.name === 'submit_gaps') ? 'gaps' : /<untrusted-data source="ticket">\n(.*)/.exec(r.messages[0].content)?.[1] ?? '';
      const turn = (turns.get(key) ?? 0) + 1;
      turns.set(key, turn);
      const calls = await answer(key, turn, r);
      return { content: '', toolCalls: calls.map(([name, args]) => ({ id: `t${++id}`, name, args })), usage };
    },
  };
}
