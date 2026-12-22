// @ts-check
// Backlog check: the entry points the dispatch door, the queue consumer and Rovo call.
//
// Who may read a run, and which of its tickets: readers.mjs. Anyone else gets `not-found`, the same answer as for a run that
// does not exist.
import { trimText } from '../adf.mjs';
import { AppError, ISSUE_KEY_RE, errTag, needStr, omitAbsent, optStr, str } from '../util.mjs';
import { deciderOf } from '../verdicts.mjs';
import { logLine } from '../observe.mjs';
import { checkError } from './errors.mjs';
import { parseRepo, permalink, repoUrlOf } from './archive.mjs';
import { CLOSE_BAR_MET, WORDS, applyRun, previewOf } from './apply.mjs';
import { fromJira, nextTickets, progress } from './backlog.mjs';
import { gapTarget } from './gaps.mjs';
import { consent, isMine, mayRead, projectRepo, runFor, sees, trustOf } from './readers.mjs';
import { countsOf, gapsOf, itemRows, liveRow, nextHour, noCounts, personLimit, quotaSpent, runRow, siteLimit, startRun, toItem } from './runs.mjs';
import { oneLine } from './text.mjs';
import { LIMITS, TICKETS_MAX } from './types.mjs';

export { runAudit } from './run.mjs';
export { insertRun } from './runs.mjs';
export { openRepo, parseRepo, permalink, readArchive } from './archive.mjs';
export { checkQuote, settle } from './law.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 * @typedef {import('../access.mjs').Access} Access
 * @typedef {import('./types.mjs').AuditContract} AuditContract
 * @typedef {import('./types.mjs').Ticket} Ticket
 * @typedef {import('./types.mjs').LiveState} LiveState
 * @typedef {import('./types.mjs').Verdict} Verdict
 * @typedef {import('./readers.mjs').Sees} Sees
 */

/** Offered to someone who has no repository at hand. */
const DEMO = Object.freeze({ repo_url: 'https://github.com/xkazm04/dowser', source: /** @type {const} */ ('github') });
/**
 * The commit the example is checked at (21 December 2026). The repository has since published a recorded check of the same
 * tickets, answers included: at a later commit Claude could read those instead of the code.
 */
export const EXAMPLE_REF = '6e11b9508b6a2a2cbd209e9f67b6502c7d3391d3';
const PROJECT_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const BODY_MAX = 4000;
/** Events per `audit.events` answer. */
const EVENTS_PAGE = 500;
/** A stored result this fresh answers a ticket question without a new check. */
const FRESH_MS = 24 * 60 * 60 * 1000;

/** The run `p.run_id` names, when the caller may read it. @param {Deps} d @param {Record<string, any>} p @param {string} accountId @param {Access} acc */
async function openRun(d, p, accountId, acc) {
  const id = needStr(p, 'run_id');
  const row = id.length <= 64 ? await runRow(d, id) : undefined;
  if (!row || !(await mayRead(row, accountId, acc))) throw checkError('not-found', 'There is no such check, or you cannot open it');
  return row;
}

/**
 * One event as this reader may see it, or nothing. Who may not see every ticket gets no gap and no total: both tell of the rest.
 * @param {import('./types.mjs').AuditEvent} e @param {Sees} may @param {ReturnType<typeof runFor>} view @returns {import('./types.mjs').AuditEvent[]}
 */
function eventFor(e, may, view) {
  if (e.type === 'run.started') return [{ ...e, data: { ...e.data, tickets: e.data.tickets.filter((t) => may(t.key)) } }];
  if (!view.all) {
    if (e.type === 'gap.found') return [];
    if (e.type === 'run.finished') { const { gaps, ...data } = e.data; return [{ ...e, data: { ...data, counts: countsOf(view.items) ?? noCounts() } }]; }
  }
  return !('key' in e.data) || may(String(e.data.key)) ? [e] : [];
}

/**
 * A run as one answer. A ticket's text goes only to the person who started the check; which tickets a colleague sees: readers.mjs.
 * @param {Deps} d @param {Row} row @param {string} accountId
 */
