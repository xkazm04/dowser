// @ts-check
// Backlog check: the contract. Every ticket of a backlog is checked against the code of one public repository by a
// model that can only read; every quote it gives is re-found in the file by a program. The stored event stream is the
// one source for the live page, the recorded run and the film (static/app/src/field/state.js reduces it).
//
// Absent values: the key is omitted. Never null, never 0 for something unmeasured.

/** The four verdicts, in display order. UI words: Already done, Doesn't match the code, Still real, Can't tell. */
export const VERDICTS = /** @type {const} */ (['built', 'contradicted', 'real', 'unclear']);
export const AUDIT_ACTIONS = /** @type {const} */ (['close', 'comment', 'create']);
export const RUN_STATUSES = /** @type {const} */ (['queued', 'running', 'done', 'failed']);

/** The model the check runs on, and its price in USD per million tokens (Forge LLMs pricing, read 2026-12-22). */
export const CHECK_MODEL = 'claude-haiku-5-5';
export const PRICE = Object.freeze({ input: 0.5, output: 2.5 });

/**
 * What one run, and one site, may spend. `defaultTickets` is checked when a start names no limit; `tickets` is the most one may
 * name. `runsPerHour` counts full checks (runs.mjs siteLimit says what a small or failed one counts); `startsPerPerson` is an
 * hour's starts of one person; `runsKept` runs stay stored.
 */
export const LIMITS = Object.freeze({
  tickets: 25, defaultTickets: 12, agents: 4, turns: 6, usdPerRun: 0.9, runsPerHour: 3, startsPerPerson: 20, runsKept: 200,
  archiveBytes: 60 * 1024 * 1024, textBytes: 25 * 1024 * 1024, fileBytes: 400 * 1024, mapFiles: 1500, runMs: 14 * 60 * 1000,
});
/** What one ticket costs on average, measured on the tune issues of tools/audit-eval. */
export const TICKET_USD = 0.03;
/** The most tickets one run takes: what a start may name, and never more than its money pays for. */
export const TICKETS_MAX = Math.min(LIMITS.tickets, Math.floor(LIMITS.usdPerRun / TICKET_USD + 1e-9));
/** The most one model turn may produce, its thinking included. */
export const TURN_TOKENS = 6000;
/** A quote holds when its text is found within this many lines of the line it names. */
export const QUOTE_SLACK = 3;

/**
 * @typedef {typeof VERDICTS[number]} Verdict
 * @typedef {typeof AUDIT_ACTIONS[number]} AuditAction
 * @typedef {typeof RUN_STATUSES[number]} RunStatus
 * @typedef {'high' | 'medium' | 'low'} CheckConfidence
 * @typedef {'jira' | 'github'} TicketSource
 * @typedef {{key: string, title: string, body?: string, url?: string}} Ticket
 * @typedef {{path: string, line: number, text: string}} Quote  `line` is where the program found it (1-based)
 * @typedef {{built: number, contradicted: number, real: number, unclear: number}} Counts
 * @typedef {{input: number, output: number, cost_usd: number}} CheckUsage
 * @typedef {{title: string, why: string, path: string, line: number, quote: string, lens: string, ref?: string}} Gap
 *   something the code needs that no ticket names; `ref` = the inbox item it was filed as
 *
 * @typedef {{id: string, source: TicketSource, jira_project?: string, repo: string, repo_url: string, head_sha?: string,
 *   status: RunStatus, started_at: string, finished_at?: string, tickets: number, counts?: Counts, usage?: CheckUsage,
 *   ms?: number, error?: {code: string, message: string}}} Run   `repo` is owner/name; `tickets` and `counts` cover the tickets
 *   this reader may see
 * @typedef {{open: number, checked: number}} Backlog  `open` = the open tickets of the run's Jira project this reader can see now;
 *   `checked` = how many of those have a verdict against the run's repository, from checks this reader may see
 * @typedef {{key: string, title: string, body?: string, url?: string, verdict?: Verdict, confidence?: CheckConfidence, headline?: string,
 *   quotes?: Quote[], struck?: number, applied?: {as: AuditAction, at: string, issue_key?: string}}} Item
 *   `body` = the ticket's text as checked, sent only to the person who started the check or who opened that very ticket;
 *   no `verdict` = not checked (yet); `struck` = quotes the program did not find
 */

