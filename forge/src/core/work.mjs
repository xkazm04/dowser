// @ts-check
// The agent work queue (moonshot 2026-11-04, idea 2; additive to forge-mcp-2). A person's Accept turns a proposal
// into work; these three tools let any coding agent connected to the rovo:mcp server pick that work up and say how
// it is going, without a person copying it across:
//  - dowser_work_list {project_key, queue: open|all}: the accepted items, oldest decision first; `open` leaves out
//    what Jira already reports delivered or abandoned (core/delivery.mjs). Each with its latest work status.
//  - dowser_work_get {ref}: the brief - the card (body, evidence linked to the scanned commit), its Jira issue, and
//    `done_when`: the quoted lines that must be gone (role `change`, or no role) and, after them, the lines that must
//    still be there (role `keep`: a plug-in place, the code a doc must match), which the skill's `delivery` re-check
//    verifies on the next scan.
//  - dowser_work_report {ref, status, note?, url?}: started | pr_open | done | blocked, appended to `work_reports`
//    (v028) and left as a comment on the Jira issue.
// Only accepted items are work: an open item has not had its human decision, so it is refused.
// One more queue (L1, "Ask for proof"; additive): a reviewer who doubts a card snoozes it as an ASK, a question
// pre-filled from the card's falsifier. `dowser_work_list {queue: 'questions'}` lists the asks no report has answered,
// `dowser_work_get` serves one with its question, and `dowser_work_report {status: done | blocked, note}` answers it:
// the report is appended and the snoozed card reopens (compare-and-set on `status = 'snoozed'`), showing the answer.
import { cardOf } from './cards.mjs';
import { deliveriesOf } from './delivery.mjs';
import { askAnswersOf, findProposal, needInbox, nextCounter, toProposal } from './store.mjs';
import { AppError, errTag, needStr, omitAbsent, optStr } from './util.mjs';
import { namesOf } from './names.mjs';

/** @typedef {import('./ports.mjs').Deps} Deps */
/** @typedef {import('./ports.mjs').AdfDoc} AdfDoc */

export const WORK_STATUSES = /** @type {const} */ (['started', 'pr_open', 'done', 'blocked']);
/** The statuses that answer an ask: `done` = checked, `blocked` = cannot be checked locally. */
export const ANSWER_STATUSES = /** @type {const} */ (['done', 'blocked']);
export const WORK_PAGE = 50;
const NOTE_MAX = 2000;

/**
 * The newest work report per item.
 * @param {Deps} deps
 * @param {number[]} ids
 * @returns {Promise<Map<number, Record<string, any>>>}
 */
async function latestReports(deps, ids) {
  if (!ids.length) return new Map();
  const rows = await deps.db.query(`SELECT * FROM work_reports WHERE proposal_id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`, ids);
  return new Map(rows.map((r) => [Number(r.proposal_id), r]));
}

/**
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 */
export async function workList(deps, args) {
  const projectKey = needStr(args, 'project_key');
  const queue = args.queue;
  if (queue !== 'open' && queue !== 'all' && queue !== 'questions') throw new AppError('bad-input', 'queue is open (not yet delivered), all, or questions (asks to answer)');
  await needInbox(deps.db, projectKey);
  if (queue === 'questions') return questionList(deps, projectKey);
  const rows = (await deps.db.query(
    "SELECT * FROM proposals WHERE project_key = ? AND status = 'accepted' ORDER BY decided_at, id", [projectKey])).map(toProposal);
  const ids = rows.map((p) => p.id);
  const fate = await deliveriesOf(deps.db, ids);
  const work = await latestReports(deps, ids);
  const items = rows
    .filter((p) => queue === 'all' || !['delivered', 'abandoned'].includes(String(fate.get(p.id)?.jira_state ?? '')))
    .map((p) => {
      const rec = /** @type {Record<string, any>} */ (p.record ?? {});
      const dv = fate.get(p.id);
      return omitAbsent({
        ref: p.ref, fp: p.fp, title: p.title, lens: p.lens, score: typeof rec.score === 'number' ? rec.score : undefined,
        issue_ref: p.issue_ref, issue_url: p.issue_url, decided_at: p.decided_at,
        delivery: dv?.jira_state ?? undefined, code_state: dv?.code_state ?? undefined,
        work_status: work.get(p.id)?.status ?? undefined,
      });
    });
  return items.length > WORK_PAGE ? { items: items.slice(0, WORK_PAGE), more: true } : { items };
}