async function whole(d, row, accountId) {
  const mine = isMine(row, accountId);
  const view = runFor(row, await itemRows(d, row.id), await sees(d, row, accountId));
  const backlog = await progress(d, row, accountId);
  return { run: view.run, items: view.items.map((r) => toItem(mine ? r : { ...r, body: null })), gaps: view.all ? gapsOf(row) : [], ...(backlog ? { backlog } : {}) };
}

/** Whether a new check can start now, and why not. @param {Deps} d @param {string} accountId @param {Access} acc @returns {Promise<LiveState>} */
async function liveState(d, accountId, acc) {
  if (!d.model || !d.repo || !d.checkQueue) return { available: false, reason: 'unavailable' };
  const live = await liveRow(d);
  if (live) return { available: false, reason: 'busy', ...((await mayRead(live, accountId, acc)) ? { running: String(live.id) } : {}) };
  if (await quotaSpent(d)) return { available: false, reason: 'quota', resets_at: nextHour(d.now()) };
  const until = (await siteLimit(d)) ?? (await personLimit(d, deciderOf(accountId)));
  return until ? { available: false, reason: 'site-limit', resets_at: until } : { available: true };
}

/**
 * The newest run this person may read, by what the caller prefers: `wants` are conditions tried in turn. Every stored run is
 * looked at (LIMITS.runsKept), so other people's checks never push someone's own out of sight.
 * @param {Deps} d @param {string} accountId @param {Access} acc @param {string[]} wants SQL without values @param {string} [project]
 * @returns {Promise<Row | undefined>}
 */
async function newestRun(d, accountId, acc, wants, project) {
  for (const want of wants) {
    const rows = await d.db.query(`SELECT id, started_by, trusted, jira_project FROM audit_runs WHERE (started_by = ? OR trusted = 1) AND ${want}${project ? ' AND jira_project = ?' : ''} ORDER BY started_at DESC, id DESC LIMIT ${LIMITS.runsKept * 2}`,
      [deciderOf(accountId), ...(project ? [project] : [])]);
    for (const r of rows) if (await mayRead(r, accountId, acc)) return runRow(d, String(r.id));
  }
  return undefined;
}