/**
 * Events: `{seq, at_ms, type, data}`, seq from 1 without gaps, at_ms since the run started. `agent` is 1..LIMITS.agents.
 * @typedef {{
 *   'run.started': {repo: string, ref: string, tickets: {key: string, title: string}[]},
 *   'repo.mapped': {files: [string, number][], total_files: number},
 *   'ticket.assigned': {agent: number, key: string},
 *   'code.searched': {agent: number, key: string, query: string, hits: number, paths?: string[]},
 *   'code.read': {agent: number, key: string, path: string, from: number, to: number},
 *   'quote.checked': {agent: number, key: string, path: string, line: number, held: boolean, text: string},
 *   'ticket.verdict': {agent: number, key: string, verdict: Verdict, confidence: CheckConfidence, headline: string, quotes: Quote[]},
 *   'gap.found': Gap,
 *   'run.finished': {counts: Counts, gaps?: number, usage: CheckUsage, ms: number},
 *   'run.failed': {code: string, message: string},
 * }} EventData
 *   `run.finished.gaps` is absent for a reader who may not see every ticket: the gaps are not shown to them.
 * @typedef {{[K in keyof EventData]: {seq: number, at_ms: number, type: K, data: EventData[K]}}[keyof EventData]} AuditEvent
 */

/**
 * `audit.options`. `live.available` false: `reason` says why and the page offers the recorded run.
 * @typedef {{key: string, name: string}} ProjectChoice
 * @typedef {{available: boolean, reason?: 'quota' | 'site-limit' | 'busy' | 'unavailable', resets_at?: string, running?: string}} LiveState
 * @typedef {{projects: ProjectChoice[], live: LiveState, demo: {repo_url: string, source: TicketSource}, last_run?: Run, can_close: boolean,
 *   limits: {defaultTickets: number, maxTickets: number}}} AuditOptions
 *   `can_close`: closing is offered (the measured false "already done" rate met its bar), else comment only;
 *   `limits`: how many tickets one check takes when none is named, and at most;
 *   `example` in audit.start: the example backlog, checked at one fixed commit (index.mjs EXAMPLE_REF)
 * @typedef {{key: string, ok: boolean, message?: string, issue_key?: string}} ApplyResult
 */

/**
 * The resolver keys of the check (merged into ResolverContract).
 * @typedef {{
 *   'audit.options': [{}, AuditOptions],
 *   'audit.start': [{source: TicketSource, repo_url: string, jira_project?: string, tickets?: Ticket[], limit?: number, example?: true}, {run_id: string}],
 *   'audit.events': [{run_id: string, after: number}, {events: AuditEvent[], status: RunStatus, next: number}],
 *   'audit.get': [{run_id: string}, {run: Run, items: Item[], gaps: Gap[], backlog?: Backlog}],
 *   'audit.latest': [{jira_project?: string}, {run?: Run, items: Item[], gaps: Gap[], backlog?: Backlog}],
 *   'audit.preview': [{run_id: string, key: string}, {text: string}],
 *   'audit.apply': [{run_id: string, keys: string[], action: AuditAction, jira_project?: string}, {results: ApplyResult[], more?: true}],
 *   'audit.issue': [{issue_key?: string}, {item?: Item, run?: Run, repo_url?: string}],
 *   'audit.check': [{issue_key?: string, repo_url?: string}, {run_id: string}],
 * }} AuditContract
 *   `audit.start` with source `jira` reads the tickets itself, as the person (`tickets` is refused); with `github` the
 *   browser sends the repository's public issues. `audit.events` returns events with seq > after; `next` = the last seq
 *   sent. `audit.check` starts a one-ticket run on the repository last used for the issue's project. `issue_key` may be
 *   omitted inside an issue module (the context names it). `audit.apply`: a key is a ticket's key, or `gap:<n>` for the n-th
 *   gap (from 1) with `create`; `jira_project` is where `create` puts the issue, by default the run's own project.
 *   `backlog` is there for a `done` run over a Jira project, and left out when Jira cannot give the count (or there are more than
 *   5000 open tickets). `audit.preview`: the comment `audit.apply` with `comment` would post on this ticket, as plain text with line
 *   breaks; a ticket without proof is refused in the same words.
 *   A `done` run may carry `error`: it ended early, and the tickets without a verdict were not checked.
 */

export {};
