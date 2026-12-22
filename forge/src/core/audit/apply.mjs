// @ts-check
// What a person does with checked tickets: comment the proof, close with the proof, or make a Jira issue of a GitHub ticket or
// a gap. The model has no part in this. Each item is claimed by compare-and-set before Jira is asked, so a retry or a second
// tab never comments twice.
import { adfToText } from '../adf.mjs';
import { AppError, DuplicateKey, ISSUE_KEY_RE, errTag, optStr } from '../util.mjs';
import { logLine } from '../observe.mjs';
import { checkError } from './errors.mjs';
import { permalink, repoUrlOf } from './archive.mjs';
import { GAP_ORD, gapsOf, itemRows } from './runs.mjs';
import { claimOf, oneLine } from './text.mjs';
import { AUDIT_ACTIONS, LIMITS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 * @typedef {import('../ports.mjs').AdfNode} AdfNode
 * @typedef {import('../ports.mjs').AdfDoc} AdfDoc
 * @typedef {import('../access.mjs').Access} Access
 * @typedef {import('./types.mjs').ApplyResult} ApplyResult
 */

/**
 * Closing is offered only once the measured rate of false "already done" verdicts meets its bar (at most 5% on 40 or more
 * labelled cases; tools/audit-eval). Until then the proof is posted as a comment and a person closes the ticket.
 * Set by hand from the measurement, never by code.
 */
export const CLOSE_BAR_MET = false;

/** The UI words of the verdicts. */
export const WORDS = Object.freeze({ built: 'Already done', contradicted: 'Doesn’t match the code', real: 'Still real', unclear: 'Can’t tell' });

/** No new item starts after this long; the answer then carries `more: true` and the caller sends the rest again. */
export const APPLY_MS = 20_000;
/** The key of the n-th gap of a run (1-based, the order of `gaps`) for the `create` action. */
export const GAP_KEY_RE = /^gap:([1-9][0-9]?)$/;

/** @param {string} t @param {AdfNode[]} [marks] @returns {AdfNode} */
const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
/** @param {AdfNode[]} content @returns {AdfNode} */
const para = (content) => ({ type: 'paragraph', content });
/** @param {string} label @param {string} href @returns {AdfNode} */
const link = (label, href) => text(label, [{ type: 'link', attrs: { href } }]);

/** Quotes as ADF: a link to the exact line, then the line. @param {Row} run @param {{path: string, line: number, text: string}[]} quotes @returns {AdfNode[]} */
const quoteBlocks = (run, quotes) => quotes.flatMap((q) => [
  para([link(`${q.path}:${q.line}`, permalink(run.repo, run.head_sha, q.path, q.line))]),
  { type: 'codeBlock', attrs: {}, content: [text(q.text)] },
]);

/** @param {Row} run @param {Date} now @returns {AdfNode} */
const signed = (run, now) => para([
  text(`Checked by Dowser on ${now.toISOString().slice(0, 10)} against `), link(run.repo, repoUrlOf(run.repo)), text(` at ${String(run.head_sha).slice(0, 7)}. Each quoted line was found in the file.`),
]);

/** The measured rate of false "already done" verdicts: tools/audit-eval/held-out.json, held equal by a test. */
export const FALSE_BUILT = Object.freeze({ k: 3, n: 42 });

const WRONG = `Dowser can be wrong: in our test it called ${FALSE_BUILT.k} of ${FALSE_BUILT.n} unfinished tickets done.`;
/** What the reader of the comment can do about it, per verdict. */
const ENDINGS = Object.freeze({
  built: `If you agree, close this ticket. If not, leave it open and reply with what is missing. ${WRONG}`,
  contradicted: 'If you agree, change this ticket or close it. If not, leave it as it is and reply with what was missed. Dowser can be wrong.',
  real: 'This ticket stays open. If the work is done already, reply with where to find it. Dowser can be wrong.',
});
const CLOSED = `This ticket was closed with this comment. If that is wrong, open it again and reply with what is missing. ${WRONG}`;

/**
 * The comment that carries the proof; the page previews what this answers. @param {Row} run @param {Row} item with a verdict
 * other than `unclear` @param {Date} now @param {boolean} [closes] the ticket is closed right after it @returns {AdfDoc}
 */
export function proofComment(run, item, now, closes = false) {
  const verdict = /** @type {keyof typeof ENDINGS} */ (item.verdict);
  const word = verdict === 'built' ? 'Looks already done' : WORDS[verdict];
  return {
    type: 'doc', version: 1,
    content: [
      para([text(`${word}. `, [{ type: 'strong' }]), text(claimOf(verdict, item.headline))]),
      ...quoteBlocks(run, JSON.parse(item.quotes_json ?? '[]')),
      signed(run, now),
      para([text(closes ? CLOSED : ENDINGS[verdict])]),
    ],
  };
}

/** Whether a run can put comments on tickets at all. @param {Row} run */
function needPostable(run) {
  if (run.source !== 'jira') throw checkError('bad-input', 'These tickets are not in Jira; create an issue from one instead');
  if (!run.head_sha) throw checkError('bad-input', NO_CODE);
}

/** Why this ticket gets no comment, if so. @param {Row | undefined} item @param {string} key @returns {string | undefined} */
function noProof(item, key) {
  if (!item || Number(item.ord) >= GAP_ORD || !ISSUE_KEY_RE.test(key)) return NOT_HERE;
  return !item.verdict || item.verdict === 'unclear' || !JSON.parse(item.quotes_json ?? '[]').length ? 'There is no proof to post for this ticket' : undefined;
}

/** `audit.preview`: the comment of one ticket as text, nothing written; so also for tickets that are not in Jira, as the example's. @param {Deps} d @param {Row} run @param {string} key @param {import('./readers.mjs').Sees} may @returns {Promise<string>} */
export async function previewOf(d, run, key, may) {
  if (!run.head_sha) throw checkError('bad-input', NO_CODE);
  const item = may(key) ? await itemOf(d, run, key) : undefined;
  const no = noProof(item, key);
  if (no) throw checkError(no === NOT_HERE ? 'not-found' : 'bad-input', no);
  return adfToText(proofComment(run, /** @type {Row} */ (item), d.now()));
}

/**
 * `audit.apply` over one run the caller may read (index.mjs checks that).
 * @param {Deps} d @param {Row} run @param {Record<string, any>} p @param {Access} acc @param {import('./readers.mjs').Sees} may which tickets this person sees
 * @param {{canClose?: boolean}} [o] tests set it
 * @returns {Promise<{results: ApplyResult[], more?: true}>}
 */
export async function applyRun(d, run, p, acc, may, { canClose = CLOSE_BAR_MET } = {}) {
  const { action } = p;
  if (!AUDIT_ACTIONS.includes(action)) throw checkError('bad-input', `action must be one of ${AUDIT_ACTIONS.join(', ')}`);
  const keys = Array.isArray(p.keys) ? [...new Set(p.keys)] : [];
  if (!keys.length || keys.length > LIMITS.tickets || !keys.every((k) => typeof k === 'string' && k.length <= 64)) throw checkError('bad-input', `keys must name 1 to ${LIMITS.tickets} tickets`);
  if (!d.jira) throw checkError('unavailable', 'Jira is not reachable from here');
  if (action === 'close' && !canClose) throw checkError('forbidden', 'Closing is switched off until the check’s measured error rate is low enough. The proof can be posted as a comment');
  if (action !== 'create') needPostable(run);
  if (!run.head_sha) throw checkError('bad-input', NO_CODE);
  const target = action === 'create' ? await createTarget(d, run, optStr(p, 'jira_project'), acc) : undefined;

  // The gaps tell of code around every ticket of the run, so they are for a person who sees them all (index.mjs `whole`).
  const seesAll = (await itemRows(d, run.id)).every((r) => may(String(r.ticket_key)));
  const until = Date.now() + APPLY_MS;
  /** @type {ApplyResult[]} */
  const results = [];
  for (const key of keys) {
    if (results.length && Date.now() > until) return { results, more: true };
    // Asked before anything else about the ticket, and answered as for one that is not in the check: a refusal tells nothing.
    if (GAP_KEY_RE.test(key) ? !seesAll : !may(key)) { results.push({ key, ok: false, message: NOT_HERE }); continue; }
    try {
      results.push(target ? await createOne(d, run, key, target) : await postOne(d, run, key, action === 'close', acc));
    } catch (e) {
      if (/** @type {any} */ (e)?.name === 'NEEDS_AUTHENTICATION_ERR') throw e; // Forge shows its consent screen
      if (!(e instanceof AppError)) logLine(d, { dowser: 'warn', what: 'check-apply-failed', action, error: errTag(e) });
      results.push({ key, ok: false, message: e instanceof AppError ? e.message : refused(e) ? `Jira did not do it (${errTag(e)}); try again` : `Jira did not confirm it (${errTag(e)}). ${UNKNOWN}` });
    }
  }
  return { results };
}

/** @param {Deps} d @param {Row} run @param {string} key @returns {Promise<Row | undefined>} */
const itemOf = async (d, run, key) => (await d.db.query('SELECT * FROM audit_items WHERE run_id = ? AND ticket_key = ?', [run.id, key]))[0];

/**
 * Takes an item before Jira is asked. `posting` marks a claim whose outcome is not known yet. @param {Deps} d @param {Row} run @param {string} key @returns {Promise<string | undefined>} the claim's stamp
 */
async function claim(d, run, key) {
  const at = d.now().toISOString();
  const r = await d.db.exec("UPDATE audit_items SET applied_as = 'posting', applied_at = ? WHERE run_id = ? AND ticket_key = ? AND applied_at IS NULL", [at, run.id, key]);
  return r.affectedRows === 1 ? at : undefined;
}

/**
 * A definite no from Jira: nothing was written. A 5xx, a timeout or a broken connection is not one: Jira may have done it.
 * @param {unknown} e
 */
function refused(e) {
  if (e instanceof AppError) return e.code !== 'unavailable';
  const { status, name } = /** @type {any} */ (e) ?? {};
  return name === 'NEEDS_AUTHENTICATION_ERR' || (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408);
}

/**
 * Runs the Jira write of a claimed item. A refusal frees the claim; when nobody knows whether Jira did it, the claim stays,
 * because a second comment or issue is worse than a missing one.
 * @template T @param {Deps} d @param {Row} run @param {string} key @param {() => Promise<T>} write @returns {Promise<T>}
 */
async function claimed(d, run, key, write) {
  try { return await write(); } catch (e) {
    if (refused(e)) await d.db.exec("UPDATE audit_items SET applied_as = NULL, applied_at = NULL WHERE run_id = ? AND ticket_key = ? AND applied_as = 'posting'", [run.id, key]);
    throw e;
  }
}

const UNKNOWN = 'The comment or the issue may already be in Jira; look there before you do it by hand';
const NO_CODE = 'This check never read the code, so there is no proof to post';
const NOT_HERE = 'This ticket is not in this check, or you cannot see it';

/** Comment the proof, then close when asked. @param {Deps} d @param {Row} run @param {string} key @param {boolean} close @param {Access} acc @returns {Promise<ApplyResult>} */
async function postOne(d, run, key, close, acc) {
  const jira = /** @type {import('../ports.mjs').Jira} */ (d.jira);
  const no = (/** @type {string} */ message) => ({ key, ok: false, message });
  const item = await itemOf(d, run, key);
  const missing = noProof(item, key);
  if (!item || missing === NOT_HERE) return no(NOT_HERE);
  if (close && item.verdict !== 'built') return no('Only a ticket that is already done can be closed');
  if (missing) return no(missing);
  if (!(await acc.may('ADD_COMMENTS', { issueKey: key }))) return no(`You do not have permission to comment on ${key}`);
  if (close && !(await acc.may('TRANSITION_ISSUES', { issueKey: key }))) return no(`You do not have permission to move ${key}`);
  if (close && !jira.closeIssue) return no('Closing is not available here');

  if (await claim(d, run, key)) {
    await claimed(d, run, key, () => jira.addComment(key, proofComment(run, item, d.now(), close)));
    await d.db.exec("UPDATE audit_items SET applied_as = 'comment', applied_at = ? WHERE run_id = ? AND ticket_key = ?", [d.now().toISOString(), run.id, key]);
  } else {
    const now = await itemOf(d, run, key);
    if (now?.applied_as === 'posting') return no(`An earlier attempt did not finish. ${UNKNOWN}`);
    if (!close || now?.applied_as === 'close') return { key, ok: true, message: now?.applied_as === 'close' ? 'Already closed with the proof' : 'The proof is already on the ticket' };
  }
  if (!close) return { key, ok: true };
  try {
    await /** @type {NonNullable<typeof jira.closeIssue>} */ (jira.closeIssue)(key);
  } catch (e) {
    if (/** @type {any} */ (e)?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
    return no(`The proof is on the ticket, but it was not closed: ${e instanceof AppError ? e.message : `Jira did not do it (${errTag(e)}); try again`}`);
  }
  await d.db.exec("UPDATE audit_items SET applied_as = 'close', applied_at = ? WHERE run_id = ? AND ticket_key = ?", [d.now().toISOString(), run.id, key]);
  return { key, ok: true };
}

/**
 * The Jira project and issue type new issues go to: the project named with the call, else the run's own, else the only one
 * the person can see. The app creates the issue, so the person must be allowed to create one there themselves.
 * @param {Deps} d @param {Row} run @param {string | undefined} asked @param {Access} acc
 */
async function createTarget(d, run, asked, acc) {
  const projects = await /** @type {import('../ports.mjs').Jira} */ (d.jira).listProjects();
  const projectKey = asked ?? run.jira_project ?? (projects.length === 1 ? projects[0].key : undefined);
  if (!projectKey) throw checkError('bad-input', 'Choose the Jira project the issue goes to');
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(projectKey)) throw checkError('bad-input', `${oneLine(projectKey, 70)} is not a Jira project key`);
  if (!(await acc.may('CREATE_ISSUES', { projectKey }))) throw checkError('forbidden', `You do not have permission to create issues in ${projectKey}`);
  const types = projects.find((p) => p.key === projectKey)?.issue_types ?? [];
  const type = ['task', 'story'].map((n) => types.find((t) => t.name.toLowerCase() === n)).find(Boolean) ?? types[0];
  if (!type) throw checkError('bad-input', `${projectKey} has no issue type to create`);
  return { projectKey, issueTypeId: type.id };
}

/** A Jira issue from a GitHub ticket or a gap. @param {Deps} d @param {Row} run @param {string} key @param {{projectKey: string, issueTypeId: string}} target @returns {Promise<ApplyResult>} */
async function createOne(d, run, key, target) {
  const jira = /** @type {import('../ports.mjs').Jira} */ (d.jira);
  const no = (/** @type {string} */ message) => ({ key, ok: false, message });
  const n = GAP_KEY_RE.exec(key)?.[1];
  let item = await itemOf(d, run, key);
  /** @type {string} */
  let summary;
  /** @type {AdfNode[]} */
  let content;
  if (n) {
    const gap = gapsOf(run)[Number(n) - 1];
    if (!gap) return no('This check found no such thing');
    if (gap.ref) return no(`This is ${gap.ref} in the Dowser inbox; accept it there to create the issue`);
    summary = gap.title;
    content = [para([text(gap.why)]), ...quoteBlocks(run, [{ path: gap.path, line: gap.line, text: gap.quote }]), signed(run, d.now())];
    if (!item) {
      // The claim needs a row: this one stands past the tickets (GAP_ORD) and every ticket read leaves it out.
      try { await d.db.exec('INSERT INTO audit_items (run_id, ticket_key, ord, title) VALUES (?, ?, ?, ?)', [run.id, key, GAP_ORD + Number(n), gap.title]); } catch (e) { if (!(e instanceof DuplicateKey)) throw e; }
    }
  } else {
    if (!item || Number(item.ord) >= GAP_ORD) return no(NOT_HERE);
    if (run.source !== 'github') return no('This ticket is a Jira issue already');
    if (item.verdict === 'built') return no('This is already done, so it needs no issue');
    summary = oneLine(item.title, 250);
    const quotes = JSON.parse(item.quotes_json ?? '[]');
    content = [
      ...(item.body ? [para([text(oneLine(item.body, 2000))])] : []),
      ...(item.url ? [para([text('From '), link(`${run.repo} ${key}`, item.url)])] : []),
      ...(item.verdict ? [para([text(`${WORDS[/** @type {keyof typeof WORDS} */ (item.verdict)]}. `, [{ type: 'strong' }]), text(item.headline)]), ...quoteBlocks(run, quotes)] : []),
      ...(quotes.length ? [signed(run, d.now())] : []),
    ];
    if (!content.length) content = [para([text(summary)])];
  }
  if (!(await claim(d, run, key))) {
    item = await itemOf(d, run, key);
    if (item?.applied_issue) return { key, ok: true, message: `Already created as ${item.applied_issue}`, issue_key: item.applied_issue };
    return no(`An earlier attempt did not finish. ${UNKNOWN}`);
  }
  const made = await claimed(d, run, key, () => jira.createIssue({ ...target, summary, description: { type: 'doc', version: 1, content } }));
  await d.db.exec("UPDATE audit_items SET applied_as = 'create', applied_at = ?, applied_issue = ? WHERE run_id = ? AND ticket_key = ?", [d.now().toISOString(), made.key, run.id, key]);
  return { key, ok: true, issue_key: made.key };
}
