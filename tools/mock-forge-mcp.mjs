#!/usr/bin/env node
// @ts-check
// mock-forge-mcp - a zero-dependency stdio MCP server that stands in for Dowser's Forge app (rovo:mcp), so the
// skill and its scripts are testable end to end without a Jira site. It implements the thirteen tools of
// docs/contracts/forge-mcp-2.md (every dowser_* tool of forge/manifest.yml: sources_tickets, sources_pages,
// sources_goals, proposals_push, verdicts_pull, memory_pull, work_list, work_get, work_report, areas_push,
// reflect_sync, direction_get, verdicts_record) over an in-memory backend, plus six test-only tools: `mock_delegate`
// switches a project's delegated triage on or off (a person's Settings switch in Forge, which no real tool reaches,
// so `dowser_verdicts_record` is refused until it runs), `mock_decide` simulates a
// person's verdict in the inbox, `mock_inbox` reads an inbox item back (its status, whether it reopened, and the
// scan-finding/1 score, band, mvp and pretriaged_by it was pushed with), `mock_decide_rule` simulates a person
// accepting or declining an offered rule in Forge, `mock_outcome` simulates a person rating an accepted item's
// built result, and `mock_trust` reads back the trust the last reflect sync stored.
//
// `dowser_reflect_sync` {project_key, rules_json?, trust_json?, deliveries_json?, outcomes_since?}: a project with no
// inbox is `unknown-project`; deliveries_json (the skill's re-check of accepted cards, {fp, state:
// present|partly|resolved, ...}) is kept whole; trust_json (the skill's per-slice trust {slices, events}, at most
// 200 slices and 50 events) is checked and stored whole; rules_json (absent or blank = no offers; a JSON array of at most 50 RuleOffer
// {id, lens, text, titles?(<=10), offered_at}) is upserted - a new id is stored `offered`, an `offered` one takes
// the new text and titles, a decided one is never reverted - and the reply is {rules, outcomes}: every rule a
// person decided (RuleDecision) and the newest 200 outcomes (oldest first). Idempotent both ways.
// retired_json (rules a person retired locally, {id, retired_by: human:<name>, retired_at, note?}) is a CAS accepted ->
// retired per rule, answered under `retired` as retired | present | conflict (with current) | refused, as in Forge.
//
// `dowser_direction_get` {project_key, lens?}: the lens direction a team set in Settings, from the seed's
// `directions` - {lenses: {[lens]: {focus?, exclude?, notes?, spaces?}}}; `lens` (one id, or `all`) narrows it.
// A project with neither items nor a seeded direction is `unknown-project`, as in Forge.
//
// forge-mcp-2 semantics mirrored here: tool inputs are scalar (array inputs arrive as `*_json` strings, as a
// rovo:mcp tool requires); a push files the proposal as an inbox item `DW-<n>` (`external_ref`) and creates no
// Jira issue; an `accepted` decision fabricates the Jira issue (`issue_ref` MOCK-<n>, `issue_url`) and the
// verdict carries it. A re-push unites evidence by evidence key (skill/scripts/lib/fingerprint.mjs evidenceKey)
// and reopens a snoozed item on any new key, a rejected one under the store's resurfacing rule
// (skill/scripts/lib/model.mjs resurfaces); an accepted or merged item only gains evidence. The project key
// `dowser-sample` is reserved for Forge's sample inbox: push, areas, reflect sync and direction get refuse it
// with `bad-input`, as Forge does.
//
// Framing copied from bp's apps/mcp/bp-mcp.mjs: JSON-RPC 2.0 over newline-delimited stdin/stdout, Node builtins
// only (no SDK); stdout carries protocol only, logs go to stderr. Methods: initialize (echoes the client's
// protocolVersion), notifications/initialized, ping, tools/list, tools/call. A tool result carries the JSON both as
// `structuredContent` and as one text content item; a bad call is `isError: true` with `{error, message}`.
//
//   node tools/mock-forge-mcp.mjs [--seed <file>] [--state <file>]
//     --seed   JSON {tickets?: [...], pages?: [...], goals?: [...], merge_existing?: {<fp>: <external_ref>},
//              directions?: {<project_key>: {lenses: {[lens]: LensDirection}}}}
//              (source items in the contract's item shapes; `space` on a page and `status` on a goal are matched
//              by the tools' filters). Read once at start when there is no state file yet.
//     --state  JSON file the whole backend is loaded from (if it exists) and saved to after every tool call, so
//              a second process sees the first one's items and verdicts.
//
// Exit codes: 0 stdin closed, 2 bad arguments, 3 a seed/state file is unreadable.
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { evidenceKey, fingerprint } from '../skill/scripts/lib/fingerprint.mjs';
import { LENSES, STORE_OWNED, resurfaces, validateCandidate } from '../skill/scripts/lib/model.mjs';

/**
 * @typedef {Record<string, any>} Obj
 * @typedef {{ref: string, title: string, url: string, body: string, created_at?: string, updated_at?: string, labels?: string[], components?: string[], status?: string, space?: string}} SourceItem
 * @typedef {{type: string, key: string}} EvidenceId
 * @typedef {{refs: number, types: string[]}} Snapshot
 * @typedef {{fp: string, external_ref: string, external_url: string, record: Obj, evidence: EvidenceId[], pushes: number,
 *   run_ids: string[], status: string, reopened?: boolean, decided_snapshot?: Snapshot, issue_ref?: string, issue_url?: string,
 *   repo_url?: string, head_sha?: string, snooze_until?: string, work?: Obj[], labels?: string[], ask?: string, asked_at?: string,
 *   answer?: Obj}} Item  `ask` = the open question of an ask (Ask for proof), `answer` = the work report that answered it; `labels` = its Jira issue's
 * @typedef {{seq: number, fp: string, status: string, reason?: string, note?: string, merged_into?: string, decided_by: string,
 *   decided_at: string, external_ref: string, issue_ref?: string, issue_url?: string, snooze_until?: string, ask?: string}} Verdict
 * @typedef {{path: string, files: number, churn_90d: number, authors_90d?: number, last_change?: string}} Area
 * @typedef {{id: string, lens: string, kind?: string, text: string, titles?: string[], until?: string, match?: Obj, offered_at: string,
 * state: 'offered' | 'accepted' | 'declined' | 'retired', decided_by?: string, decided_at?: string}} RuleRecord  kind: exclude | later | focus
 * (absent = exclude); until only on later; match = {lens, tokens}, the cards the rule holds
 * @typedef {{ref: string, fp: string, rating: string, note?: string, issue_ref: string, decided_by: string, recorded_at: string}} OutcomeRecord
 * @typedef {{items: Record<string, Item>, verdicts: Verdict[], areas: Area[], areas_run_id?: string,
 *   rules?: Record<string, RuleRecord>, outcomes?: OutcomeRecord[], fates?: Obj[], trust?: Obj, deliveries?: unknown[],
 *   delegation?: {until: string, accepts: number, rejects: number}}} Project
 * @typedef {{
 *   tickets: SourceItem[], pages: SourceItem[], goals: SourceItem[], merge_existing: Record<string, string>,
 *   projects: Record<string, Project>, next_item: number, next_issue: number, next_seq: number,
 *   directions: Record<string, {lenses: Record<string, Obj>}>
 * }} Backend
 */

const SERVER = { name: 'dowser-forge-mock', version: '2' };
const INBOX_URL = 'https://mock-forge.example/jira/apps/dowser/inbox/';
const JIRA_URL = 'https://mock-forge.example/browse/';
/** forge-mcp-2 caps: records per push, areas per areas push, parsed size of a `*_json` input. */
const PUSH_MAX = 50;
const AREAS_MAX = 200;
const JSON_MAX = 4 * 1024 * 1024;
const RULES_MAX = 50;
const TITLES_MAX = 10;
/** A rule's kinds (Forge types.mjs RULE_KINDS; absent = exclude). */
const RULE_KINDS = ['exclude', 'later', 'focus'];
const OUTCOMES_MAX = 200;
/** Decided items per memory page (forge/src/core/memory.mjs MEMORY_PAGE). */
const MEMORY_PAGE = 50;
/** trust_json caps (forge/src/core/types.mjs TRUST_SLICES_MAX, TRUST_EVENTS_MAX). */
const TRUST_SLICES_MAX = 200;
const TRUST_EVENTS_MAX = 50;
/** Keys a push drops before validating, as Forge's push.mjs DROP: the store's own fields and the Jira issue. */
const PUSH_DROP = [...STORE_OWNED, 'issue_ref', 'issue_url'];
const RATINGS = ['right', 'partly', 'wrong'];
/** @type {readonly string[]} */
const LENS_IDS = LENSES;
const log = (/** @type {unknown[]} */ ...a) => console.error('[mock-forge]', ...a);

/** @returns {Backend} */
export const emptyBackend = () => ({ tickets: [], pages: [], goals: [], merge_existing: {}, projects: {}, next_item: 1, next_issue: 1, next_seq: 1, directions: {} });

/**
 * @param {Obj} seed
 * @returns {Backend}
 */
export function seeded(seed) {
  const b = emptyBackend();
  for (const k of /** @type {const} */ (['tickets', 'pages', 'goals'])) if (Array.isArray(seed[k])) b[k] = seed[k];
  if (seed.merge_existing && typeof seed.merge_existing === 'object') b.merge_existing = seed.merge_existing;
  if (isObj(seed.directions)) b.directions = seed.directions;
  return b;
}

