// @ts-check
// The card the Custom UI and the Rovo agent read: the stored proposal record plus inbox state and its evidence
// with links (F2). Read-side queries: the inbox (F8 run-diff groups), one card, the panel, the byline.
import { evidenceKey, parseRef } from '../shared/fingerprint.mjs';
import { areasOfProposal } from './areas.mjs';
import { deliveriesOf } from './delivery.mjs';
import { withNames } from './names.mjs';
import { nextBundledRun } from './sample-bundle.mjs';
import { askAnswersOf, evidenceOf, evidenceOfMany, evidenceRefsOfMany, findProposal, getInbox, inboxRowsByKey, isSampleKey, itemScope, listInboxRows, roleOf, toProposal } from './store.mjs';
import { AppError, omitAbsent, sha256 } from './util.mjs';
import { INBOX_STATUSES, PAGE_SIZE } from './types.mjs';
import { LENSES, isOneOf } from '../shared/model.mjs';

/**
 * @typedef {import('./ports.mjs').Db} Db
 * @typedef {import('./ports.mjs').Row} Row
 * @typedef {import('./store.mjs').ProposalRow} ProposalRow
 * @typedef {import('./store.mjs').EvidenceRow} EvidenceRow
 * @typedef {import('./types.mjs').Card} Card
 * @typedef {import('./types.mjs').CardEvidence} CardEvidence
 * @typedef {import('./types.mjs').CardDelta} CardDelta
 * @typedef {import('./types.mjs').CardDecision} CardDecision
 * @typedef {import('./types.mjs').CardAnswer} CardAnswer
 * @typedef {import('./types.mjs').Verdict} Verdict
 * @typedef {import('./types.mjs').InboxGroup} InboxGroup
 * @typedef {import('./types.mjs').InboxSummary} InboxSummary
 * @typedef {import('./types.mjs').InboxStatus} InboxStatus
 */

/**
 * The web link of a code/doc evidence ref at a revision (F2): GitHub `<repo>/blob/<sha>/<path>#L<line>`,
 * Bitbucket `<repo>/src/<sha>/<path>#lines-<line>`; undefined for any other host, or without repo/sha.
 * @param {string | undefined} repoUrl
 * @param {string | undefined} sha
 * @param {string} ref
 * @returns {string | undefined}
 */