/**
 * The "Falsified if:" line of a card body's Evaluation section, as the producer wrote it, or undefined.
 * @param {unknown} body
 */
export function falsifierOf(body) {
  const text = String(body ?? '');
  const at = text.search(/^##[ \t]+Evaluation[ \t]*$/im);
  if (at < 0) return undefined;
  const section = text.slice(at).split(/^##[ \t]+/m)[1] ?? '';
  const m = /^\s*(?:[-*]\s+)?(?:\*\*)?falsified if(?:\*\*)?\s*:(?:\*\*)?\s*(.+?)\s*$/im.exec(section);
  return m ? m[1] : undefined;
}

/** @param {Deps} deps @param {import('./store.mjs').ProposalRow[]} ps */
const answersOf = (deps, ps) => askAnswersOf(deps.db, ps);

/**
 * `queue: 'questions'`: the asks no report has answered yet, oldest first - snoozed as an ask, or reopened by unrelated
 * growth before an answer came (new evidence is not the answer to the question).
 * @param {Deps} deps @param {string} projectKey
 */
async function questionList(deps, projectKey) {
  const rows = (await deps.db.query(
    "SELECT * FROM proposals WHERE project_key = ? AND ask IS NOT NULL AND status IN ('snoozed', 'open') ORDER BY decided_at, id", [projectKey])).map(toProposal);
  const answered = await answersOf(deps, rows);
  const items = rows.filter((p) => !answered.has(p.id)).map((p) => omitAbsent({
    ref: p.ref, fp: p.fp, title: p.title, lens: p.lens, status: p.status, question: p.ask, falsified_if: falsifierOf(p.record?.body),
    asked_at: p.decided_at,
  }));
  return items.length > WORK_PAGE ? { items: items.slice(0, WORK_PAGE), more: true } : { items };
}

/**
 * The item `ref` when it carries an ask (snoozed as one, or reopened since), else undefined.
 * @param {Deps} deps @param {string} ref
 */
async function askedItem(deps, ref) {
  const p = await findProposal(deps.db, ref);
  return p.ask && (p.status === 'snoozed' || p.status === 'open') ? p : undefined;
}

/**
 * The accepted item `ref`, or bad-input.
 * @param {Deps} deps
 * @param {string} ref
 */
async function acceptedItem(deps, ref) {
  const p = await findProposal(deps.db, ref);
  if (p.status !== 'accepted' || !p.issue_ref) throw new AppError('bad-input', `${p.ref} is ${p.status}, not accepted work: only a person's Accept makes an item work`);
  return p;
}

/**
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 */
export async function workGet(deps, args) {
  const asked = await askedItem(deps, needStr(args, 'ref'));
  if (asked) {
    const card = await cardOf(deps.db, asked);
    const answer = (await answersOf(deps, [asked])).get(asked.id);
    return omitAbsent({ card, question: asked.ask, falsified_if: falsifierOf(asked.record?.body), asked_at: asked.decided_at,
      answered: answer ? omitAbsent({ status: answer.status, note: answer.note, at: answer.at }) : undefined });
  }
  const p = await acceptedItem(deps, needStr(args, 'ref'));
  const card = await cardOf(deps.db, p);
  const quoted = (card.evidence ?? [])
    .filter((/** @type {any} */ e) => (e.type === 'code' || e.type === 'doc') && typeof e.quote === 'string' && e.quote.trim());
  const done = [
    ...quoted.filter((/** @type {any} */ e) => e.role !== 'keep').map((/** @type {any} */ e) => `${e.ref} no longer contains: ${e.quote}`),
    ...quoted.filter((/** @type {any} */ e) => e.role === 'keep').map((/** @type {any} */ e) => `${e.ref} still contains: ${e.quote}`),
  ];
  return omitAbsent({ card, issue_ref: p.issue_ref, issue_url: p.issue_url, done_when: done.length ? done : undefined });
}

/**
 * The comment a report leaves on the Jira issue. It names the person the agent works for, never their raw account
 * id: their display name when the Users port knows it, else an ADF mention, which Jira renders as the name.
 * @param {string} ref @param {string} by @param {string} status @param {string | undefined} note @param {string | undefined} url
 * @param {string | undefined} name  the display name of `by`, when known
 * @returns {AdfDoc}
 */
function reportComment(ref, by, status, note, url, name) {
  /** @type {any[]} */
  const content = [{ type: 'text', text: `Dowser ${ref}: ${status.replace('_', ' ')}${note ? ` - ${note}` : ''}` }];
  if (url) content.push({ type: 'text', text: ' ' }, { type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] });
  const account = by.startsWith('forge:') ? by.slice('forge:'.length) : undefined;
  if (name) content.push({ type: 'text', text: ` (reported by a coding agent for ${name})` });
  else if (account) content.push({ type: 'text', text: ' (reported by a coding agent for ' }, { type: 'mention', attrs: { id: account } }, { type: 'text', text: ')' });
  else content.push({ type: 'text', text: ` (reported by ${by})` });
  return /** @type {AdfDoc} */ ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content }] });
}