// Input schemas are scalar only (string / integer), as a Forge rovo:mcp tool requires.
const S = { type: 'string' };
const I = { type: 'integer', minimum: 1 };
/** Tool definitions (input schemas match docs/contracts/forge-mcp-2.md). */
export const TOOLS = [
  { name: 'dowser_sources_tickets', description: 'Search Jira tickets. Returns {items:[{ref,title,url,body,created_at,labels?}]}.',
    inputSchema: { type: 'object', properties: { query: S, since: S, limit: I }, required: ['query', 'limit'], additionalProperties: false } },
  { name: 'dowser_sources_pages', description: 'Search Confluence pages. Returns {items:[{ref,title,url,body,updated_at}]}.',
    inputSchema: { type: 'object', properties: { query: S, space: S }, required: ['query'], additionalProperties: false } },
  { name: 'dowser_sources_goals', description: 'List the team goals (TWG). Returns {items:[{ref,title,url,body,status?}]}.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'dowser_proposals_push', description: 'File dowser-proposal/2 (or /1) records (proposals_json, a JSON array of at most 50) in the Dowser inbox; idempotent on (project_key, fp). Returns {results:[{fp,result,external_ref?,external_url?,why?}]}.',
    inputSchema: { type: 'object', properties: { project_key: S, run_id: S, proposals_json: S, repo_url: S, head_sha: S, lens_kinds_json: S }, required: ['project_key', 'run_id', 'proposals_json'], additionalProperties: false } },
  { name: 'dowser_verdicts_pull', description: 'Verdicts decided in the inbox since the cursor. Returns {verdicts:[...], cursor}.',
    inputSchema: { type: 'object', properties: { project_key: S, cursor: S }, required: ['project_key'], additionalProperties: false } },
  { name: 'dowser_memory_pull', description: 'The inbox as the team memory: decided items (accepted, rejected, snoozed, merged) with their records and decisions, oldest first, 50 per page; the rules decided in Jira on the first page. after = "0" for the first page, then the cursor. Returns {items:[...], cursor, more?, rules?}.',
    inputSchema: { type: 'object', properties: { project_key: S, after: S, fps: S }, required: ['project_key', 'after'], additionalProperties: false } },
  { name: 'dowser_work_list', description: 'The accepted items, oldest decision first, with their Jira issue and latest work status (queue open | all); queue questions = the asks (Ask for proof) no report has answered, each {ref,fp,title,lens,status,question,falsified_if?,asked_at}. Returns {items:[{ref,fp,title,lens,issue_ref,issue_url,work_status?}], more?}.',
    inputSchema: { type: 'object', properties: { project_key: S, queue: S }, required: ['project_key', 'queue'], additionalProperties: false } },
  { name: 'dowser_work_get', description: 'One accepted item brief: {card, issue_ref, issue_url, done_when?}; for an ask, {card, question, falsified_if?, asked_at, answered?}.',
    inputSchema: { type: 'object', properties: { ref: S }, required: ['ref'], additionalProperties: false } },
  { name: 'dowser_work_report', description: 'Record progress on an accepted item (status started|pr_open|done|blocked, note?, url? https) and comment it on the Jira issue; on an ask, answer it (status done = checked | blocked = cannot check locally, note required), which reopens the snoozed item. Returns {report, reopened?}.',
    inputSchema: { type: 'object', properties: { ref: S, status: S, note: S, url: S }, required: ['ref', 'status'], additionalProperties: false } },
  { name: 'dowser_areas_push', description: 'Replace the project\'s area stats (areas_json, a JSON array of at most 200 {path,files,churn_90d,authors_90d?,last_change?}). Returns {stored}.',
    inputSchema: { type: 'object', properties: { project_key: S, run_id: S, areas_json: S }, required: ['project_key', 'run_id', 'areas_json'], additionalProperties: false } },
  { name: 'dowser_reflect_sync', description: 'Offer rules (rules_json, a JSON array of at most 50 {id,lens,kind?,text,titles?,until?,offered_at}; kind exclude|later|focus, until YYYY-MM-DD only on later), retire rules a person retired locally (retired_json, at most 50 {id,retired_by: human:<name>,retired_at,note?}; answered under retired[] as retired|present|conflict|refused) and read back every rule a person decided plus the newest 200 outcomes (with outcomes_since, an ISO time: the oldest 200 at or after it, and outcomes_more when more follow). Idempotent. Returns {rules:[{id,lens,kind,state,text,until?,decided_by,decided_at}], outcomes:[{ref,fp,rating,note?,issue_ref,decided_by,recorded_at}], outcomes_more?}.',
    inputSchema: { type: 'object', properties: { project_key: S, rules_json: S, trust_json: S, outcomes_since: S, deliveries_json: S, decided_json: S, retired_json: S, fates_since: S }, required: ['project_key'], additionalProperties: false } },
  { name: 'dowser_direction_get', description: 'What the team set in Settings for each lens of this inbox (lens = one lens id, or all). Returns {lenses:{[lens]:{focus?,exclude?,notes?,spaces?}}}.',
    inputSchema: { type: 'object', properties: { project_key: S, lens: S }, required: ['project_key'], additionalProperties: false } },
  { name: 'dowser_verdicts_record', description: 'Record verdicts as the inbox\'s delegate (delegate:temper) while a person has switched on delegated triage in Settings, within its daily caps (verdicts_json, a JSON array of at most 50 {ref, verdict: accept|reject|snooze|merge, reason?, note?, into?, until?}). Returns {results:[{ref,result: recorded|refused,why?,issue_ref?}], more?}.',
    inputSchema: { type: 'object', properties: { project_key: S, verdicts_json: S }, required: ['project_key', 'verdicts_json'], additionalProperties: false } },
  { name: 'mock_delegate', description: 'TEST ONLY: a person switching delegated triage on in Forge Settings (until YYYY-MM-DD, accepts_per_day, rejects_per_day), or off (until ""). No real tool can do this.',
    inputSchema: { type: 'object', properties: { project_key: S, until: S, accepts_per_day: { type: 'integer', minimum: 0 }, rejects_per_day: { type: 'integer', minimum: 0 } }, required: ['project_key', 'until'], additionalProperties: false } },
  { name: 'mock_decide', description: 'TEST ONLY: simulate a person\'s verdict in the inbox on a pushed fp (status accepted|rejected|merged|snoozed; snooze_until = YYYY-MM-DD with snoozed, a past date allowed so tests reach the skill\'s wake path; ask = "true" with snoozed and a note makes it an ask, the note its question).',
    inputSchema: { type: 'object', properties: { fp: S, status: S, reason: S, note: S, merged_into: S, decided_by: S, project_key: S, snooze_until: S, ask: S }, required: ['fp', 'status'], additionalProperties: false } },
  { name: 'mock_decide_rule', description: 'TEST ONLY: simulate a person accepting or declining an offered rule in Forge, or retiring an accepted one (state accepted|declined|retired, text = the edited wording).',
    inputSchema: { type: 'object', properties: { project_key: S, id: S, state: S, text: S, decided_by: S }, required: ['project_key', 'id', 'state'], additionalProperties: false } },
  { name: 'mock_fate', description: 'TEST ONLY: simulate Jira closing an accepted item issue without doing it (fate abandoned, status Wont Do) or a delivered card recurring (fate recurred). Returns {fate}.',
    inputSchema: { type: 'object', properties: { ref: S, fate: S, status: S, project_key: S }, required: ['ref', 'fate'], additionalProperties: false } },
  { name: 'mock_outcome', description: 'TEST ONLY: simulate a person rating the built result of an accepted item (ref = its inbox ref DW-n; rating right|partly|wrong).',
    inputSchema: { type: 'object', properties: { ref: S, rating: S, note: S, project_key: S, decided_by: S }, required: ['ref', 'rating'], additionalProperties: false } },
  { name: 'mock_inbox', description: 'TEST ONLY: read one inbox item back. Returns {item:{fp,external_ref,status,reopened?,evidence,pushes,issue_ref?,issue_url?,score?,band?,mvp?,pretriaged_by?}}.',
    inputSchema: { type: 'object', properties: { fp: S, project_key: S }, required: ['fp'], additionalProperties: false } },
  { name: 'mock_trust', description: 'TEST ONLY: read back the trust the last dowser_reflect_sync stored (trust_json). Returns {trust?:{slices,events}}.',
    inputSchema: { type: 'object', properties: { project_key: S }, required: ['project_key'], additionalProperties: false } },
];

/** A tool-level error (becomes `isError: true`). */
class ToolError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.code = code; }
}

/** @param {unknown} v */
const str = (v) => typeof v === 'string' && v.trim().length > 0;
/** @param {unknown} v @returns {v is Obj} */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {Obj} o @returns {Obj} */
const omitAbsent = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

/**
 * Query terms: `a OR b`, quotes dropped, lowercased; an empty query matches everything.
 * @param {string} q
 * @returns {string[]}
 */