export function codeLink(repoUrl, sha, ref) {
  if (!repoUrl || !sha) return undefined;
  /** @type {URL} */
  let u;
  try { u = new URL(repoUrl); } catch { return undefined; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  const repo = `${u.origin}${u.pathname.replace(/\.git$/, '').replace(/\/+$/, '')}`;
  const { path, line } = parseRef(ref);
  const p = path.split('/').map(encodeURIComponent).join('/');
  const host = u.hostname.toLowerCase();
  if (host === 'github.com') return `${repo}/blob/${sha}/${p}${line ? `#L${line}` : ''}`;
  if (host === 'bitbucket.org') return `${repo}/src/${sha}/${p}${line ? `#lines-${line}` : ''}`;
  return undefined;
}

/**
 * @param {EvidenceRow} e
 * @param {string | undefined} repoUrl
 * @param {Record<string, string>} [roles]  the record's `evidence_roles`: the item's done role, when it has one
 * @returns {CardEvidence}
 */
export function cardEvidence(e, repoUrl, roles) {
  const link = e.type === 'code' || e.type === 'doc' ? codeLink(repoUrl, e.head_sha, e.ref) : e.url;
  return /** @type {CardEvidence} */ (omitAbsent({ type: e.type, ref: e.ref, url: e.url, quote: e.quote, link, role: roleOf(roles, e) }));
}

/**
 * Why an open card is back (F3, F8), from the rows already read: which of its evidence rows are new, and the delta.
 * Reopened: the rows added after the decision (`added_at > decided_at`), and the decision as the row still holds it;
 * the row says `open` now, so the prior status is derived from the stamp (a reason means rejected, else snoozed: only
 * those two reopen). Grew: the rows of the push that grew it (`added_run_id = last_run_id`, a run after the first).
 * A card first seen in its push, and every decided card, has no delta.
 * An ask's answer (`answer`, the newest done/blocked work report since the asking decision) rides on a reopened card's delta.
 * @param {ProposalRow} p
 * @param {EvidenceRow[]} evidence
 * @param {Record<string, any>} [answer]
 * @returns {{delta?: CardDelta, isNew: (e: EvidenceRow) => boolean}}
 */
export function deltaOf(p, evidence, answer) {
  const none = { isNew: () => false };
  if (p.status !== 'open') return none;
  if (p.change_kind === 'reopened' && p.decided_at) {
    const since = p.decided_at;
    const isNew = (/** @type {EvidenceRow} */ e) => e.added_at > since;
    const decision = /** @type {CardDecision} */ (omitAbsent({
      status: p.reason ? 'rejected' : 'snoozed', reason: p.reason, note: p.note, decided_by: p.decided_by, decided_at: p.decided_at,
      snooze_until: p.reason ? undefined : p.snooze_until, ask: p.reason ? undefined : p.ask,
    }));
    // an ask's answer (core/work.mjs): the agent's word; new evidence beside it is counted in new_evidence
    const ans = answer && p.ask ? /** @type {CardAnswer} */ (omitAbsent({ status: answer.status, note: String(answer.note ?? ''), at: String(answer.at), url: answer.url })) : undefined;
    return { delta: /** @type {CardDelta} */ (omitAbsent({ since: 'decision', new_evidence: evidence.filter(isNew).length, decision, answer: ans })), isNew };
  }
  if (p.change_kind === 'grew' && p.last_run_id !== p.first_run_id) {
    const isNew = (/** @type {EvidenceRow} */ e) => e.added_run_id === p.last_run_id;
    const n = evidence.filter(isNew).length;
    if (n > 0) return { delta: { since: 'previous-push', new_evidence: n }, isNew };
  }
  return none;
}

/**
 * The card's content revision: what an accepted issue is built from, and nothing else - the title, the rationale and
 * body, and the set of evidence keys (shared evidenceKey, so a re-push of the same quotes is the same set). Timestamps,
 * badges, scores and the push that last touched the card do not move it, so an identical re-push keeps the revision.
 * Four dot-separated parts (title, write-up, evidence keys, evidence count) let `revisionChange` name what moved.
 * @param {ProposalRow} p
 * @param {{type: string, ref: string, quote?: string}[]} evidence
 * @returns {string}
 */
export function revisionOf(p, evidence) {
  const h = (/** @type {string} */ s) => sha256(s).slice(0, 10);
  const keys = evidence.map((e) => evidenceKey(e).key).sort();
  return [h(p.title), h(`${p.record.rationale ?? ''}\n${p.record.body ?? ''}`), h(keys.join('\n')), String(keys.length)].join('.');
}

/** @param {string} r */
const REVISION_RE = /^[0-9a-f]{10}\.[0-9a-f]{10}\.[0-9a-f]{10}\.\d{1,6}$/;
export const isRevision = (/** @type {unknown} */ r) => typeof r === 'string' && REVISION_RE.test(r);

/**
 * What changed between the revision a person previewed (`seen`) and the card now (`now` = revisionOf), in words, or ''
 * when nothing did.
 * @param {ProposalRow} p @param {string} seen @param {string} now
 */
export function revisionChange(p, seen, now) {
  if (seen === now) return '';
  const [t0, b0, e0, n0] = seen.split('.');
  const [t1, b1, e1, n1] = now.split('.');
  const parts = [];
  if (t0 !== t1) parts.push(`the title is now "${p.title}"`);
  if (b0 !== b1) parts.push('the write-up changed');
  if (e0 !== e1) parts.push(n0 === n1 ? `the evidence changed (${n1} items)` : `the evidence changed (${n0} -> ${n1} items)`);
  return parts.join('; ');
}

/**
 * The code state of a card from its delivery row (inbox C3): `code_found` of `code_total` quoted lines still in the
 * code at `code_sha` (when known), checked `code_at`, and the set of evidence keys no longer found; undefined when
 * the skill has reported no re-check for it.
 * @param {Row | undefined} dv
 * @returns {{code_found: number, code_total: number, code_at?: string, code_sha?: string, gone: Set<string>} | undefined}
 */
export function codeStateOf(dv) {
  if (!dv || dv.code_state === null || dv.code_state === undefined || dv.code_total === null || dv.code_total === undefined) return undefined;
  /** @type {string[]} */
  let gone = [];
  try { gone = dv.code_gone ? JSON.parse(String(dv.code_gone)) : []; } catch { /* unreadable: none marked */ }
  return /** @type {any} */ (omitAbsent({ code_found: Number(dv.code_found), code_total: Number(dv.code_total), code_at: dv.code_at ?? undefined,
    code_sha: dv.code_sha ?? undefined, gone: new Set(gone) }));
}

/**
 * @param {ProposalRow} p
 * @param {EvidenceRow[]} evidence
 * @param {string | undefined} repoUrl
 * @param {Row} [delivery]  the card's delivery row, when read: its code state (inbox C3)
 * @param {Record<string, any>} [answer]  the answer to the card's ask (store.mjs askAnswersOf), when it has one
 * @returns {Card}
 */
export function toCard(p, evidence, repoUrl, delivery, answer) {
  const { delta, isNew } = deltaOf(p, evidence, answer);
  // the stored roles go back onto their evidence items; the map itself is not part of the card
  const { evidence_roles: roles, ...record } = /** @type {Record<string, any>} */ (p.record ?? {});
  const code = codeStateOf(delivery);
  /** @param {EvidenceRow} e */
  const item = (e) => {
    const base = cardEvidence(e, repoUrl, roles);
    // a quoted line the re-check no longer found; a must-stay (keep) line is never marked
    const gone = code && e.ekey !== undefined && (e.type === 'code' || e.type === 'doc') && base.role !== 'keep' && code.gone.has(e.ekey);
    return /** @type {CardEvidence} */ ({ ...base, ...(isNew(e) ? { new: true } : {}), ...(gone ? { gone: true } : {}) });
  };
  return /** @type {Card} */ (omitAbsent({
    ...record,
    fp: p.fp, ref: p.ref, status: p.status, project_key: p.project_key,
    evidence: evidence.map(item),
    code_found: code?.code_found, code_total: code?.code_total, code_at: code?.code_at, code_sha: code?.code_sha,
    delta,
    reopened: p.reopened || undefined,
    issue_ref: p.issue_ref, issue_url: p.issue_url,
    reason: p.reason, note: p.note, merged_into: p.merged_into, decided_by: p.decided_by, decided_at: p.decided_at,
    snooze_until: p.status === 'snoozed' ? p.snooze_until : undefined,
    // the open question of an ask (L1): on the snoozed card, and on the reopened one until the next decision clears it
    ask: p.ask,
    first_seen: p.first_seen, last_push_at: p.last_push_at,
    // The source owns the sample predicate: every card of the sample inbox says so, from the server.
    sample: isSampleKey(p.project_key) || undefined,
    // what Accept files: the dialog sends it back, and an accept of a card a push revised since is refused (verdicts.mjs)
    revision: revisionOf(p, evidence),
  }));
}

/**
 * @param {Db} db
 * @param {ProposalRow} p
 * @returns {Promise<Card>}
 */
export async function cardOf(db, p) {
  const inbox = await getInbox(db, p.project_key);
  const answer = p.ask ? (await askAnswersOf(db, [p])).get(p.id) : undefined;
  return toCard(p, await evidenceOf(db, p.id), inbox?.repo_url, (await deliveriesOf(db, [p.id])).get(p.id), answer);
}

/** @param {Row} r @returns {Verdict} */
export const toVerdict = (r) => /** @type {Verdict} */ (omitAbsent({
  fp: String(r.fp), status: r.status, reason: r.reason, note: r.note, merged_into: r.merged_into,
  decided_by: String(r.decided_by), decided_at: String(r.decided_at), external_ref: String(r.external_ref),
  issue_ref: r.issue_ref, issue_url: r.issue_url, snooze_until: r.snooze_until, ask: r.ask,
  blind: r.blind === null || r.blind === undefined ? undefined : Number(r.blind) === 1,
}));

/**
 * The verdict history of one proposal, oldest first.
 * @param {Db} db
 * @param {ProposalRow} p
 * @returns {Promise<Verdict[]>}
 */
export async function historyOf(db, p) {
  const rows = await db.query('SELECT * FROM verdicts WHERE project_key = ? AND fp = ? ORDER BY seq', [p.project_key, p.fp]);
  return rows.map(toVerdict);
}

/**
 * `proposal.get`: one card and its history, by DW ref or fp.
 * @param {import('./ports.mjs').Deps} deps
 * @param {string} ref
 * @returns {Promise<{card: Card, history: import('./types.mjs').HistoryRow[]}>}
 */
export async function getProposal(deps, ref) {
  const p = await findProposal(deps.db, ref);
  return { card: await cardOf(deps.db, p), history: await withNames(deps, await historyOf(deps.db, p)) };
}

/**
 * The inbox summaries (settings, the inbox header and its empty state): target settings, the open count, the
 * count per status (`by_status`, every status present: a zero is a count, not an absence) and the newest push
 * (`last_push`), whatever status the inbox is filtered to. `visible` (core/access.mjs) limits it to those inboxes;
 * the dispatch door always passes it.
 * @param {Db} db
 * @param {string[]} [visible]
 * @param {import('./store.mjs').InboxRow[]} [inboxRows]  every inbox row, when the caller has read them already
 * @returns {Promise<InboxSummary[]>}
 */
export async function inboxSummaries(db, visible, inboxRows) {
  /** @returns {Record<InboxStatus, number>} */
  const zero = () => /** @type {any} */ (Object.fromEntries(INBOX_STATUSES.map((s) => [s, 0])));
  const inboxes = (inboxRows ?? await listInboxRows(db)).filter((i) => !visible || visible.includes(i.project_key));
  if (inboxes.length === 0) return [];
  // Two statements whatever the inbox count, each limited to the inboxes summarised: the counts per status, and the
  // newest push of each inbox (the newest `at`; on a tie the lowest id, as `ORDER BY at DESC, id` picks).
  const keys = inboxes.map((i) => i.project_key);
  const inList = keys.map(() => '?').join(', ');
  /** @type {Map<string, Record<string, number>>} */
  const counts = new Map();
  for (const r of await db.query(`SELECT project_key, status, COUNT(*) AS n FROM proposals WHERE project_key IN (${inList}) GROUP BY project_key, status`, keys)) {
    const by = /** @type {Record<string, number>} */ (counts.get(String(r.project_key)) ?? zero());
    counts.set(String(r.project_key), by);
    if (String(r.status) in by) by[String(r.status)] = Number(r.n);
  }
  /** @type {Map<string, Row>} */
  const newest = new Map();
  for (const r of await db.query(
    `SELECT * FROM pushes p WHERE p.project_key IN (${inList}) AND p.at = (SELECT MAX(q.at) FROM pushes q WHERE q.project_key = p.project_key) ORDER BY p.id`,
    keys,
  )) if (!newest.has(String(r.project_key))) newest.set(String(r.project_key), r);
  // the sample's runs: a bundled later scan not yet replayed is offered as `source.next` (sample.next)
  const sampleRuns = inboxes.some((i) => isSampleKey(i.project_key))
    ? new Set((await db.query('SELECT DISTINCT run_id FROM pushes WHERE project_key = ?', [inboxes.find((i) => isSampleKey(i.project_key))?.project_key])).map((r) => String(r.run_id)))
    : undefined;
  /** @type {InboxSummary[]} */
  const out = [];
  for (const i of inboxes) {
    const push = newest.get(i.project_key);
    const sample = isSampleKey(i.project_key);
    out.push(/** @type {InboxSummary} */ (omitAbsent({
      project_key: i.project_key, repo_url: i.repo_url, jira_project_key: i.jira_project_key, issue_type_id: i.issue_type_id,
      open: counts.get(i.project_key)?.open ?? 0,
      by_status: counts.get(i.project_key) ?? zero(),
      last_push: push ? omitAbsent({ run_id: String(push.run_id), at: String(push.at), head_sha: push.head_sha, created: Number(push.created), updated: Number(push.updated) }) : undefined,
      sample: sample || undefined,
      // blind verdicts (core/reflect.mjs): the inbox seals the predicted verdict until shown
      blind_verdicts: i.blind_verdicts,
      // What the sample is a scan of: the repo and commit its evidence links point at, and when that scan ran.
      source: sample && push ? omitAbsent({ repo_url: push.repo_url ?? i.repo_url, head_sha: push.head_sha, scanned_at: push.scanned_at,
        next: sampleRuns ? nextBundledRun(sampleRuns) : undefined }) : undefined,
      // the delegation as set (core/delegate.mjs), all three keys or none
      ...(i.delegate_until && i.delegate_accepts_per_day !== undefined && i.delegate_rejects_per_day !== undefined
        ? { delegate_until: i.delegate_until, delegate_accepts_per_day: i.delegate_accepts_per_day, delegate_rejects_per_day: i.delegate_rejects_per_day } : {}),
    })));
  }
  return out;
}

/**
 * Policy order inside a group (F8, scan-finding/1): each lens's MVP first, then ranked before reserve, then the
 * producer's stored `score` desc with unscored cards after every scored one (the inbox never recomputes a score),
 * then the older tie-breakers: confidence desc, evidence count desc, first seen asc. Cards pushed before v019 have no
 * score, band or mvp and keep the old order among themselves.
 */
const SORT = /** @type {const} */ ([
  ['last_push_at', 'DESC'], ['last_run_id', 'ASC'],
  ['CASE WHEN mvp = 1 THEN 0 ELSE 1 END', 'ASC'], ["CASE WHEN band = 'reserve' THEN 1 ELSE 0 END", 'ASC'], ['CASE WHEN score IS NULL THEN 1 ELSE 0 END', 'ASC'], ['COALESCE(score, 0)', 'DESC'],
  ["CASE confidence WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END", 'ASC'], ['evidence_count', 'DESC'], ['first_seen', 'ASC'], ['id', 'ASC'],
]);
const ORDER = `ORDER BY ${SORT.map(([e, dir]) => `${e} ${dir}`).join(', ')}`;
/** What the anchor row of a cursor is read for: its value of each sort key. */
const SORT_KEYS = SORT.map(([e], i) => `${e} AS k${i}`).join(', ');
/** The rows after an anchor in list order, nested so each key is named twice at most; takes `afterParams` in this order. */
const AFTER = SORT.slice(0, -1).reduceRight((rest, [e, dir]) => `(${e} ${dir === 'DESC' ? '<' : '>'} ? OR (${e} = ? AND ${rest}))`, 'id > ?');
/** @param {Record<string, unknown>} anchor @returns {unknown[]} */
const afterParams = (anchor) => SORT.flatMap((_, i) => (i === SORT.length - 1 ? [anchor[`k${i}`]] : [anchor[`k${i}`], anchor[`k${i}`]]));

/** The proposals with each one's code-state columns (deliveries, renamed dv_*), for the inbox page read. */
const WITH_CODE = `proposals LEFT JOIN (SELECT proposal_id AS dv_id, code_state AS dv_code_state, code_found AS dv_code_found, code_total AS dv_code_total,
  code_at AS dv_code_at, code_gone AS dv_code_gone, code_sha AS dv_code_sha FROM deliveries) dv ON dv.dv_id = proposals.id`;

/**
 * `inbox.list` (F8): the items of one status (default `open`), newest push first, grouped by the push that
 * created, grew or reopened them; policy order inside a group. Pages of PAGE_SIZE items; `next` is an opaque keyset
 * cursor naming the page's last row and read as "the rows after it in list order", whatever that row's status is now:
 * a decision never moves the next page, so Load more skips nothing and repeats nothing. A group can continue on the
 * next page under the same `run_id`. `visible` (core/access.mjs)
 * limits the items and the summaries to those inboxes; the dispatch door always passes it. `pretriaged: true`
 * keeps only the cards the skill's L1 trust gate pre-triaged (`pretriaged_by` set). `area` (with `project_key`) keeps
 * the cards that count in that map area (`inArea`), so a map cell links to exactly what it counts.
 * @param {Db} db
 * @param {{project_key?: string, status?: string, lens?: string, area?: string, cursor?: string, pretriaged?: boolean, visible?: string[]}} q
 * @returns {Promise<{inboxes: InboxSummary[], groups: InboxGroup[], next?: string}>}
 */
export async function listInbox(db, q) {
  const status = q.status ?? 'open';
  if (!isOneOf(INBOX_STATUSES, status)) throw new AppError('bad-input', `status must be one of ${INBOX_STATUSES.join(', ')}`);
  if (q.lens !== undefined && !isOneOf(LENSES, q.lens)) throw new AppError('bad-input', `lens must be one of ${LENSES.join(', ')}`);
  const badCursor = () => new AppError('bad-cursor', 'this inbox cursor was not issued here; reload the inbox');
  if (q.cursor !== undefined && !/^k[1-9][0-9]{0,14}$/.test(String(q.cursor))) throw badCursor();
  const where = ['status = ?'];
  /** @type {unknown[]} */
  const params = [status];
  if (q.project_key) { where.push('project_key = ?'); params.push(q.project_key); }
  if (q.lens) { where.push('lens = ?'); params.push(q.lens); }
  if (q.pretriaged) where.push('pretriaged_by IS NOT NULL');
  if (q.visible && !q.visible.length) return { inboxes: [], groups: [] };
  /** @type {import('./store.mjs').InboxRow[] | undefined} */
  let inboxRows;
  const allInboxes = async () => (inboxRows ??= await listInboxRows(db));
  // All inboxes (no project_key): the sample's items stay out of the aggregate unless it is all there is
  // (store.mjs itemScope); its summary still comes back in `inboxes`.
  const scope = q.project_key ? q.visible : itemScope(q.visible ?? (await allInboxes()).map((i) => i.project_key));
  if (scope) {
    where.push(`project_key IN (${scope.map(() => '?').join(', ')})`);
    params.push(...scope);
  }
  if (q.cursor !== undefined) {
    // the anchor keeps its place in the order after its status moved, so the read does not filter on status
    const inScope = scope ? ` AND project_key IN (${scope.map(() => '?').join(', ')})` : '';
    const anchor = (await db.query(`SELECT ${SORT_KEYS} FROM proposals WHERE id = ?${inScope}`, [Number(String(q.cursor).slice(1)), ...(scope ?? [])]))[0];
    if (!anchor) throw badCursor();
    where.push(AFTER);
    params.push(...afterParams(anchor));
  }
  // each card's code state (inbox C3) comes with its row: a derived table with distinct column names, so no
  // filter or order column is ambiguous and the page costs no extra statement
  const rows = q.area === undefined
    ? await db.query(`SELECT * FROM ${WITH_CODE} WHERE ${where.join(' AND ')} ${ORDER} LIMIT ${PAGE_SIZE + 1}`, params)
    : (await inArea(db, q.project_key ?? '', q.area, await db.query(`SELECT * FROM ${WITH_CODE} WHERE ${where.join(' AND ')} ${ORDER}`, params)))
      .slice(0, PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE).map(toProposal);
  /** @type {Map<number, Row>} */
  const code = new Map(rows.slice(0, PAGE_SIZE).filter((r) => r.dv_code_state !== null && r.dv_code_state !== undefined).map((r) => [Number(r.id), {
    code_state: r.dv_code_state, code_found: r.dv_code_found, code_total: r.dv_code_total, code_at: r.dv_code_at, code_gone: r.dv_code_gone, code_sha: r.dv_code_sha,
  }]));
  const repos = new Map((await allInboxes()).map((i) => [i.project_key, i.repo_url]));
  // One read each for the page: the evidence of its cards, and the head of the push behind each of its groups.
  const evidence = await evidenceOfMany(db, page);
  const answers = await askAnswersOf(db, page.filter((p) => p.status === 'open' && p.change_kind === 'reopened'));
  /** @type {ProposalRow[]} */
  const starts = page.filter((p, k) => k === 0 || page[k - 1].last_run_id !== p.last_run_id);
  const heads = await pushHeads(db, starts);
  /** @type {InboxGroup[]} */
  const groups = [];
  for (const p of page) {
    let g = groups[groups.length - 1];
    if (!g || g.run_id !== p.last_run_id) {
      g = /** @type {InboxGroup} */ (omitAbsent({ run_id: p.last_run_id, at: p.last_push_at, head_sha: heads.get(`${p.project_key}
${p.last_run_id}`), items: [] }));
      groups.push(g);
    }
    const card = toCard(p, evidence.get(p.id) ?? [], repos.get(p.project_key), code.get(p.id), answers.get(p.id));
    if (p.status === 'open') card.change = p.change_kind;
    g.items.push(card);
  }
  return omitAbsent({ inboxes: await inboxSummaries(db, q.visible, await allInboxes()), groups, next: rows.length > PAGE_SIZE ? `k${page[page.length - 1].id}` : undefined });
}

/**
 * The head_sha of the newest push of each (project_key, run_id) the proposals name, in one read: key
 * `<project_key>
<run_id>`; a run without a push row, or a push without head_sha, is absent.
 * @param {Db} db
 * @param {ProposalRow[]} ps
 * @returns {Promise<Map<string, string>>}
 */
async function pushHeads(db, ps) {
  /** @type {Map<string, string>} */
  const out = new Map();
  if (ps.length === 0) return out;
  const keys = [...new Set(ps.map((p) => p.project_key))];
  const runs = [...new Set(ps.map((p) => p.last_run_id))];
  const wanted = new Set(ps.map((p) => `${p.project_key}
${p.last_run_id}`));
  /** @type {Set<string>} */
  const seen = new Set();
  const rows = await db.query(
    `SELECT project_key, run_id, head_sha FROM pushes WHERE project_key IN (${keys.map(() => '?').join(', ')}) AND run_id IN (${runs.map(() => '?').join(', ')}) ORDER BY at DESC`,
    [...keys, ...runs],
  );
  for (const r of rows) {
    const k = `${r.project_key}
${r.run_id}`;
    if (!wanted.has(k) || seen.has(k)) continue;
    seen.add(k); // the newest push of the run decides, with or without a head_sha
    if (r.head_sha !== null && r.head_sha !== undefined) out.set(k, String(r.head_sha));
  }
  return out;
}

/**
 * The rows that count in `area` of the inbox, by the mapping `map.data` counts with (core/areas.mjs), order kept.
 * An area path the inbox has not pushed keeps nothing. The area filter pages in memory: an inbox holds hundreds
 * of proposals, not millions, and the mapping (longest area prefix of each touched path) is not SQL.
 * @param {Db} db @param {string} projectKey @param {string} area @param {Row[]} rows
 */
async function inArea(db, projectKey, area, rows) {
  const areaPaths = (await db.query('SELECT path FROM areas WHERE project_key = ?', [projectKey])).map((r) => String(r.path));
  if (!areaPaths.includes(area)) return [];
  const ps = rows.map(toProposal);
  const refs = await evidenceRefsOfMany(db, ps);
  return rows.filter((_, k) => areasOfProposal(ps[k].record, refs.get(ps[k].id) ?? [], areaPaths).has(area));
}

/**
 * `panel.forIssue`: the accepted proposal behind a Jira issue and its history, plus every finding a person merged into
 * that issue (`merged`, oldest first): a merge into an existing Jira key stores the key in `merged_into`, and later scans
 * keep adding evidence to the merged item. Evidence added after the merge is marked `new`. `visible` (core/access.mjs)
 * filters by inbox access before any title, evidence or count is read into the answer: one read of the rows, then one
 * permission answer per inbox they sit in. An issue nobody can see answers `{history: []}`.
 * @param {import('./ports.mjs').Deps} deps
 * @param {string} issueKey
 * @param {(keys: string[]) => Promise<string[]>} [visible]  the caller's visible inbox keys among those named
 * @returns {Promise<{card?: Card, history: import('./types.mjs').HistoryRow[], merged?: Card[]}>}
 */
export async function panelForIssue(deps, issueKey, visible) {
  const { db } = deps;
  const rows = (await db.query("SELECT * FROM proposals WHERE issue_ref = ? OR (merged_into = ? AND status = 'merged') ORDER BY id", [issueKey, issueKey])).map(toProposal);
  if (rows.length === 0) return { history: [] };
  const keys = [...new Set(rows.map((p) => p.project_key))];
  const seen = new Set(visible ? await visible(keys) : keys);
  const mine = rows.filter((p) => seen.has(p.project_key));
  const owner = mine.find((p) => p.issue_ref === issueKey);
  const merged = mine.filter((p) => p !== owner && p.status === 'merged' && p.merged_into === issueKey);
  /** @type {{card?: Card, history: import('./types.mjs').HistoryRow[], merged?: Card[]}} */
  const out = owner ? { card: await cardOf(db, owner), history: await withNames(deps, await historyOf(db, owner)) } : { history: [] };
  if (merged.length) {
    const evidence = await evidenceOfMany(db, merged);
    const repos = await inboxRowsByKey(db, merged.map((p) => p.project_key));
    out.merged = merged.map((p) => {
      const card = toCard(p, evidence.get(p.id) ?? [], repos.get(p.project_key)?.repo_url);
      const after = p.decided_at;
      const ev = evidence.get(p.id) ?? [];
      return { ...card, evidence: card.evidence.map((e, i) => (after && ev[i] && ev[i].added_at > after ? { ...e, new: /** @type {const} */ (true) } : e)) };
    });
  }
  return out;
}

/**
 * `byline.forPage`: open and accepted proposals whose `page` evidence ref or `doc_impact` entry is the page id,
 * from the visible inboxes only (core/access.mjs; the dispatch door always passes it). The banner asks on every page
 * view, so a page no item names costs one indexed read and no permission call: `visible` is asked only once there
 * are items, and only about the inboxes they sit in (a list is taken as is).
 * @param {Db} db
 * @param {string} pageId
 * @param {string[] | ((keys: string[]) => Promise<string[]>)} [visible]  the caller's visible inbox keys, or a lookup
 *   answering them for the named inboxes (it may answer more; only the named ones are read)
 * @returns {Promise<{count: number, cards: Card[], page_edited_at?: string}>}  a card decided before the page's newest edit carries page_edited_since_decision: true
 */
export async function bylineForPage(db, pageId, visible) {
  // the page index (core/doc-drift.mjs, v030): one indexed read, no scan over every proposal on each page view
  const rows = await db.query(
    "SELECT p.* FROM page_links l JOIN proposals p ON p.id = l.proposal_id WHERE l.page_id = ? AND p.status IN ('open', 'accepted') ORDER BY p.id",
    [pageId],
  );
  if (rows.length === 0) return { count: 0, cards: [] };
  const keys = [...new Set(rows.map((r) => String(r.project_key)))];
  const seen = typeof visible === 'function' ? await visible(keys) : visible;
  const edits = await db.query('SELECT edited_at FROM page_edits WHERE page_id = ?', [pageId]);
  const editedAt = edits.length ? String(edits[0].edited_at) : undefined;
  /** @type {Card[]} */
  const cards = [];
  // A page byline spans every inbox: the sample's cards stay out unless it is the only inbox visible (itemScope).
  const scope = itemScope(seen ?? (await listInboxRows(db)).map((i) => i.project_key));
  for (const r of rows) {
    if (!scope.includes(String(r.project_key))) continue;
    const p = toProposal(r);
    const card = await cardOf(db, p);
    // the page changed after the item was decided: the next scan's verify of its doc quotes says whether it is fixed
    cards.push(editedAt && p.decided_at && editedAt > p.decided_at ? /** @type {Card} */ ({ ...card, page_edited_since_decision: true }) : card);
  }
  return editedAt ? { count: cards.length, cards, page_edited_at: editedAt } : { count: cards.length, cards };
}
