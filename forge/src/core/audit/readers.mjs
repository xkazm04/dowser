// @ts-check
// Who sees what of a check. The person who started a run sees all of it. Other people see it only when the run is `trusted`,
// they may browse its Jira project, and then only the tickets Jira shows them (an issue security level can hide one).
//
// Trusted: whoever starts a check chooses the repository, and with it the answers. So a run speaks to other people only when a
// administrator of the project or of Jira started it, or when it read the repository such a run had already set for the project. It is decided
// once, when the run starts, and stored on its row. A run over GitHub issues is never trusted: the browser sends its tickets.
import { AppError, errTag } from '../util.mjs';
import { deciderOf } from '../verdicts.mjs';
import { logLine } from '../observe.mjs';
import { checkError } from './errors.mjs';
import { countsOf, itemRows, toRun } from './runs.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 * @typedef {import('../access.mjs').Access} Access
 * @typedef {(key: string) => boolean} Sees
 */

export const consent = (/** @type {unknown} */ e) => /** @type {any} */ (e)?.name === 'NEEDS_AUTHENTICATION_ERR';

/** @param {Row} run @param {string} accountId */
export const isMine = (run, accountId) => run.started_by === deciderOf(accountId);

/** @param {Row} run with started_by, trusted and jira_project @param {string} accountId @param {Access} acc @returns {Promise<boolean>} */
export const mayRead = async (run, accountId, acc) => isMine(run, accountId)
  || Boolean(Number(run.trusted) === 1 && run.jira_project && (await acc.may('BROWSE_PROJECTS', { projectKey: run.jira_project })));

/** The repository trusted runs set for a project: the newest one that could be read. @param {Deps} d @param {string} project @returns {Promise<string | undefined>} */
export const projectRepo = async (d, project) => (await d.db.query(
  "SELECT repo FROM audit_runs WHERE source = 'jira' AND jira_project = ? AND trusted = 1 AND head_sha IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1", [project],
))[0]?.repo;

/** Whether a run over Jira tickets that starts now is trusted. @param {Deps} d @param {string} project @param {string} repo @param {Access} acc @returns {Promise<boolean>} */
export async function trustOf(d, project, repo, acc) {
  if ((await projectRepo(d, project))?.toLowerCase() === repo.toLowerCase()) return true;
  // On a new site the person who set it up is often a Jira administrator only: Jira answers no for the project itself.
  try { return (await acc.may('ADMINISTER_PROJECTS', { projectKey: project })) || (await acc.may('ADMINISTER')); } catch (e) {
    if (consent(e)) throw e;
    logLine(d, { dowser: 'warn', what: 'check-trust-not-read', error: errTag(e) }); // the run then speaks to its starter only
    return false;
  }
}

/**
 * Which of a run's tickets this reader may see. Jira unreadable throws: a ticket is never shown because it could not be checked.
 * @param {Deps} d @param {Row} run @param {string} accountId @returns {Promise<Sees>}
 */
export async function sees(d, run, accountId) {
  if (isMine(run, accountId)) return () => true;
  if (!d.jira) throw checkError('unavailable', 'Jira is not reachable from here');
  const keys = (await itemRows(d, run.id)).map((r) => String(r.ticket_key));
  /** @type {Record<string, unknown>} */
  let shown;
  try { shown = await d.jira.issueStatuses(keys); } catch (e) {
    if (e instanceof AppError || consent(e)) throw e;
    throw checkError('unavailable', `Jira did not say which tickets you may see (${errTag(e)}); try again`);
  }
  return (key) => Object.hasOwn(shown, key);
}

/**
 * A run as this reader may see it. Its numbers cover the tickets they see: a total would tell them how many are hidden, and
 * what the check said about those.
 * @param {Row} row @param {Row[]} items the run's tickets @param {Sees} may
 * @returns {{run: import('./types.mjs').Run, items: Row[], all: boolean}}
 */
export function runFor(row, items, may) {
  const seen = items.filter((r) => may(String(r.ticket_key)));
  const all = seen.length === items.length;
  const { counts: stored, ...run } = toRun(row);
  const counts = all && stored ? stored : countsOf(seen); // while it runs: the verdicts so far
  if (!all) {
    run.tickets = seen.length;
    if (row.status === 'done' && run.error) run.error = { code: run.error.code, message: 'This check ended early, so some tickets have no answer.' };
  }
  return { run: counts ? { ...run, counts } : run, items: seen, all };
}