const terms = (q) => q.replace(/["']/g, ' ').split(/\s+OR\s+|\s+/).map((t) => t.trim().toLowerCase()).filter((t) => t && t !== 'or');

/**
 * @param {SourceItem} it
 * @param {string[]} ts
 */
const matches = (it, ts) => ts.length === 0 || ts.some((t) => `${it.title}\n${it.body}`.toLowerCase().includes(t));

/**
 * @param {Backend} b
 * @param {string} key
 * @returns {Project}
 */
const project = (b, key) => {
  const p = (b.projects[key] ??= { items: {}, verdicts: [], areas: [] });
  p.items ??= {};
  p.areas ??= [];
  p.rules ??= {};
  p.outcomes ??= [];
  p.fates ??= [];
  return p;
};

/**
 * Parses a `*_json` string input into an array, or throws `bad-input`.
 * @param {unknown} v
 * @param {string} name
 * @param {number} max
 * @returns {unknown[]}
 */
function jsonArray(v, name, max) {
  if (typeof v !== 'string') throw new ToolError('bad-input', `${name} is a string holding a JSON array`);
  if (Buffer.byteLength(v, 'utf8') > JSON_MAX) throw new ToolError('bad-input', `${name} is larger than 4 MB`);
  /** @type {unknown} */
  let doc;
  try { doc = JSON.parse(v); } catch (e) { throw new ToolError('bad-input', `${name} does not parse as JSON (${/** @type {Error} */ (e).message})`); }
  if (!Array.isArray(doc)) throw new ToolError('bad-input', `${name} must hold a JSON array`);
  if (doc.length > max) throw new ToolError('bad-input', `${name} holds ${doc.length} items; at most ${max}`);
  return doc;
}

/**
 * The optional `lens_kinds_json` push input: `{<lens>: [<kind>, ...]}`, or undefined when absent. Any other shape
 * throws `bad-input` (Forge push.mjs parseLensKinds).
 * @param {unknown} v
 * @returns {Record<string, string[]> | undefined}
 */
function lensKindsOf(v) {
  if (v === undefined || v === '') return undefined;
  const shape = 'lens_kinds_json must be a JSON object of lens -> non-empty array of kind names, as a string';
  if (typeof v !== 'string') throw new ToolError('bad-input', shape);
  /** @type {unknown} */
  let doc;
  try { doc = JSON.parse(v); } catch (e) { throw new ToolError('bad-input', `lens_kinds_json is not valid JSON (${/** @type {Error} */ (e).message})`); }
  if (!isObj(doc) || Object.keys(doc).length === 0) throw new ToolError('bad-input', shape);
  for (const [lens, kinds] of Object.entries(doc)) {
    if (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every(str)) throw new ToolError('bad-input', `lens_kinds_json.${lens}: a non-empty array of kind names`);
  }
  return /** @type {Record<string, string[]>} */ (doc);
}

/**
 * The evidence snapshot of an item: distinct evidence keys and the sorted evidence types.
 * @param {EvidenceId[]} ev
 * @returns {Snapshot}
 */
const snapshot = (ev) => ({ refs: ev.length, types: [...new Set(ev.map((e) => e.type))].sort() });

/**
 * Unites `record.evidence` into the item's evidence by evidence key. Returns the number of new keys.
 * @param {Item} item
 * @param {Obj} record
 * @returns {number}
 */
function uniteEvidence(item, record) {
  let added = 0;
  for (const e of /** @type {Obj[]} */ (record.evidence)) {
    if (!isObj(e) || !str(e.type) || !str(e.ref)) continue;
    const key = evidenceKey(/** @type {{type: string, ref: string, quote?: string}} */ (e)).key;
    if (item.evidence.some((x) => x.type === e.type && x.key === key)) continue;
    item.evidence.push({ type: e.type, key });
    added++;
  }
  return added;
}

/**
 * Validates one `areas_json` element per the contract table, or throws `bad-input`.
 * @param {unknown} raw
 * @param {number} i
 * @returns {Area}
 */
function checkArea(raw, i) {
  const at = `areas_json[${i}]`;
  if (!isObj(raw)) throw new ToolError('bad-input', `${at} is an object`);
  const extra = Object.keys(raw).find((k) => !['path', 'files', 'churn_90d', 'authors_90d', 'last_change'].includes(k));
  if (extra) throw new ToolError('bad-input', `${at}: unknown field ${extra}`);
  const { path, files, churn_90d: churn, authors_90d: authors, last_change: last } = raw;
  if (typeof path !== 'string' || !/^[^/\\]+(\/[^/\\]+)?$/.test(path) || path === '.' || path === '..' || /(^|\/)\.\.?$/.test(path)) {
    throw new ToolError('bad-input', `${at}.path is a repo-relative directory at most two levels deep, forward slashes, no trailing slash`);
  }
  if (!Number.isInteger(files) || files < 1) throw new ToolError('bad-input', `${at}.files is an integer >= 1`);
  if (!Number.isInteger(churn) || churn < 0) throw new ToolError('bad-input', `${at}.churn_90d is an integer >= 0`);
  if (authors !== undefined) {
    if (churn === 0) throw new ToolError('bad-input', `${at}.authors_90d is omitted when churn_90d is 0`);
    if (!Number.isInteger(authors) || authors < 1) throw new ToolError('bad-input', `${at}.authors_90d is an integer >= 1`);
  }
  if (last !== undefined && (typeof last !== 'string' || Number.isNaN(Date.parse(last)))) throw new ToolError('bad-input', `${at}.last_change is an ISO timestamp`);
  return /** @type {Area} */ (omitAbsent({ path, files, churn_90d: churn, authors_90d: authors, last_change: last }));
}

/** `dowser_sources_tickets`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserSourcesTickets(b, args) {
  if (typeof args.query !== 'string') throw new ToolError('bad-input', 'query is required');
  if (!Number.isInteger(args.limit) || args.limit < 1) throw new ToolError('bad-input', 'limit is an integer >= 1');
  const ts = terms(args.query);
  const items = b.tickets
    .filter((t) => matches(t, ts) && (!str(args.since) || String(t.created_at ?? '') >= args.since))
    .slice(0, args.limit)
    .map((t) => omitAbsent({ ref: t.ref, title: t.title, url: t.url, body: t.body, created_at: t.created_at, labels: t.labels, components: t.components }));
  return { items };
}

/** `dowser_sources_pages`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserSourcesPages(b, args) {
  if (typeof args.query !== 'string') throw new ToolError('bad-input', 'query is required');
  const ts = terms(args.query);
  const items = b.pages
    .filter((p) => matches(p, ts) && (!str(args.space) || p.space === args.space))
    .map((p) => omitAbsent({ ref: p.ref, title: p.title, url: p.url, body: p.body, updated_at: p.updated_at }));
  return { items };
}

/** `dowser_sources_goals`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserSourcesGoals(b, args) {
  return { items: b.goals.map((g) => omitAbsent({ ref: g.ref, title: g.title, url: g.url, body: g.body, status: g.status })) };
}

/** `dowser_proposals_push`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserProposalsPush(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  if (!str(args.run_id)) throw new ToolError('bad-input', 'run_id is required');
  for (const k of ['repo_url', 'head_sha']) if (args[k] !== undefined && !str(args[k])) throw new ToolError('bad-input', `${k} is a non-empty string (omit it when absent)`);
  const records = jsonArray(args.proposals_json, 'proposals_json', PUSH_MAX);
  const lensKinds = lensKindsOf(args.lens_kinds_json);
  const p = project(b, args.project_key);
  const results = records.map((raw) => {
    const r = isObj(raw) ? raw : {};
    if (!str(r.fp)) return { fp: '', result: 'refused', why: 'missing fp' };
    if (!str(r.title) || !Array.isArray(r.evidence) || r.evidence.length === 0) return { fp: r.fp, result: 'refused', why: 'not a dowser-proposal/1 record (title and evidence are required)' };
    if (r.status !== 'verified' && r.status !== 'pushed') return { fp: r.fp, result: 'refused', why: `only verified or pushed records are filed, not ${String(r.status)}` };
    // the record checks Forge runs (push.mjs checkRecord): the wire schema, then the fp from the identity
    const cand = Object.fromEntries(Object.entries(r).filter(([k]) => !PUSH_DROP.includes(k)));
    const v = validateCandidate(cand, { wire: true });
    if (!v.ok) return { fp: r.fp, result: 'refused', why: `invalid record: ${v.why}` };
    // kind-in-lens, as Forge checks it (push.mjs checkRecord): only when the push carries lens_kinds_json
    if (lensKinds && !Object.hasOwn(lensKinds, String(r.lens))) return { fp: r.fp, result: 'refused', why: `the push declares no kinds for lens ${String(r.lens)} (lens_kinds_json)` };
    if (lensKinds && !lensKinds[String(r.lens)].includes(String(r.kind))) {
      return { fp: r.fp, result: 'refused', why: `kind ${JSON.stringify(r.kind)} is not one of ${String(r.lens)}'s kinds (${lensKinds[String(r.lens)].join(',')})` };
    }
    /** @type {string} */
    let fp;
    try { fp = fingerprint({ lens: r.lens, kind: r.kind, topic: r.topic, anchors: r.anchors }, lensKinds ? lensKinds[String(r.lens)] : [String(r.kind)]); } catch (e) {
      return { fp: r.fp, result: 'refused', why: `fingerprint: ${/** @type {Error} */ (e).message}` };
    }
    if (fp !== r.fp) return { fp: r.fp, result: 'refused', why: `fp ${r.fp} does not match its identity (lens, kind, topic, anchors hash to ${fp})` };
    const existing = p.items[r.fp];
    if (existing) {
      existing.record = r;
      existing.pushes++;
      if (!existing.run_ids.includes(args.run_id)) existing.run_ids.push(args.run_id);
      if (str(args.repo_url)) existing.repo_url = args.repo_url;
      if (str(args.head_sha)) existing.head_sha = args.head_sha;
      const before = snapshot(existing.evidence);
      const grew = uniteEvidence(existing, r) > 0;
      // reopen on growth: snoozed on any new key; rejected only under the store's resurfacing rule
      // a dated snooze whose day has come reopens on the skill's re-push, as Forge does (push.mjs updateOne, DW-42)
      const due = existing.status === 'snoozed' && existing.snooze_until !== undefined
        && existing.snooze_until <= new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
      if ((grew || due) && existing.status === 'snoozed') { existing.status = 'open'; existing.reopened = true; delete existing.snooze_until; }
      if (grew && existing.status === 'rejected' && resurfaces('rejected', existing.decided_snapshot ?? before, snapshot(existing.evidence)).resurface) {
        existing.status = 'open';
        existing.reopened = true;
      }
      return { fp: r.fp, result: 'updated', external_ref: existing.external_ref, external_url: existing.external_url };
    }
    const into = b.merge_existing[r.fp];
    if (into) return { fp: r.fp, result: 'merged-existing', external_ref: into, external_url: INBOX_URL + into };
    const ref = `DW-${b.next_item++}`;
    /** @type {Item} */
    const item = /** @type {Item} */ (omitAbsent({
      fp: r.fp, external_ref: ref, external_url: INBOX_URL + ref, record: r, evidence: [], pushes: 1, run_ids: [args.run_id],
      status: 'open', repo_url: str(args.repo_url) ? args.repo_url : undefined, head_sha: str(args.head_sha) ? args.head_sha : undefined,
    }));
    uniteEvidence(item, r);
    p.items[r.fp] = item;
    return { fp: r.fp, result: 'created', external_ref: ref, external_url: INBOX_URL + ref };
  });
  return { results };
}

