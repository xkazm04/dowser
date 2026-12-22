// @ts-check
// Which open tickets of a Jira project a check takes, and how far the checks have come. Both start from the keys Jira shows the
// person, so neither can name or count a ticket they cannot see.
import { AppError, ISSUE_KEY_RE, errTag } from '../util.mjs';
import { deciderOf } from '../verdicts.mjs';
import { logLine } from '../observe.mjs';
import { checkError } from './errors.mjs';
import { consent } from './readers.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 */

/** The most open tickets of a project that are looked at; a larger backlog gets no count. */
export const OPEN_MAX = 5000;
/** A ticket with a verdict this fresh waits until the others had their turn. */
const RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

/** A read of Jira as the person; what fails is said in plain words. @template T @param {Deps} d @param {(s: import('../ports.mjs').Sources) => Promise<T>} read @returns {Promise<T>} */
export async function fromJira(d, read) {
  if (!d.sources) throw checkError('unavailable', 'Jira is not reachable from here');
  try { return await read(d.sources); } catch (e) {
    if (e instanceof AppError || consent(e)) throw e;
    throw checkError('unavailable', `Jira did not list the tickets (${errTag(e)}); try again`);
  }
}

/** Keys of the open tickets this person can see, the one untouched for longest first. @param {Deps} d @param {string} project */
const openKeys = async (d, project) => (await fromJira(d, (s) => s.ticketKeys({ jql: `project = "${project}" AND statusCategory != Done ORDER BY updated ASC`, limit: OPEN_MAX + 1 })))
  .filter((k) => ISSUE_KEY_RE.test(k));

/**
 * When each ticket of a project last got a verdict against this repository, from the runs this person may see. The caller has
 * asked whether they may browse the project. @param {Deps} d @param {string} project @param {string} repo @param {string} accountId
 * @returns {Promise<Map<string, number>>}
 */
async function checkedAt(d, project, repo, accountId) {
  const rows = await d.db.query(
    `SELECT i.ticket_key, MAX(i.checked_at) AS at FROM audit_items i JOIN audit_runs r ON r.id = i.run_id
     WHERE r.source = 'jira' AND r.jira_project = ? AND LOWER(r.repo) = ? AND (r.trusted = 1 OR r.started_by = ?) AND i.verdict IS NOT NULL GROUP BY i.ticket_key`,
    [project, repo.toLowerCase(), deciderOf(accountId)],
  );
  return new Map(rows.map((r) => [String(r.ticket_key), Date.parse(r.at)]));
}

/**
 * The tickets the next check takes: those nobody has touched for longest, since they are the likeliest to be out of date. One
 * checked in the last 30 days comes only when there are not enough others, the longest-ago checked first.
 * @param {Deps} d @param {string} project @param {string} repo @param {string} accountId @param {number} limit @returns {Promise<string[]>}
 */
export async function nextTickets(d, project, repo, accountId, limit) {
  const open = await openKeys(d, project);
  const at = await checkedAt(d, project, repo, accountId);
  const since = d.now().getTime() - RECHECK_MS;
  const when = (/** @type {string} */ k) => at.get(k) ?? 0;
  const fresh = open.filter((k) => when(k) >= since).sort((a, b) => when(a) - when(b));
  return [...open.filter((k) => when(k) < since), ...fresh].slice(0, limit);
}

/**
 * How far the checks of a finished run's project have come, or nothing when it cannot be counted.
 * @param {Deps} d @param {Row} run @param {string} accountId @returns {Promise<import('./types.mjs').Backlog | undefined>}
 */
export async function progress(d, run, accountId) {
  if (run.status !== 'done' || run.source !== 'jira' || !run.jira_project) return undefined;
  try {
    const open = await openKeys(d, run.jira_project);
    if (open.length > OPEN_MAX) return undefined;
    const at = await checkedAt(d, run.jira_project, run.repo, accountId);
    return { open: open.length, checked: open.filter((k) => at.has(k)).length };
  } catch (e) {
    logLine(d, { dowser: 'warn', what: 'check-backlog-not-counted', error: errTag(e) }); // the result stands without it
    return undefined;
  }
}