/** The tickets a browser sent, checked and trimmed. @param {unknown} raw @param {number} limit @returns {Ticket[]} */
function sentTickets(raw, limit) {
  if (!Array.isArray(raw)) throw checkError('bad-input', 'tickets must be the list of the repository’s issues');
  /** @type {Map<string, Ticket>} */
  const out = new Map();
  for (const t of raw) {
    if (out.size >= limit) break;
    if (!t || typeof t !== 'object' || !str(t.key) || !str(t.title)) throw checkError('bad-input', 'every ticket needs a key and a title');
    const key = t.key.trim();
    if (!/^#?[A-Za-z0-9_-]{1,60}$/.test(key)) throw checkError('bad-input', `${oneLine(key, 60)} is not a ticket key`);
    if (out.has(key.toLowerCase())) continue;
    const url = typeof t.url === 'string' && t.url.length <= 500 && /^https:\/\/github\.com\/[^\s"<>]+$/.test(t.url) ? t.url : undefined;
    out.set(key.toLowerCase(), omitAbsent({ key, title: oneLine(t.title, 500), body: str(t.body) ? trimText(t.body, BODY_MAX) : undefined, url }));
  }
  return [...out.values()];
}

/** Jira tickets as the person. @param {Deps} d @param {string} jql @param {number} limit @returns {Promise<Ticket[]>} */
async function jiraTickets(d, jql, limit) {
  const found = await fromJira(d, (s) => s.tickets({ jql, limit }));
  return found.filter((t) => ISSUE_KEY_RE.test(t.ref)).slice(0, limit).map((t) => omitAbsent({ key: t.ref, title: oneLine(t.title, 500) || t.ref, body: str(t.body) ? trimText(t.body, BODY_MAX) : undefined, url: t.url || undefined }));
}

/** @param {Record<string, any>} p @returns {string} the issue key */
function issueKey(p) {
  const key = needStr(p, 'issue_key').toUpperCase();
  if (!ISSUE_KEY_RE.test(key)) throw checkError('bad-input', `${oneLine(key, 60)} is not a Jira issue key`);
  return key;
}

/** @param {string} key an issue key */
const projectOf = (key) => key.slice(0, key.lastIndexOf('-'));

/** @param {Access} acc @param {string} key */
async function needIssue(acc, key) {
  if (!(await acc.may('BROWSE_PROJECTS', { issueKey: key }))) throw checkError('not-found', `${key} does not exist, or you cannot open it`);
}

/**
 * The repository a single ticket is checked against: the project's own (readers.mjs), else the one this person last checked the
 * project with. @param {Deps} d @param {string} project @param {string} accountId @returns {Promise<string | undefined>}
 */
const lastRepo = async (d, project, accountId) => (await projectRepo(d, project)) ?? (await d.db.query(
  "SELECT repo FROM audit_runs WHERE source = 'jira' AND jira_project = ? AND started_by = ? AND head_sha IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1", [project, deciderOf(accountId)],
))[0]?.repo;

/**
 * The newest verdict on a Jira issue from a trusted run, or from one this person started. Only runs whose tickets the server
 * read from Jira itself count: a browser sends the tickets of a `github` run, so a key there proves nothing.
 * @param {Deps} d @param {string} key @param {string} [accountId] left out where no person asks: then trusted runs only
 * @returns {Promise<Row | undefined>}
 */
const newestVerdict = async (d, key, accountId) => (await d.db.query(
  `SELECT i.* FROM audit_items i JOIN audit_runs r ON r.id = i.run_id WHERE i.ticket_key = ? AND i.verdict IS NOT NULL AND r.source = 'jira' AND (r.trusted = 1${accountId ? ' OR r.started_by = ?' : ''}) ORDER BY i.checked_at DESC LIMIT 1`,
  [key, ...(accountId ? [deciderOf(accountId)] : [])],
))[0];

/** The live run that holds this Jira issue, when there is one this person may read. @param {Deps} d @param {string} key @param {string} accountId @param {Access} acc @returns {Promise<{run: Row, item: Row} | undefined>} */
async function liveCheckOf(d, key, accountId, acc) {
  const run = await liveRow(d);
  if (run?.source !== 'jira') return undefined;
  const item = (await d.db.query('SELECT * FROM audit_items WHERE run_id = ? AND ticket_key = ?', [run.id, key]))[0];
  return item && (await mayRead(run, accountId, acc)) ? { run, item } : undefined;
}

/** One issue against the repository named, or the one its project was last checked against. @param {Deps} d @param {string} key @param {string | undefined} repoUrl @param {string} accountId @param {Access} acc @returns {Promise<string>} */
async function startOne(d, key, repoUrl, accountId, acc) {
  await needIssue(acc, key);
  const live = await liveCheckOf(d, key, accountId, acc);
  if (live) return String(live.run.id);
  const project = projectOf(key);
  const repo = repoUrl ? parseRepo(repoUrl) : await lastRepo(d, project, accountId);
  if (!repo) throw checkError('no-repo', `Dowser does not know which repository ${project} belongs to yet. Run the backlog check for ${project} once, or name the repository`);
  const tickets = await jiraTickets(d, `key = "${key}"`, 1);
  if (!tickets.length) throw checkError('not-found', `${key} does not exist, or you cannot open it`);
  return startRun(d, { source: 'jira', repo, jiraProject: project, startedBy: deciderOf(accountId), tickets, trusted: await trustOf(d, project, repo, acc) });
}

/** @type {{[K in keyof AuditContract]: (d: Deps, p: Record<string, any>, accountId: string, acc: Access) => Promise<AuditContract[K][1]>}} */
export const AUDIT = {
  'audit.options': async (d, _p, accountId, acc) => {
    const live = await liveState(d, accountId, acc);
    /** @type {{key: string, name: string}[]} */
    let projects = [];
    try { projects = ((await d.jira?.listProjects()) ?? []).map(({ key, name }) => ({ key, name })); } catch (e) {
      if (consent(e)) throw e;
      logLine(d, { dowser: 'warn', what: 'check-projects-not-listed', error: errTag(e) }); // GitHub issues still work without them
    }
    const last = await newestRun(d, accountId, acc, ['tickets > 1', 'tickets <= 1']);
    /** @type {import('./types.mjs').Run | undefined} */
    let lastRun;
    try { lastRun = last ? runFor(last, await itemRows(d, last.id), await sees(d, last, accountId)).run : undefined; } catch (e) {
      if (consent(e)) throw e;
      logLine(d, { dowser: 'warn', what: 'check-last-run-not-shown', error: errTag(e) }); // the page works without it
    }
    return { projects, live, demo: DEMO, ...(lastRun ? { last_run: lastRun } : {}), can_close: CLOSE_BAR_MET, limits: { defaultTickets: LIMITS.defaultTickets, maxTickets: TICKETS_MAX } };
  },

  'audit.start': async (d, p, accountId, acc) => {
    const repo = parseRepo(p.repo_url);
    if (p.source !== 'jira' && p.source !== 'github') throw checkError('bad-input', 'source must be jira or github');
    if (p.limit !== undefined && (!Number.isInteger(p.limit) || p.limit < 1)) throw checkError('bad-input', 'limit must be a whole number from 1');
    const limit = Math.min(p.limit ?? LIMITS.defaultTickets, TICKETS_MAX);
    const project = optStr(p, 'jira_project');
    if (project !== undefined) {
      if (!PROJECT_RE.test(project)) throw checkError('bad-input', `${oneLine(project, 70)} is not a Jira project key`);
      if (!(await acc.may('BROWSE_PROJECTS', { projectKey: project }))) throw checkError('forbidden', `You cannot browse Jira project ${project}`);
    }
    /** @type {Ticket[]} */
    let tickets;
    if (p.source === 'jira') {
      if (!project) throw checkError('bad-input', 'Choose the Jira project to check');
      if (p.tickets !== undefined) throw checkError('bad-input', 'Jira tickets are read by Dowser itself; do not send them');
      const keys = await nextTickets(d, project, repo, accountId, limit);
      const found = keys.length ? await jiraTickets(d, `project = "${project}" AND key in (${keys.map((k) => `"${k}"`).join(', ')})`, keys.length) : [];
      tickets = found.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
      if (!tickets.length) throw checkError('no-tickets', `${project} has no open tickets to check`);
    } else {
      tickets = sentTickets(p.tickets, limit);
      if (!tickets.length) throw checkError('no-tickets', `${repo} has no open issues to check`);
    }
    if (p.example !== undefined && (p.example !== true || p.source !== DEMO.source || repo !== parseRepo(DEMO.repo_url))) throw checkError('bad-input', 'example is only for the example backlog');
    const gapsTo = p.example ? undefined : await gapTarget(d, repo, acc);
    return { run_id: await startRun(d, {
      source: p.source, repo, startedBy: deciderOf(accountId), tickets, ...(project ? { jiraProject: project } : {}), ...(gapsTo ? { gapsTo } : {}), ...(p.example ? { ref: EXAMPLE_REF } : {}),
      trusted: p.source === 'jira' && project !== undefined && (await trustOf(d, project, repo, acc)),
    }) };
  },

  'audit.events': async (d, p, accountId, acc) => {
    const after = p.after ?? 0;
    if (!Number.isInteger(after) || after < 0) throw checkError('bad-input', 'after must be a whole number from 0');
    // The status is read first: when it says the run is over, every event was already written.
    const run = await openRun(d, p, accountId, acc);
    const rows = await d.db.query(`SELECT seq, at_ms, type, data_json FROM audit_events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ${EVENTS_PAGE}`, [run.id, after]);
    const events = rows.map((r) => /** @type {import('./types.mjs').AuditEvent} */ ({ seq: Number(r.seq), at_ms: Number(r.at_ms), type: r.type, data: JSON.parse(r.data_json) }));
    /** @type {Sees} */
    let may = () => true;
    /** @type {ReturnType<typeof runFor> | undefined} */
    let view;
    if (events.length && !isMine(run, accountId)) { may = await sees(d, run, accountId); view = runFor(run, await itemRows(d, run.id), may); }
    // A full page may not be the last one: the run then still reads as running, so the caller asks again.
    const status = rows.length === EVENTS_PAGE && (run.status === 'done' || run.status === 'failed') ? 'running' : run.status;
    return { events: view ? events.flatMap((e) => eventFor(e, may, /** @type {NonNullable<typeof view>} */ (view))) : events, status, next: events.at(-1)?.seq ?? after };
  },

  'audit.get': async (d, p, accountId, acc) => whole(d, await openRun(d, p, accountId, acc), accountId),

  'audit.latest': async (d, p, accountId, acc) => {
    const project = optStr(p, 'jira_project');
    // a finished check says more than one that has just begun, and one over the backlog more than one about a single ticket
    const row = await newestRun(d, accountId, acc, ["status = 'done' AND tickets > 1", "status = 'done' AND tickets <= 1", "status IN ('queued', 'running') AND tickets > 1", "status IN ('queued', 'running') AND tickets <= 1"], project);
    return row ? whole(d, row, accountId) : { items: [], gaps: [] };
  },

  'audit.preview': async (d, p, accountId, acc) => {
    const run = await openRun(d, p, accountId, acc);
    return { text: await previewOf(d, run, needStr(p, 'key'), await sees(d, run, accountId)) };
  },

  'audit.apply': async (d, p, accountId, acc) => {
    const run = await openRun(d, p, accountId, acc);
    return applyRun(d, run, p, acc, await sees(d, run, accountId));
  },

  'audit.issue': async (d, p, accountId, acc) => {
    const key = issueKey(p);
    if (!(await acc.may('BROWSE_PROJECTS', { issueKey: key }))) return {};
    const repo = await lastRepo(d, projectOf(key), accountId);
    const found = (await liveCheckOf(d, key, accountId, acc)) ?? (await (async () => {
      const item = await newestVerdict(d, key, accountId);
      const run = item ? await runRow(d, item.run_id) : undefined;
      return item && run ? { item, run } : undefined;
    })());
    return { ...(found ? { item: toItem(found.item), run: runFor(found.run, await itemRows(d, found.run.id), await sees(d, found.run, accountId)).run } : {}), ...(repo ? { repo_url: repoUrlOf(repo) } : {}) };
  },

  'audit.check': async (d, p, accountId, acc) => ({ run_id: await startOne(d, issueKey(p), optStr(p, 'repo_url'), accountId, acc) }),
};

/** Jira's lozenge colours. */
const LOZENGE = Object.freeze({ built: 'success', contradicted: 'removed', real: 'inprogress', unclear: 'default' });

/**
 * The issue context panel's lozenge, read without a person: only the verdict word, and only from a trusted run.
 * @param {Deps} d @param {string} key @returns {Promise<{status?: {type: 'lozenge', value: {label: string, type: string}}}>}
 */
export async function issueStatus(d, key) {
  if (!ISSUE_KEY_RE.test(key)) return {};
  const v = /** @type {Verdict | undefined} */ ((await newestVerdict(d, key))?.verdict);
  return v ? { status: { type: 'lozenge', value: { label: WORDS[v], type: LOZENGE[v] } } } : {};
}

/**
 * The Rovo and Automation action `dowser_ticket_check`: the newest stored result when it is under a day old, else a new
 * one-ticket check, which it only says it started.
 * @param {Deps} d @param {Record<string, any>} a @param {string} accountId @param {Access} acc @returns {Promise<object>}
 */
export async function ticketCheck(d, a, accountId, acc) {
  const key = issueKey(a);
  await needIssue(acc, key);
  const item = await newestVerdict(d, key, accountId);
  const run = item && d.now().getTime() - Date.parse(item.checked_at) < FRESH_MS ? await runRow(d, item.run_id) : undefined;
  if (item && run) {
    const it = toItem(item);
    return omitAbsent({
      status: 'checked', issue_key: key, verdict: WORDS[/** @type {Verdict} */ (it.verdict)], confidence: it.confidence, headline: it.headline, checked_at: item.checked_at,
      repo_url: repoUrlOf(run.repo), quotes: it.quotes?.map((q) => ({ ...q, url: permalink(run.repo, run.head_sha, q.path, q.line) })),
    });
  }
  const runId = await startOne(d, key, optStr(a, 'repo_url'), accountId, acc);
  return { status: 'started', issue_key: key, run_id: runId, message: `The check of ${key} has started and has no result yet. It takes about a minute; ask again then.` };
}