/** One decided item as memory: its record and its latest verdict. @param {Project} p @param {Item} it @returns {Obj} */
function memoryItem(p, it) {
  const v = [...p.verdicts].reverse().find((x) => x.fp === it.fp);
  const { status: _pushed, snooze_until: _su, ...rec } = it.record;
  return omitAbsent({ ...rec, fp: it.fp, external_ref: it.external_ref, status: it.status, reason: v?.reason, note: v?.note,
    merged_into: v?.merged_into, decided_by: v?.decided_by, decided_at: v?.decided_at, issue_ref: it.issue_ref, issue_url: it.issue_url,
    snooze_until: it.status === 'snoozed' ? it.snooze_until : undefined });
}

/** `dowser_memory_pull` (Forge core/memory.mjs). The cursor is the item's position in push order. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserMemoryPull(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  if (str(args.fps)) {
    // as Forge (memory.mjs byFps, C2): exactly the named decided items, no rules, the cursor echoed
    const fps = [...new Set(String(args.fps).split(',').map((s) => s.trim()).filter(Boolean))];
    if (fps.length > MEMORY_PAGE || !fps.every((f) => /^[0-9a-f]{16}$/.test(f))) throw new ToolError('bad-input', `fps is a comma-separated list of 1-${MEMORY_PAGE} 16-hex fingerprints`);
    if (!b.projects[args.project_key]) throw new ToolError('unknown-project', `no inbox for project ${args.project_key}; push proposals first`);
    const pf = project(b, args.project_key);
    const picked = Object.values(pf.items).filter((it) => fps.includes(it.fp) && ['accepted', 'rejected', 'snoozed', 'merged'].includes(it.status));
    return { items: picked.map((it) => memoryItem(pf, it)), cursor: str(args.after) ? String(args.after) : '0' };
  }
  if (typeof args.after !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(args.after)) throw new ToolError('bad-cursor', 'after was not issued by this server; send "0" for the first page');
  if (!b.projects[args.project_key]) throw new ToolError('unknown-project', `no inbox for project ${args.project_key}; push proposals first`);
  const p = project(b, args.project_key);
  const after = Number(args.after);
  const decided = Object.values(p.items).map((it, i) => ({ it, pos: i + 1 }))
    .filter(({ it, pos }) => pos > after && ['accepted', 'rejected', 'snoozed', 'merged'].includes(it.status));
  const page = decided.slice(0, MEMORY_PAGE);
  const items = page.map(({ it }) => memoryItem(p, it));
  /** @type {Obj} */
  const out = { items, cursor: page.length ? String(page[page.length - 1].pos) : args.after };
  if (decided.length > MEMORY_PAGE) out.more = true;
  if (after === 0) {
    out.rules = Object.values(/** @type {Record<string, RuleRecord>} */ (p.rules)).filter((r) => r.state !== 'offered')
      .sort((x, y) => String(x.decided_at).localeCompare(String(y.decided_at)) || x.id.localeCompare(y.id))
      .map((r) => omitAbsent({ id: r.id, lens: r.lens, kind: r.kind ?? 'exclude', state: r.state, text: r.text, until: r.until, match: r.match, offered_at: r.offered_at,
        decided_by: r.decided_by, decided_at: r.decided_at }));
  }
  return out;
}

/** The item `ref` names when it carries an ask (snoozed as one, or reopened since), else undefined. @param {Backend} b @param {unknown} ref */
function askedWork(b, ref) {
  if (!str(ref)) return undefined;
  for (const p of Object.values(b.projects)) {
    const it = Object.values(p.items ?? {}).find((x) => x.external_ref === ref || x.fp === ref);
    if (it) return it.ask && (it.status === 'snoozed' || it.status === 'open') ? it : undefined;
  }
  return undefined;
}

/** The "Falsified if:" line of a card body's Evaluation section, or undefined (Forge core/work.mjs falsifierOf). @param {unknown} body */
function falsifierOf(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+Evaluation\s*$/i.test(l));
  if (at < 0) return undefined;
  for (const l of lines.slice(at + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^\s*(?:[-*]\s+)?(?:\*\*)?falsified if(?:\*\*)?\s*:(?:\*\*)?\s*(.+?)\s*$/i.exec(l);
    if (m) return m[1];
  }
  return undefined;
}

/** The accepted item `ref` (DW ref or fp) in any inbox, or bad-input. @param {Backend} b @param {unknown} ref */
function acceptedWork(b, ref) {
  if (!str(ref)) throw new ToolError('bad-input', 'ref is required');
  for (const p of Object.values(b.projects)) {
    const it = Object.values(p.items ?? {}).find((x) => x.external_ref === ref || x.fp === ref);
    if (!it) continue;
    if (it.status !== 'accepted' || !it.issue_ref) throw new ToolError('bad-input', `${it.external_ref} is ${it.status}, not accepted work`);
    return it;
  }
  throw new ToolError('bad-input', `no Dowser proposal ${String(ref)}`);
}

/** `dowser_work_list` (Forge core/work.mjs; the mock has no delivery events, so open = all). @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserWorkList(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  if (args.queue !== 'open' && args.queue !== 'all' && args.queue !== 'questions') throw new ToolError('bad-input', 'queue is open, all or questions');
  if (!b.projects[args.project_key]) throw new ToolError('unknown-project', `no inbox for project ${args.project_key}; push proposals first`);
  if (args.queue === 'questions') {
    // the asks no report has answered: snoozed as one, or reopened by unrelated growth before an answer (Forge core/work.mjs)
    const asks = Object.values(project(b, args.project_key).items).filter((it) => it.ask && !it.answer && (it.status === 'snoozed' || it.status === 'open'))
      .sort((x, y) => String(x.asked_at).localeCompare(String(y.asked_at)))
      .map((it) => omitAbsent({ ref: it.external_ref, fp: it.fp, title: it.record.title, lens: it.record.lens, status: it.status, question: it.ask,
        falsified_if: falsifierOf(it.record.body), asked_at: it.asked_at }));
    return { items: asks };
  }
  const items = Object.values(project(b, args.project_key).items).filter((it) => it.status === 'accepted')
    .map((it) => omitAbsent({ ref: it.external_ref, fp: it.fp, title: it.record.title, lens: it.record.lens, issue_ref: it.issue_ref, issue_url: it.issue_url,
      work_status: (it.work ?? []).at(-1)?.status }));
  return { items };
}

/** `dowser_work_get`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserWorkGet(b, args) {
  const asked = askedWork(b, args.ref);
  if (asked) {
    return omitAbsent({ card: { ...asked.record, ref: asked.external_ref, status: asked.status }, question: asked.ask, falsified_if: falsifierOf(asked.record.body),
      asked_at: asked.asked_at, answered: asked.answer ? omitAbsent({ status: asked.answer.status, note: asked.answer.note, at: asked.answer.at }) : undefined });
  }
  const it = acceptedWork(b, args.ref);
  const done = (/** @type {Obj[]} */ (it.record.evidence ?? [])).filter((e) => (e.type === 'code' || e.type === 'doc') && str(e.quote)).map((e) => `${e.ref} no longer contains: ${e.quote}`);
  return omitAbsent({ card: { ...it.record, ref: it.external_ref, status: it.status }, issue_ref: it.issue_ref, issue_url: it.issue_url, done_when: done.length ? done : undefined });
}