/**
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 * @param {string} by  the caller as a decider (`forge:<account>`)
 */
export async function workReport(deps, args, by) {
  const asked = await askedItem(deps, needStr(args, 'ref'));
  if (asked) return answerAsk(deps, asked, args, by);
  const p = await acceptedItem(deps, needStr(args, 'ref'));
  const status = args.status;
  if (!(/** @type {readonly unknown[]} */ (WORK_STATUSES)).includes(status)) throw new AppError('bad-input', `status is one of ${WORK_STATUSES.join('|')}`);
  const note = optStr(args, 'note');
  if (note && note.length > NOTE_MAX) throw new AppError('bad-input', `note is at most ${NOTE_MAX} characters`);
  const url = optStr(args, 'url');
  if (url && !/^https:\/\/[^\s]+$/.test(url)) throw new AppError('bad-input', 'url must be an https link (a pull request, a build)');
  if (!deps.jira) throw new AppError('unavailable', 'Jira is not reachable from this module');
  const at = deps.now().toISOString();
  try {
    const name = (await namesOf(deps, [by]))[by];
    await deps.jira.addComment(/** @type {string} */ (p.issue_ref), reportComment(p.ref, by, String(status), note, url, name));
  } catch (e) {
    throw new AppError('unavailable', `Jira did not take the comment on ${p.issue_ref} (${errTag(e)}); nothing was recorded`);
  }
  await deps.db.exec('INSERT INTO work_reports (id, proposal_id, project_key, status, note, url, by_who, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [await nextCounter(deps.db, 'work_reports'), p.id, p.project_key, status, note ?? null, url ?? null, by, at]);
  return { report: omitAbsent({ ref: p.ref, issue_ref: p.issue_ref, status, note, url, by, at }) };
}

/**
 * The answer to an ask: `done` (checked; the note says what was found) or `blocked` (cannot be checked locally; the note
 * says why), note required. Appended to `work_reports`; there is no Jira issue yet, so no comment. A snoozed ask then
 * reopens by compare-and-set on `status = 'snoozed'`; an ask already reopened by a push stays open and now shows the
 * answer. The same answer sent again changes nothing (no second row).
 * @param {Deps} deps @param {import('./store.mjs').ProposalRow} p @param {Record<string, unknown>} args @param {string} by
 */
async function answerAsk(deps, p, args, by) {
  const status = args.status;
  if (!(/** @type {readonly unknown[]} */ (ANSWER_STATUSES)).includes(status)) {
    throw new AppError('bad-input', `${p.ref} is an ask: answer it with status done (checked) or blocked (cannot check locally), and a note`);
  }
  const note = optStr(args, 'note');
  if (!note) throw new AppError('bad-input', `an answer to ${p.ref}'s question needs a note: what the check found, or why it cannot run`);
  if (note.length > NOTE_MAX) throw new AppError('bad-input', `note is at most ${NOTE_MAX} characters`);
  const url = optStr(args, 'url');
  if (url && !/^https:\/\/[^\s]+$/.test(url)) throw new AppError('bad-input', 'url must be an https link (a pull request, a build)');
  const prior = (await answersOf(deps, [p])).get(p.id);
  if (prior && prior.status === status && prior.note === note) {
    return { report: omitAbsent({ ref: p.ref, status, note, url: prior.url ?? undefined, by: String(prior.by_who), at: String(prior.at) }), reopened: false };
  }
  const at = deps.now().toISOString();
  await deps.db.exec('INSERT INTO work_reports (id, proposal_id, project_key, status, note, url, by_who, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [await nextCounter(deps.db, 'work_reports'), p.id, p.project_key, status, note, url ?? null, by, at]);
  const r = await deps.db.exec("UPDATE proposals SET status = 'open', reopened = 1, change_kind = 'reopened' WHERE id = ? AND status = 'snoozed'", [p.id]);
  return { report: omitAbsent({ ref: p.ref, status, note, url, by, at }), reopened: r.affectedRows === 1 };
}