/** `dowser_work_report`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserWorkReport(b, args) {
  const asked = askedWork(b, args.ref);
  if (asked) {
    // an answer to an ask: done | blocked with a note; the same answer again changes nothing; a snoozed ask reopens
    if (args.status !== 'done' && args.status !== 'blocked') throw new ToolError('bad-input', `${asked.external_ref} is an ask: answer it with status done or blocked, and a note`);
    if (!str(args.note)) throw new ToolError('bad-input', `an answer to ${asked.external_ref}'s question needs a note`);
    if (asked.answer && asked.answer.status === args.status && asked.answer.note === args.note) return { report: asked.answer, reopened: false };
    const report = omitAbsent({ ref: asked.external_ref, status: args.status, note: args.note, url: args.url, by: 'forge:mock-user', at: new Date().toISOString() });
    asked.answer = report;
    (asked.work ??= []).push(report);
    const reopened = asked.status === 'snoozed';
    if (reopened) { asked.status = 'open'; asked.reopened = true; }
    return { report, reopened };
  }
  const it = acceptedWork(b, args.ref);
  if (!['started', 'pr_open', 'done', 'blocked'].includes(args.status)) throw new ToolError('bad-input', 'status is one of started|pr_open|done|blocked');
  if (args.url !== undefined && !/^https:\/\/\S+$/.test(String(args.url))) throw new ToolError('bad-input', 'url must be an https link');
  const report = omitAbsent({ ref: it.external_ref, issue_ref: it.issue_ref, status: args.status, note: args.note, url: args.url, by: 'forge:mock-user', at: new Date().toISOString() });
  (it.work ??= []).push(report);
  return { report };
}

/** `dowser_verdicts_pull`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserVerdictsPull(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  const p = project(b, args.project_key);
  const max = p.verdicts.length ? p.verdicts[p.verdicts.length - 1].seq : 0;
  if (args.cursor !== undefined && (!/^\d+$/.test(String(args.cursor)) || Number(args.cursor) > max)) {
    throw new ToolError('bad-cursor', `cursor ${JSON.stringify(args.cursor)} was not issued by this server`);
  }
  const after = args.cursor === undefined ? 0 : Number(args.cursor);
  const page = p.verdicts.filter((v) => v.seq > after);
  const last = page.length ? page[page.length - 1].seq : after;
  return { verdicts: page.map(({ seq, ...v }) => omitAbsent(v)), cursor: String(last) };
}

/** `dowser_areas_push`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserAreasPush(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  if (!str(args.run_id)) throw new ToolError('bad-input', 'run_id is required');
  const list = jsonArray(args.areas_json, 'areas_json', AREAS_MAX).map(checkArea);
  const paths = new Set(list.map((a) => a.path));
  if (paths.size !== list.length) throw new ToolError('bad-input', 'areas_json lists a path twice');
  const p = project(b, args.project_key);
  p.areas = list; // the set replaces the previous one whole
  p.areas_run_id = args.run_id;
  return { stored: list.length };
}

/**
 * Checks `trust_json` as Forge's reflect.mjs checkTrust does: {slices, events} within the caps, each slice with
 * slice, level, ceiling, start (0-3), n (>= 0) and optional agreement, precision, coverage (0-1) and explicit, each event with slice, from, to,
 * reason, n, at. Absent or empty -> undefined.
 * @param {unknown} raw
 * @returns {Obj | undefined}
 */
function checkTrust(raw) {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') throw new ToolError('bad-input', 'trust_json must be a JSON object as a string');
  /** @type {unknown} */
  let t;
  try { t = JSON.parse(raw); } catch { throw new ToolError('bad-input', 'trust_json is not valid JSON'); }
  if (!isObj(t) || !Array.isArray(t.slices) || !Array.isArray(t.events)) throw new ToolError('bad-input', 'trust_json must be {"slices": [...], "events": [...]}');
  if (t.slices.length > TRUST_SLICES_MAX || t.events.length > TRUST_EVENTS_MAX) {
    throw new ToolError('bad-input', `trust_json holds at most ${TRUST_SLICES_MAX} slices and ${TRUST_EVENTS_MAX} events`);
  }
  const lvl = (/** @type {unknown} */ v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) <= 3;
  const cnt = (/** @type {unknown} */ v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0;
  const share = (/** @type {unknown} */ v) => v === undefined || (typeof v === 'number' && v >= 0 && v <= 1);
  const line = (/** @type {unknown} */ v, /** @type {number} */ max) => str(v) && /** @type {string} */ (v).length <= max;
  const iso = (/** @type {unknown} */ v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
  t.slices.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
    if (!isObj(s) || !line(s.slice, 200) || !lvl(s.level) || !lvl(s.ceiling) || !lvl(s.start) || !cnt(s.n) || !share(s.agreement)
      || !share(s.precision) || !share(s.coverage) || !(s.explicit === undefined || cnt(s.explicit))) {
      throw new ToolError('bad-input', `trust_json.slices[${i}] needs slice, level, ceiling, start (0-3), n (>= 0) and optional agreement, precision, coverage (0-1) and explicit (>= 0)`);
    }
  });
  t.events.forEach((/** @type {any} */ e, /** @type {number} */ i) => {
    if (!isObj(e) || !line(e.slice, 200) || !lvl(e.from) || !lvl(e.to) || !line(e.reason, 500) || !cnt(e.n) || !share(e.agreement) || !iso(e.at)) {
      throw new ToolError('bad-input', `trust_json.events[${i}] needs slice, from, to (0-3), reason, n, at and an optional agreement 0-1`);
    }
  });
  return t;
}

/** `dowser_reflect_sync`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserReflectSync(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  // as Forge (reflect.mjs reflectSync): an absent or blank rules_json is no offers
  const blank = args.rules_json === undefined || (typeof args.rules_json === 'string' && args.rules_json.trim() === '');
  const offers = blank ? [] : jsonArray(args.rules_json, 'rules_json', RULES_MAX);
  const trust = checkTrust(args.trust_json);
  if (!b.projects[args.project_key]) throw new ToolError('unknown-project', `no inbox for project ${args.project_key}; push proposals first`);
  const p = project(b, args.project_key);
  if (args.deliveries_json !== undefined) {
    // the skill's re-check of accepted cards (Forge core/delivery.mjs); kept whole for tests to read back
    const list = jsonArray(args.deliveries_json, 'deliveries_json', 500);
    list.forEach((e, i) => {
      if (!isObj(e) || !str(e.fp) || !['present', 'partly', 'resolved'].includes(e.state)) throw new ToolError('bad-input', `deliveries_json[${i}] must be {fp, state: present|partly|resolved, found, total, checked_at, commits?}`);
    });
    project(b, args.project_key).deliveries = list;
  }
  if (trust) p.trust = trust; // stored whole, as Forge does; the levels are the skill's
  const decided = args.decided_json === undefined || args.decided_json === '' ? undefined : fileDecided(b, p, jsonArray(args.decided_json, 'decided_json', 50));
  const rules = /** @type {Record<string, RuleRecord>} */ (p.rules);
  // as Forge (reflect.mjs retireLocal): each local retirement is a CAS accepted -> retired, by a human only
  const retiredList = args.retired_json === undefined || args.retired_json === '' ? undefined : jsonArray(args.retired_json, 'retired_json', RULES_MAX);
  offers.forEach((raw, i) => {
    const at = `rules_json[${i}]`;
    if (!isObj(raw)) throw new ToolError('bad-input', `${at} is an object`);
    for (const k of ['id', 'lens', 'text', 'offered_at']) if (!str(raw[k])) throw new ToolError('bad-input', `${at}.${k} is required`);
    if (raw.titles !== undefined && (!Array.isArray(raw.titles) || raw.titles.length > TITLES_MAX || raw.titles.some((/** @type {unknown} */ t) => !str(t)))) {
      throw new ToolError('bad-input', `${at}.titles is at most ${TITLES_MAX} non-empty strings`);
    }
    // as Forge: kind is exclude | later | focus (absent = exclude); until (YYYY-MM-DD) goes only with later
    if (raw.kind !== undefined && !RULE_KINDS.includes(raw.kind)) throw new ToolError('bad-input', `${at}.kind must be one of ${RULE_KINDS.join(', ')}`);
    if (raw.match !== undefined && (!isObj(raw.match) || raw.match.lens !== raw.lens || !Array.isArray(raw.match.tokens) || raw.match.tokens.length < 1
      || raw.match.tokens.some((/** @type {unknown} */ t) => !str(t)))) throw new ToolError('bad-input', `${at}.match must be {lens (the rule's), tokens: [...]}`);
    if (raw.until !== undefined && (raw.kind !== 'later' || !/^\d{4}-\d{2}-\d{2}$/.test(String(raw.until)))) throw new ToolError('bad-input', `${at}.until is a date YYYY-MM-DD and goes only with kind later`);
  });
  for (const raw of /** @type {Obj[]} */ (offers)) {
    const cur = rules[raw.id];
    if (cur && cur.state !== 'offered') continue; // a decided rule is never reverted
    rules[raw.id] = /** @type {RuleRecord} */ (omitAbsent({ id: raw.id, lens: raw.lens, kind: raw.kind, text: raw.text, titles: raw.titles, until: raw.until, match: raw.match, offered_at: raw.offered_at, state: 'offered' }));
  }
  // offers are upserted first, so a retirement in the same call meets the rule as Forge stores it
  const retiredOut = retiredList?.map((raw) => retireLocal(rules, raw));
  const decidedOut = decided;
  // as Forge (reflect.mjs fatesOf, S3): the Jira fates, paged forward from fates_since; absent when none
  const allFates = /** @type {Obj[]} */ (p.fates ?? []);
  const fatesPage = str(args.fates_since) ? allFates.filter((f) => String(f.at) >= String(args.fates_since)).sort((x, y) => String(x.at).localeCompare(String(y.at))) : allFates.slice(-200);
  const fatesExtra = { ...(fatesPage.length ? { fates: fatesPage.slice(0, 200), ...(fatesPage.length > 200 ? { fates_more: true } : {}) } : {}), ...(retiredOut ? { retired: retiredOut } : {}) };
  const decidedRules = Object.values(rules).filter((r) => r.state !== 'offered')
    .sort((x, y) => String(x.decided_at).localeCompare(String(y.decided_at)) || x.id.localeCompare(y.id))
    .map((r) => omitAbsent({ id: r.id, lens: r.lens, kind: r.kind ?? 'exclude', state: r.state, text: r.text, until: r.until, match: r.match, decided_by: r.decided_by, decided_at: r.decided_at }));
  if (args.outcomes_since === undefined) {
    const outcomes = /** @type {OutcomeRecord[]} */ (p.outcomes).slice(-OUTCOMES_MAX).map((o) => omitAbsent(o));
    return decidedOut ? { rules: decidedRules, outcomes, decided: decidedOut, ...fatesExtra } : { rules: decidedRules, outcomes, ...fatesExtra };
  }
  if (!str(args.outcomes_since) || Number.isNaN(Date.parse(String(args.outcomes_since)))) throw new ToolError('bad-input', 'outcomes_since must be an ISO date-time (omit it when absent)');
  const page = /** @type {OutcomeRecord[]} */ (p.outcomes).filter((o) => String(o.recorded_at) >= String(args.outcomes_since))
    .sort((x, y) => String(x.recorded_at).localeCompare(String(y.recorded_at)) || String(x.ref).localeCompare(String(y.ref)));
  const outcomes = page.slice(0, OUTCOMES_MAX).map((o) => omitAbsent(o));
  const more = page.length > OUTCOMES_MAX ? { outcomes_more: true } : {};
  return decidedOut ? { rules: decidedRules, outcomes, ...more, decided: decidedOut, ...fatesExtra } : { rules: decidedRules, outcomes, ...more, ...fatesExtra };
}

/**
 * One local retirement, as Forge's reflect.mjs retireLocal: `retired_by` must be `human:<name>` (else refused); a CAS
 * accepted -> retired answers `retired`, an already retired rule `present`, any other state (or none) `conflict`.
 * @param {Record<string, RuleRecord>} rules @param {unknown} raw @returns {Obj}
 */
function retireLocal(rules, raw) {
  const r = isObj(raw) ? raw : {};
  const id = str(r.id) ? String(r.id) : '';
  if (!id) return { id, result: 'refused', why: 'id is required' };
  if (!str(r.retired_by) || !/^[a-z][a-z-]*:[A-Za-z0-9._@:-]+$/.test(String(r.retired_by))) return { id, result: 'refused', why: 'retired_by is a decider <kind>:<name>' };
  if (!String(r.retired_by).startsWith('human:')) return { id, result: 'refused', why: `a rule is retired by a person (human:<name>), got ${r.retired_by}` };
  if (!str(r.retired_at) || Number.isNaN(Date.parse(String(r.retired_at)))) return { id, result: 'refused', why: 'retired_at must be an ISO 8601 timestamp' };
  const rule = rules[id];
  if (rule?.state === 'accepted') {
    Object.assign(rule, { state: 'retired', decided_by: String(r.retired_by), decided_at: String(r.retired_at) });
    return { id, result: 'retired' };
  }
  if (rule?.state === 'retired') return { id, result: 'present' };
  return { id, result: 'conflict', current: rule ? rule.state : 'not-found', why: `rule ${id} is ${rule ? rule.state : 'not in this inbox'}, not accepted` };
}

/**
 * Files the runner's local decisions as decided items, as Forge's reflect.mjs fileDecided does (C2): a new fp is one
 * decided item (never open) with one verdict; an fp the inbox holds is `present` (same status) or `conflict`.
 * @param {Backend} b @param {Project} p @param {unknown[]} records @returns {Obj[]}
 */
function fileDecided(b, p, records) {
  return records.map((raw) => {
    const r = isObj(raw) ? raw : {};
    const fp = str(r.fp) ? String(r.fp) : '';
    if (!['rejected', 'snoozed', 'merged'].includes(r.status)) return { fp, result: 'refused', why: 'status must be rejected, snoozed, merged' };
    if (!str(r.decided_by) || !str(r.decided_at)) return { fp, result: 'refused', why: 'decided_by and decided_at are required' };
    const { snooze_until: _su, ...card } = r;
    const cand = Object.fromEntries(Object.entries({ ...card, status: 'verified' }).filter(([k]) => !PUSH_DROP.includes(k)));
    const v = validateCandidate(cand, { wire: true });
    if (!v.ok) return { fp, result: 'refused', why: `invalid record: ${v.why}` };
    const have = p.items[fp];
    if (have) return have.status === r.status ? { fp, result: 'present', external_ref: have.external_ref, external_url: have.external_url }
      : { fp, result: 'conflict', external_ref: have.external_ref, current: have.status, why: `${have.external_ref} is ${have.status} in the inbox; the inbox is never overwritten` };
    const ref = `DW-${b.next_item++}`;
    /** @type {Item} */
    const item = /** @type {Item} */ ({ fp, external_ref: ref, external_url: INBOX_URL + ref, record: { ...card, status: 'verified' }, evidence: [], pushes: 0, run_ids: [], status: r.status });
    uniteEvidence(item, r);
    if (r.status === 'snoozed' && str(r.snooze_until)) item.snooze_until = String(r.snooze_until);
    if (r.status === 'rejected') item.decided_snapshot = snapshot(item.evidence);
    p.items[fp] = item;
    p.verdicts.push(/** @type {Verdict} */ (omitAbsent({ seq: b.next_seq++, fp, status: r.status, reason: r.reason, note: r.note, merged_into: r.merged_into,
      decided_by: r.decided_by, decided_at: r.decided_at, external_ref: ref, snooze_until: item.snooze_until })));
    return { fp, result: 'filed', external_ref: ref, external_url: INBOX_URL + ref };
  });
}

/** `dowser_direction_get`. @param {Backend} b @param {Obj} args @returns {Obj} */
function dowserDirectionGet(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  const lens = str(args.lens) ? String(args.lens) : 'all';
  if (lens !== 'all' && !LENS_IDS.includes(lens)) throw new ToolError('bad-input', `lens is all or one of ${LENS_IDS.join(', ')}`);
  const seededDir = (b.directions ?? {})[args.project_key];
  if (!seededDir && !b.projects[args.project_key]) throw new ToolError('unknown-project', `no inbox for project ${args.project_key}; push proposals first`);
  const all = isObj(seededDir?.lenses) ? seededDir.lenses : {};
  const lenses = Object.fromEntries(Object.entries(all).filter(([l]) => lens === 'all' || l === lens));
  return { lenses };
}

/** `mock_decide_rule`. @param {Backend} b @param {Obj} args @returns {Obj} */
function mockDecideRule(b, args) {
  if (!str(args.project_key) || !str(args.id)) throw new ToolError('bad-input', 'project_key and id are required');
  if (args.state !== 'accepted' && args.state !== 'declined' && args.state !== 'retired') throw new ToolError('bad-input', 'state is accepted|declined|retired');
  const p = project(b, args.project_key);
  const rule = /** @type {Record<string, RuleRecord>} */ (p.rules)[args.id];
  if (!rule) throw new ToolError('bad-input', `no rule ${args.id} offered in ${args.project_key}`);
  // as Forge rule.decide: offered -> accepted|declined, accepted -> retired
  if (rule.state !== (args.state === 'retired' ? 'accepted' : 'offered')) throw new ToolError('bad-input', `rule ${args.id} is already ${rule.state}`);
  rule.state = args.state;
  if (args.state === 'accepted' && str(args.text)) rule.text = args.text.trim();
  rule.decided_by = str(args.decided_by) ? args.decided_by : 'forge:mock-user';
  rule.decided_at = new Date(Date.now() + b.next_seq++).toISOString();
  return { rule: omitAbsent({ id: rule.id, lens: rule.lens, state: rule.state, text: rule.text, decided_by: rule.decided_by, decided_at: rule.decided_at }) };
}

/** `mock_fate` (S3; Forge core/delivery.mjs records it from issue events). @param {Backend} b @param {Obj} args @returns {Obj} */
function mockFate(b, args) {
  if (!str(args.ref) || !['abandoned', 'recurred'].includes(args.fate)) throw new ToolError('bad-input', 'ref and fate abandoned|recurred are required');
  const keys = str(args.project_key) ? [String(args.project_key)] : Object.keys(b.projects);
  const key = keys.find((k) => Object.values(b.projects[k]?.items ?? {}).some((it) => it.external_ref === args.ref));
  if (!key) throw new ToolError('bad-input', `no inbox item ${args.ref}`);
  const item = /** @type {Item} */ (Object.values(b.projects[key].items).find((it) => it.external_ref === args.ref));
  const fate = omitAbsent({ ref: item.external_ref, fp: item.fp, fate: args.fate, status: str(args.status) ? args.status : undefined, at: new Date(Date.now() + b.next_seq++).toISOString() });
  /** @type {Obj[]} */ (project(b, key).fates).push(fate);
  return { fate };
}

/** `mock_outcome`. @param {Backend} b @param {Obj} args @returns {Obj} */
function mockOutcome(b, args) {
  if (!str(args.ref)) throw new ToolError('bad-input', 'ref is required');
  if (!RATINGS.includes(args.rating)) throw new ToolError('bad-input', `rating is ${RATINGS.join('|')}`);
  const keys = str(args.project_key) ? [String(args.project_key)] : Object.keys(b.projects);
  const key = keys.find((k) => Object.values(b.projects[k]?.items ?? {}).some((it) => it.external_ref === args.ref));
  if (!key) throw new ToolError('bad-input', `no inbox item ${args.ref}`);
  const item = Object.values(b.projects[key].items).find((it) => it.external_ref === args.ref);
  if (!item || item.status !== 'accepted' || !item.issue_ref) throw new ToolError('bad-input', `${args.ref} is not an accepted item with a Jira issue`);
  const p = project(b, key);
  const recordedAt = new Date(Date.now() + b.next_seq++).toISOString();
  const o = /** @type {OutcomeRecord} */ (omitAbsent({
    ref: item.external_ref, fp: item.fp, rating: args.rating, note: str(args.note) ? args.note : undefined, issue_ref: item.issue_ref,
    decided_by: str(args.decided_by) ? args.decided_by : 'forge:mock-user', recorded_at: recordedAt,
  }));
  /** @type {OutcomeRecord[]} */ (p.outcomes).push(o);
  return { outcome: o };
}

/** `mock_decide`. @param {Backend} b @param {Obj} args @returns {Obj} */
function mockDecide(b, args) {
  if (!str(args.fp)) throw new ToolError('bad-input', 'fp is required');
  if (!['accepted', 'rejected', 'merged', 'snoozed'].includes(args.status)) throw new ToolError('bad-input', 'status is accepted|rejected|merged|snoozed');
  if (args.snooze_until !== undefined && (args.status !== 'snoozed' || !/^\d{4}-\d{2}-\d{2}$/.test(String(args.snooze_until)))) {
    throw new ToolError('bad-input', 'snooze_until is YYYY-MM-DD and goes only with status snoozed');
  }
  const ask = args.ask === true || args.ask === 'true';
  if (args.ask !== undefined && (!ask || args.status !== 'snoozed' || !str(args.note))) {
    throw new ToolError('bad-input', 'ask is "true", goes only with status snoozed, and needs the question as the note');
  }
  const keys = str(args.project_key) ? [String(args.project_key)] : Object.keys(b.projects);
  const key = keys.find((k) => b.projects[k]?.items?.[args.fp]);
  if (!key) throw new ToolError('bad-input', `no inbox item for fp ${args.fp}`);
  const p = b.projects[key];
  const v = applyVerdict(b, p, p.items[args.fp], { status: args.status, reason: args.reason, note: args.note, merged_into: args.merged_into,
    snooze_until: args.snooze_until, decided_by: str(args.decided_by) ? args.decided_by : 'forge:mock-user', ask: ask ? args.note : undefined });
  const { seq, ...out } = v;
  return { verdict: out };
}

/**
 * Decides `item` and appends its verdict: the one decision step `mock_decide` and `dowser_verdicts_record` share. An
 * accept fabricates the Jira issue first (with `labels`, kept on the item); the verdict carries it.
 * @param {Backend} b @param {Project} p @param {Item} item
 * @param {{status: string, reason?: string, note?: string, merged_into?: string, snooze_until?: string, decided_by: string, labels?: string[], ask?: string}} d
 * @returns {Verdict}
 */
function applyVerdict(b, p, item, d) {
  item.status = d.status;
  delete item.reopened;
  if (d.status === 'snoozed' && str(d.snooze_until)) item.snooze_until = d.snooze_until; else delete item.snooze_until;
  if (d.status === 'rejected') item.decided_snapshot = snapshot(item.evidence);
  if (d.status === 'accepted') {
    const issue = `MOCK-${b.next_issue++}`;
    item.issue_ref = issue;
    item.issue_url = JIRA_URL + issue;
    if (d.labels?.length) item.labels = d.labels;
  }
  const decidedAt = new Date(Date.now() + p.verdicts.length).toISOString();
  // an ask stands until the next decision; its answer belongs to it
  delete item.answer;
  if (d.status === 'snoozed' && str(d.ask)) { item.ask = d.ask; item.asked_at = decidedAt; } else { delete item.ask; delete item.asked_at; }
  /** @type {Verdict} */
  const v = /** @type {Verdict} */ (omitAbsent({
    seq: b.next_seq++, fp: item.fp, status: d.status, reason: d.reason, note: d.note, merged_into: d.merged_into,
    decided_by: d.decided_by, decided_at: decidedAt, external_ref: item.external_ref,
    issue_ref: d.status === 'accepted' ? item.issue_ref : undefined, issue_url: d.status === 'accepted' ? item.issue_url : undefined,
    snooze_until: d.status === 'snoozed' ? d.snooze_until : undefined,
    ask: d.status === 'snoozed' ? d.ask : undefined,
  }));
  p.verdicts.push(v);
  return v;
}

/** The delegate's decider and its issue label (Forge core/types.mjs DELEGATE_DECIDER, DELEGATE_LABEL). */
export const DELEGATE_DECIDER = 'delegate:temper';
export const DELEGATE_LABEL = 'dowser-delegate';
/** Verdicts per call, the verbs, and the reasons (Forge core/types.mjs RECORD_MAX, core/delegate.mjs VERBS, shared REASONS). */
const RECORD_MAX = 50;
const VERBS = /** @type {Record<string, string>} */ ({ accept: 'accepted', reject: 'rejected', snooze: 'snoozed', merge: 'merged' });

/**
 * `dowser_verdicts_record` (Forge core/delegate.mjs): a delegate's verdicts while the project's delegation holds (set
 * here by `mock_delegate`, as a person's Settings switch in Forge), under its per-UTC-day caps (accepts; every other
 * verdict against the rejects cap). Same refusals and wording as Forge; no time budget (the mock is instant).
 * @param {Backend} b @param {Obj} args @returns {Obj}
 */
function dowserVerdictsRecord(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  const list = jsonArray(args.verdicts_json, 'verdicts_json', RECORD_MAX);
  if (list.length === 0) throw new ToolError('bad-input', 'verdicts_json is a non-empty JSON array');
  list.forEach((v, i) => {
    if (!isObj(v)) throw new ToolError('bad-input', `verdicts_json[${i}] is an object`);
    if (!str(v.ref)) throw new ToolError('bad-input', `verdicts_json[${i}].ref is required`);
    if (!Object.hasOwn(VERBS, String(v.verdict))) throw new ToolError('bad-input', `verdicts_json[${i}].verdict is accept, reject, snooze or merge`);
  });
  if (!b.projects[args.project_key]) throw new ToolError('unknown-project', `Dowser has no inbox for project ${args.project_key}; push proposals first`);
  const p = project(b, args.project_key);
  const today = new Date().toISOString().slice(0, 10);
  const d = p.delegation;
  if (!d) throw new ToolError('forbidden', `${args.project_key} has no delegated triage; a person switches it on in Dowser Settings`);
  if (today > d.until) throw new ToolError('forbidden', `the delegated triage of ${args.project_key} ended on ${d.until}; a person renews it in Dowser Settings`);
  const mine = p.verdicts.filter((v) => v.decided_by.startsWith('delegate:') && v.decided_at >= `${today}T00:00:00.000Z`);
  const used = { accepts: mine.filter((v) => v.status === 'accepted').length, rejects: mine.filter((v) => v.status !== 'accepted').length };
  const results = (/** @type {Obj[]} */ (list)).map((v) => {
    const accept = v.verdict === 'accept';
    const cap = accept ? d.accepts : d.rejects;
    const refused = (/** @type {string} */ why) => ({ ref: v.ref, result: 'refused', why });
    if ((accept ? used.accepts : used.rejects) >= cap) {
      return refused(accept ? `today's delegate accept cap (${cap}) is reached; it resets at 00:00 UTC`
        : `today's delegate cap of ${cap} rejects, snoozes and merges is reached; it resets at 00:00 UTC`);
    }
    const item = Object.values(p.items).find((it) => it.external_ref === v.ref || it.fp === v.ref);
    if (!item) return refused(`no Dowser proposal ${v.ref} in ${args.project_key}`);
    if (item.status !== 'open') return refused(`${item.external_ref} is ${item.status}, not open`);
    const to = VERBS[String(v.verdict)];
    if (to === 'rejected' && !['false-positive', 'already-known', 'not-our-direction', 'not-worth-it', 'wrong-size', 'other'].includes(v.reason)) {
      return refused('reason must be one of false-positive, already-known, not-our-direction, not-worth-it, wrong-size, other');
    }
    if (to === 'rejected' && v.reason === 'other' && !str(v.note)) return refused('reason other needs a note');
    if (to === 'merged' && !str(v.into)) return refused('into is required and must be a non-empty string');
    const into = to === 'merged' ? (Object.values(p.items).find((it) => it.external_ref === v.into)?.fp ?? v.into) : undefined;
    const out = applyVerdict(b, p, item, { status: to, reason: to === 'rejected' ? v.reason : undefined, note: str(v.note) ? v.note : undefined, merged_into: into,
      snooze_until: to === 'snoozed' && str(v.until) ? v.until : undefined, decided_by: DELEGATE_DECIDER, labels: [DELEGATE_LABEL] });
    if (accept) used.accepts++; else used.rejects++;
    return accept ? { ref: v.ref, result: 'recorded', issue_ref: out.issue_ref } : { ref: v.ref, result: 'recorded' };
  });
  return { results };
}

/**
 * `mock_delegate` (TEST ONLY): a person's Settings switch in Forge (`settings.set` delegate_*), which no real MCP tool
 * can reach. `until` YYYY-MM-DD with both caps switches it on; `until: ""` switches it off.
 * @param {Backend} b @param {Obj} args @returns {Obj}
 */
function mockDelegate(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  const p = project(b, args.project_key);
  if (args.until === '') { delete p.delegation; return {}; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.until))) throw new ToolError('bad-input', 'until is YYYY-MM-DD, or "" to switch the delegation off');
  const cap = (/** @type {unknown} */ v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) <= 200;
  if (!cap(args.accepts_per_day) || !cap(args.rejects_per_day)) throw new ToolError('bad-input', 'accepts_per_day and rejects_per_day are whole numbers from 0 to 200');
  p.delegation = { until: args.until, accepts: args.accepts_per_day, rejects: args.rejects_per_day };
  return { delegation: p.delegation };
}

/** `mock_inbox`. @param {Backend} b @param {Obj} args @returns {Obj} */
function mockInbox(b, args) {
  if (!str(args.fp)) throw new ToolError('bad-input', 'fp is required');
  const keys = str(args.project_key) ? [String(args.project_key)] : Object.keys(b.projects);
  const key = keys.find((k) => b.projects[k]?.items?.[args.fp]);
  if (!key) throw new ToolError('bad-input', `no inbox item for fp ${args.fp}`);
  const it = b.projects[key].items[args.fp];
  return { item: omitAbsent({ fp: it.fp, external_ref: it.external_ref, status: it.status, reopened: it.reopened, evidence: it.evidence.length, pushes: it.pushes, issue_ref: it.issue_ref, issue_url: it.issue_url,
    labels: it.labels, score: it.record.score, band: it.record.band, mvp: it.record.mvp, pretriaged_by: it.record.pretriaged_by }) };
}

/** `mock_trust`. @param {Backend} b @param {Obj} args @returns {Obj} */
function mockTrust(b, args) {
  if (!str(args.project_key)) throw new ToolError('bad-input', 'project_key is required');
  const t = b.projects[args.project_key]?.trust;
  return t ? { trust: t } : {};
}

/** The sample inbox's reserved project key (Forge core/types.mjs SAMPLE_KEY) and the tools that refuse it. */
export const SAMPLE_KEY = 'dowser-sample';
const SAMPLE_REFUSED = ['dowser_proposals_push', 'dowser_areas_push', 'dowser_reflect_sync', 'dowser_direction_get', 'dowser_verdicts_record'];

/** The tools by name. @type {Record<string, (b: Backend, args: Obj) => Obj>} */
const HANDLERS = {
  dowser_sources_tickets: dowserSourcesTickets,
  dowser_sources_pages: dowserSourcesPages,
  dowser_sources_goals: dowserSourcesGoals,
  dowser_proposals_push: dowserProposalsPush,
  dowser_verdicts_pull: dowserVerdictsPull,
  dowser_memory_pull: dowserMemoryPull,
  dowser_work_list: dowserWorkList,
  dowser_work_get: dowserWorkGet,
  dowser_work_report: dowserWorkReport,
  dowser_areas_push: dowserAreasPush,
  dowser_reflect_sync: dowserReflectSync,
  dowser_direction_get: dowserDirectionGet,
  dowser_verdicts_record: dowserVerdictsRecord,
  mock_delegate: mockDelegate,
  mock_decide_rule: mockDecideRule,
  mock_outcome: mockOutcome,
  mock_fate: mockFate,
  mock_decide: mockDecide,
  mock_inbox: mockInbox,
  mock_trust: mockTrust,
};

/**
 * Runs one tool against the backend. Throws ToolError for a bad call.
 * @param {Backend} b
 * @param {string} name
 * @param {Obj} args
 * @returns {Obj}
 */
export function callTool(b, name, args) {
  const handler = Object.hasOwn(HANDLERS, name) ? HANDLERS[name] : undefined;
  if (!handler) throw new ToolError('bad-input', `no tool ${name}`);
  // As Forge (core/app.mjs): the sample inbox's key is reserved, so a scan's writes never land in it.
  if (SAMPLE_REFUSED.includes(name) && typeof args?.project_key === 'string' && args.project_key.trim() === SAMPLE_KEY) {
    throw new ToolError('bad-input', `${SAMPLE_KEY} is reserved for the sample inbox`);
  }
  return handler(b, args);
}

/**
 * The MCP server loop over `input` / `output`.
 * @param {{input: NodeJS.ReadableStream, output: NodeJS.WritableStream, backend: Backend, save?: (b: Backend) => void}} o
 * @returns {Promise<void>} resolves when input closes
 */
export function serve({ input, output, backend, save }) {
  const send = (/** @type {Obj} */ msg) => output.write(`${JSON.stringify(msg)}\n`);
  const reply = (/** @type {unknown} */ id, /** @type {Obj} */ result) => send({ jsonrpc: '2.0', id, result });
  const fail = (/** @type {unknown} */ id, /** @type {number} */ code, /** @type {string} */ message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  /** @param {Obj} msg */
  const handle = (msg) => {
    const { id, method, params } = msg;
    const isRequest = id !== undefined && id !== null;
    switch (method) {
      case 'initialize':
        return reply(id, { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: SERVER });
      case 'notifications/initialized': case 'notifications/cancelled': return undefined;
      case 'ping': return reply(id, {});
      case 'tools/list': return reply(id, { tools: TOOLS });
      case 'tools/call': {
        if (typeof params?.name !== 'string') return fail(id, -32602, 'tools/call needs params.name');
        try {
          const out = callTool(backend, params.name, params.arguments ?? {});
          save?.(backend);
          return reply(id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });
        } catch (e) {
          if (!(e instanceof ToolError)) throw e;
          const err = { error: e.code, message: e.message };
          return reply(id, { content: [{ type: 'text', text: JSON.stringify(err) }], structuredContent: err, isError: true });
        }
      }
      default:
        return isRequest ? fail(id, -32601, `method not found: ${method}`) : undefined;
    }
  };

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    /** @type {any} */
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return send({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'invalid request' } });
    }
    try { handle(msg); } catch (e) {
      log('internal error', e);
      if (msg.id !== undefined && msg.id !== null) fail(msg.id, -32603, /** @type {Error} */ (e).message);
    }
  });
  return new Promise((done) => rl.on('close', () => done()));
}

/**
 * @param {string} file
 * @returns {Obj}
 */
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    log(`cannot read ${file}: ${/** @type {Error} */ (e).message}`);
    process.exit(3);
  }
}

/** @param {string[]} argv */
async function main(argv) {
  /** @type {Record<string, string>} */
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--seed' || a === '--state') && argv[i + 1] && !argv[i + 1].startsWith('--')) { flags[a.slice(2)] = argv[++i]; continue; }
    log(`unknown argument ${a}; usage: mock-forge-mcp.mjs [--seed <file>] [--state <file>]`);
    process.exit(2);
  }
  const stateFile = flags.state;
  /** @type {Backend} */
  const backend = stateFile && existsSync(stateFile)
    ? { ...emptyBackend(), .../** @type {Backend} */ (readJson(stateFile)) }
    : flags.seed ? seeded(readJson(flags.seed)) : emptyBackend();
  const save = stateFile ? (/** @type {Backend} */ b) => {
    writeFileSync(`${stateFile}.tmp`, JSON.stringify(b, null, 2));
    renameSync(`${stateFile}.tmp`, stateFile);
  } : undefined;
  save?.(backend);
  log(`ready (${backend.tickets.length} tickets, ${backend.pages.length} pages, ${backend.goals.length} goals${stateFile ? `, state ${stateFile}` : ''})`);
  await serve({ input: process.stdin, output: process.stdout, backend, save });
}

if (process.argv[1] && isEntry(process.argv[1], import.meta.url)) await main(process.argv.slice(2));

/** @param {string} argv1 @param {string} url */
function isEntry(argv1, url) {
  try { return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(url)); } catch { return resolve(argv1) === fileURLToPath(url); }
}
