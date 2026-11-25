// @ts-check
// Reflection (forge-mcp-2 tool 7, additive): the Learning tab's data, the rules a person decides in Forge and
// the outcomes of accepted items. `dowser_reflect_sync` is the skill's one idempotent round trip: it pushes its
// `offered` rules and reads back every rule decided in Forge plus the newest outcomes.
//
// Everything the Learning tab shows is derived from proposals, pushes, the verdict log and the two new tables
// (`rules`, `outcomes`); nothing is stored twice.
import { LENSES, RETIRE_OVERRULES, VERDICTS, isOneOf } from '../shared/model.mjs';
import { namesOf } from './names.mjs';
import { logLine } from './observe.mjs';
import { counterValue, findProposal, needInbox, refuseSampleKey, toProposal } from './store.mjs';
import { DELEGATE_KIND, INBOX_STATUSES, NOTE_MAX, OUTCOMES_MAX, OUTCOME_RATINGS, RULES_MAX, RULE_KINDS, RULE_TEXT_MAX, RULE_TITLES_MAX, TRUST_EVENTS_MAX, TRUST_SLICES_MAX, VERDICT_STATUSES } from './types.mjs';
import { AppError, DuplicateKey, errTag, isIso, isObj, needStr, omitAbsent, optStr, sqlv, str } from './util.mjs';
import { deciderOf } from './verdicts.mjs';
/** At most this many locally decided records per call (`decided_json`, C2). */
export const DECIDED_MAX = 50;
import { checkRecord, parseJsonArray } from './push.mjs';
import { EVIDENCE_COLS, evidenceRows, getByFp, insertMany, nextCounter } from './store.mjs';
import { appendVerdict } from './verdicts.mjs';
import { REASONS } from '../shared/model.mjs';
import { deliveriesOf, storeCodeDeliveries } from './delivery.mjs';

/**
 * @typedef {import('./ports.mjs').Deps} Deps
 * @typedef {import('./ports.mjs').Db} Db
 * @typedef {import('./ports.mjs').Row} Row
 * @typedef {import('./types.mjs').RuleOffer} RuleOffer
 * @typedef {import('./types.mjs').RuleDecision} RuleDecision
 * @typedef {import('./types.mjs').RuleRow} RuleRow
 * @typedef {import('./types.mjs').Outcome} Outcome
 * @typedef {import('./types.mjs').OutcomeCandidate} OutcomeCandidate
 * @typedef {import('./types.mjs').ReflectData} ReflectData
 * @typedef {import('./types.mjs').PushRetro} PushRetro
 * @typedef {import('./types.mjs').LensYield} LensYield
 * @typedef {import('./types.mjs').VerdictStatus} VerdictStatus
 */

/** Pushes shown in the retro, newest first. */
export const RETRO_PUSHES = 8;
/** Decision notes shown, newest first. */
export const NOTES_MAX_SHOWN = 10;
/** Outcome candidates returned. */
export const CANDIDATES_MAX = 20;
/** Accepted-without-outcome items whose Jira status is read per call (newest decisions first). */
const CANDIDATE_SCAN = 200;
const RULE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

// -------------------------------------------------------------------------------------------- sync (tool 7)

/**
 * Checks one offered rule; the problem names its position.
 * @param {unknown} raw
 * @param {number} i
 * @returns {RuleOffer}
 */
function checkOffer(raw, i) {
  const at = `rules_json[${i}]`;
  if (!isObj(raw)) throw new AppError('bad-input', `${at} is not an object`);
  if (typeof raw.id !== 'string' || !RULE_ID_RE.test(raw.id)) throw new AppError('bad-input', `${at}.id must be 1-64 characters of letters, digits and . _ : -`);
  if (!isOneOf(LENSES, raw.lens)) throw new AppError('bad-input', `${at}.lens must be one of ${LENSES.join(', ')}`);
  if (!str(raw.text) || raw.text.trim().length > RULE_TEXT_MAX) throw new AppError('bad-input', `${at}.text must be 1-${RULE_TEXT_MAX} characters`);
  if (!isIso(raw.offered_at)) throw new AppError('bad-input', `${at}.offered_at must be an ISO 8601 timestamp`);
  /** @type {string[] | undefined} */
  let titles;
  if (raw.titles !== undefined) {
    if (!Array.isArray(raw.titles) || raw.titles.length > RULE_TITLES_MAX || !raw.titles.every((t) => str(t) && t.length <= 255)) {
      throw new AppError('bad-input', `${at}.titles must be at most ${RULE_TITLES_MAX} non-empty strings`);
    }
    titles = raw.titles.length ? raw.titles : undefined;
  }
  if (raw.kind !== undefined && !isOneOf(RULE_KINDS, raw.kind)) throw new AppError('bad-input', `${at}.kind must be one of ${RULE_KINDS.join(', ')} (omit it for exclude)`);
  if (raw.until !== undefined && !(typeof raw.until === 'string' && DATE_RE.test(raw.until))) throw new AppError('bad-input', `${at}.until must be a date YYYY-MM-DD`);
  if (raw.until !== undefined && raw.kind !== 'later') throw new AppError('bad-input', `${at}.until goes only with kind later`);
  /** @type {import('./types.mjs').RuleMatch | undefined} */
  let match;
  if (raw.match !== undefined) {
    const m = raw.match;
    if (!isObj(m) || m.lens !== raw.lens || !Array.isArray(m.tokens) || m.tokens.length < 1 || m.tokens.length > RULE_MATCH_TOKENS_MAX
      || !m.tokens.every((t) => str(t) && t.length <= 64)) {
      throw new AppError('bad-input', `${at}.match must be {lens (the rule's), tokens: 1-${RULE_MATCH_TOKENS_MAX} strings}`);
    }
    match = { lens: m.lens, tokens: m.tokens };
  }
  return /** @type {RuleOffer} */ (omitAbsent({ id: raw.id, lens: raw.lens, kind: raw.kind, text: raw.text.trim(), titles, until: raw.until, match, offered_at: raw.offered_at }));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** At most this many tokens in a rule's match predicate. */
const RULE_MATCH_TOKENS_MAX = 10;

/** A rule row's stored match predicate, or undefined. @param {Row} r @returns {import('./types.mjs').RuleMatch | undefined} */
function matchOf(r) {
  if (typeof r.match_json !== 'string' || !r.match_json) return undefined;
  try { const m = JSON.parse(r.match_json); return isObj(m) && Array.isArray(m.tokens) ? { lens: String(m.lens), tokens: m.tokens.map(String) } : undefined; } catch { return undefined; }
}

/**
 * A rule row's kind and until as the wire carries them (an absent kind is an exclude, and is sent so).
 * @param {Row} r
 * @returns {{kind: import('./types.mjs').RuleKind, until?: string}}
 */
const kindOf = (r) => /** @type {any} */ (omitAbsent({ kind: isOneOf(RULE_KINDS, r.kind) ? r.kind : 'exclude', until: r.until_date ?? undefined }));

/**
 * `dowser_reflect_sync`. Upserts the offered rules (a rule decided in Forge is never reverted, an offered one
 * has its text and titles refreshed), then answers the decided rules and the outcomes: without `outcomes_since`
 * the newest OUTCOMES_MAX; with it (an ISO time, the newest `recorded_at` the skill holds) the OLDEST OUTCOMES_MAX
 * recorded at or after it, and `outcomes_more: true` when more follow - so a skill that fell behind by more than
 * one page catches up page by page instead of losing the oldest. `>=` re-sends the boundary row; the skill's
 * (fp, recorded_at) key makes it `seen`.
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 * @param {{sample?: boolean}} [o]  `sample`: the sample load's bypass of the reserved-key refusal (core/sample.mjs)
 * @returns {Promise<import('./types.mjs').ReflectOutput>}
 */
export async function reflectSync(deps, args, o = {}) {
  const { db } = deps;
  const projectKey = needStr(args, 'project_key');
  refuseSampleKey(projectKey, o);
  const raw = args.rules_json;
  if (raw !== undefined && raw !== null && typeof raw !== 'string') throw new AppError('bad-input', 'rules_json must be a JSON array as a string');
  const offers = typeof raw === 'string' && raw.trim() !== '' ? parseJsonArray(args, 'rules_json', RULES_MAX).map(checkOffer) : [];
  const trust = checkTrust(args.trust_json);
  await needInbox(db, projectKey);
  // the skill's code re-check of accepted cards (core/delivery.mjs); checked whole before anything is written
  await storeCodeDeliveries(deps, projectKey, args.deliveries_json);
  for (const o of offers) await upsertOffer(db, projectKey, o);
  if (trust) await putTrust(db, projectKey, trust, deps.now().toISOString());
  const decided = args.decided_json === undefined || args.decided_json === null || args.decided_json === ''
    ? undefined : await fileDecided(deps, projectKey, parseJsonArray(args, 'decided_json', DECIDED_MAX));
  const retired = args.retired_json === undefined || args.retired_json === null || args.retired_json === ''
    ? undefined : await retireLocal(deps, projectKey, parseJsonArray(args, 'retired_json', RULES_MAX));

  const rules = (await db.query("SELECT * FROM rules WHERE project_key = ? AND state IN ('accepted', 'declined', 'retired') ORDER BY decided_at, id", [projectKey]))
    .map((r) => /** @type {RuleDecision} */ (omitAbsent({
      id: String(r.id), lens: String(r.lens), ...kindOf(r), state: r.state, text: String(r.text), match: matchOf(r),
      decided_by: String(r.decided_by ?? ''), decided_at: String(r.decided_at ?? ''),
    })));
  const since = args.outcomes_since;
  const fatesOut = await fatesOf(db, projectKey, args.fates_since);
  const extra = { ...(decided ? { decided } : {}), ...(retired ? { retired } : {}), ...fatesOut };
  if (since === undefined || since === null || since === '') {
    const outcomes = (await db.query(`SELECT * FROM outcomes WHERE project_key = ? ORDER BY recorded_at DESC, ref DESC LIMIT ${OUTCOMES_MAX}`, [projectKey])).map(toOutcome);
    return { rules, outcomes, ...extra };
  }
  if (typeof since !== 'string' || Number.isNaN(Date.parse(since))) throw new AppError('bad-input', 'outcomes_since must be an ISO date-time (omit it when absent)');
  const page = await db.query(`SELECT * FROM outcomes WHERE project_key = ? AND recorded_at >= ? ORDER BY recorded_at, ref LIMIT ${OUTCOMES_MAX + 1}`, [projectKey, since]);
  const outcomes = page.slice(0, OUTCOMES_MAX).map(toOutcome);
  return page.length > OUTCOMES_MAX ? { rules, outcomes, outcomes_more: true, ...extra } : { rules, outcomes, ...extra };
}

/**
 * Applies the runner's local retirements (`retired_json`, follow-up 2026-11-25): each `{id, retired_by, retired_at,
 * note?}` is ONE compare-and-set accepted -> retired, recorded with the person who retired it on their machine. Only a
 * person retires a team's rule, as in the skill: `retired_by` must be `human:<name>`, else `refused`. A rule already
 * retired answers `present` (a replay, or a teammate retired it first); a rule in any other state, or unknown,
 * answers `conflict` with `current` and nothing changes.
 * @param {Deps} deps
 * @param {string} projectKey
 * @param {unknown[]} records
 * @returns {Promise<import('./types.mjs').RetireAnswer[]>}
 */
async function retireLocal(deps, projectKey, records) {
  const { db } = deps;
  /** @type {import('./types.mjs').RetireAnswer[]} */
  const out = [];
  for (const raw of records) {
    const r = /** @type {Record<string, any>} */ (isObj(raw) ? raw : {});
    const id = typeof r.id === 'string' ? r.id : '';
    /** @param {string} why */
    const refuse = (why) => out.push({ id, result: 'refused', why });
    if (!RULE_ID_RE.test(id)) { refuse('id must be 1-64 characters of letters, digits and . _ : -'); continue; }
    if (typeof r.retired_by !== 'string' || !DECIDER_RE.test(r.retired_by)) { refuse('retired_by is a decider <kind>:<name>'); continue; }
    if (!r.retired_by.startsWith('human:')) { refuse(`a rule is retired by a person (human:<name>), got ${r.retired_by}`); continue; }
    if (!isIso(r.retired_at)) { refuse('retired_at must be an ISO 8601 timestamp'); continue; }
    if (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > NOTE_MAX)) { refuse(`note is a string of at most ${NOTE_MAX} characters`); continue; }
    const res = await db.exec(
      "UPDATE rules SET state = 'retired', decided_by = ?, decided_at = ? WHERE project_key = ? AND id = ? AND state = 'accepted'",
      [r.retired_by, r.retired_at, projectKey, id],
    );
    if (res.affectedRows === 1) { out.push({ id, result: 'retired' }); continue; }
    const now = (await db.query('SELECT state FROM rules WHERE project_key = ? AND id = ?', [projectKey, id]))[0];
    if (now?.state === 'retired') out.push({ id, result: 'present' });
    else out.push({ id, result: 'conflict', current: now ? String(now.state) : 'not-found', why: `rule ${id} is ${now ? now.state : 'not in this inbox'}, not accepted` });
  }
  return out;
}

/** Fates per `dowser_reflect_sync` answer. */
export const FATES_MAX = 200;

/**
 * What became of accepted items in Jira (S3), from the delivery rows (core/delivery.mjs): `abandoned` (closed as
 * Won't Do, Duplicate, Obsolete..., or deleted; at = the issue event's time) and `recurred` (a later push found a
 * delivered card again; at = then). Without `fates_since` the newest FATES_MAX; with it (the newest `at` the skill
 * holds) the oldest FATES_MAX at or after it and `fates_more` when more follow. `{}` when there are none: the key is
 * additive and absent then. The skill stores them append-only; they never move a status or trust.
 * @param {Db} db
 * @param {string} projectKey
 * @param {unknown} since
 * @returns {Promise<{fates?: {ref: string, fp: string, fate: 'abandoned' | 'recurred', status?: string, at: string}[], fates_more?: true}>}
 */
async function fatesOf(db, projectKey, since) {
  if (since !== undefined && since !== null && since !== '' && (typeof since !== 'string' || Number.isNaN(Date.parse(since)))) {
    throw new AppError('bad-input', 'fates_since must be an ISO date-time (omit it when absent)');
  }
  const rows = await db.query(
    `SELECT p.ref, p.fp, d.jira_state, d.jira_status, d.jira_at, d.recurred_at FROM deliveries d JOIN proposals p ON p.id = d.proposal_id
      WHERE d.project_key = ? AND ((d.jira_state = 'abandoned' AND d.jira_at IS NOT NULL) OR d.recurred_at IS NOT NULL)`,
    [projectKey],
  );
  /** @type {{ref: string, fp: string, fate: 'abandoned' | 'recurred', status?: string, at: string}[]} */
  const all = [];
  for (const r of rows) {
    if (r.jira_state === 'abandoned' && r.jira_at) all.push(/** @type {any} */ (omitAbsent({ ref: String(r.ref), fp: String(r.fp), fate: 'abandoned', status: r.jira_status ?? undefined, at: String(r.jira_at) })));
    if (r.recurred_at) all.push({ ref: String(r.ref), fp: String(r.fp), fate: 'recurred', at: String(r.recurred_at) });
  }
  if (!all.length) return {};
  if (typeof since !== 'string' || !since) {
    const newest = all.sort((a, b) => b.at.localeCompare(a.at) || b.ref.localeCompare(a.ref)).slice(0, FATES_MAX);
    return { fates: newest };
  }
  const page = all.filter((f) => f.at >= since).sort((a, b) => a.at.localeCompare(b.at) || a.ref.localeCompare(b.ref));
  if (!page.length) return {};
  return page.length > FATES_MAX ? { fates: page.slice(0, FATES_MAX), fates_more: true } : { fates: page };
}

/** The statuses a locally decided record may carry (an offline accept is never filed: acceptance is the inbox's act). */
const LOCAL_DECIDED = ['rejected', 'snoozed', 'merged'];
const DECIDER_RE = /^[a-z][a-z-]*:[A-Za-z0-9._@:-]+$/;

/**
 * Files the runner's local decisions on cards never pushed (C2, `decided_json`): each valid record becomes ONE new
 * proposals row already decided (never open, no Jira issue, `decided_before_push = 1`, `via = local`) with its
 * evidence and one verdict row, so a teammate's hydrate, a reinstall or a CI runner suppresses it and counts it
 * toward rule offers. An fp the inbox already holds is never overwritten: `present` when it holds the same decision,
 * else `conflict` with its current status. A malformed record is `refused` with why; the rest are filed.
 * @param {Deps} deps
 * @param {string} projectKey
 * @param {unknown[]} records
 * @returns {Promise<{fp: string, result: 'filed' | 'present' | 'conflict' | 'refused', external_ref?: string, external_url?: string, current?: string, why?: string}[]>}
 */
async function fileDecided(deps, projectKey, records) {
  const { db, links } = deps;
  /** @type {{fp: string, result: 'filed' | 'present' | 'conflict' | 'refused', external_ref?: string, external_url?: string, current?: string, why?: string}[]} */
  const out = [];
  for (const raw of records) {
    const r = /** @type {Record<string, any>} */ (isObj(raw) ? raw : {});
    const fpIn = typeof r.fp === 'string' ? r.fp : '';
    /** @param {string} why */
    const refuse = (why) => out.push({ fp: fpIn, result: 'refused', why });
    if (!LOCAL_DECIDED.includes(r.status)) { refuse(`status must be ${LOCAL_DECIDED.join(', ')}`); continue; }
    if (typeof r.decided_by !== 'string' || !DECIDER_RE.test(r.decided_by)) { refuse('decided_by is a decider <kind>:<name>'); continue; }
    if (!isIso(r.decided_at)) { refuse('decided_at must be an ISO 8601 timestamp'); continue; }
    if (r.reason !== undefined && !isOneOf(REASONS, r.reason)) { refuse(`reason must be one of ${REASONS.join(', ')}`); continue; }
    if (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > NOTE_MAX)) { refuse(`note is a string of at most ${NOTE_MAX} characters`); continue; }
    if (r.status === 'merged' && !(typeof r.merged_into === 'string' && r.merged_into)) { refuse('a merged record needs merged_into'); continue; }
    if (r.snooze_until !== undefined && !(r.status === 'snoozed' && typeof r.snooze_until === 'string' && DATE_RE.test(r.snooze_until))) { refuse('snooze_until is a date YYYY-MM-DD on a snoozed record'); continue; }
    const { snooze_until: _su, ...card } = r;
    const c = checkRecord({ ...card, status: 'verified' });
    if (!c.ok) { refuse(c.why); continue; }
    const have = await getByFp(db, projectKey, c.fp);
    if (have) {
      out.push(have.status === r.status
        ? { fp: c.fp, result: 'present', external_ref: have.ref, external_url: await links.inboxUrl(have.ref) }
        : { fp: c.fp, result: 'conflict', external_ref: have.ref, current: have.status, why: `${have.ref} is ${have.status} in the inbox; the inbox is never overwritten` });
      continue;
    }
    const at = deps.now().toISOString();
    const n = await nextCounter(db, 'ref');
    const ref = `DW-${n}`;
    const runId = typeof r.provenance?.run_id === 'string' ? r.provenance.run_id : 'local';
    const ev = evidenceRows(n, c.record.evidence, new Set(), { runId, headSha: undefined, at });
    const types = [...new Set(ev.types)].sort().join(',');
    const { evidence: _e, ...stored } = c.record;
    try {
      await db.exec(
        `INSERT INTO proposals (id, ref, project_key, fp, status, lens, title, confidence, record_json, evidence_count, evidence_types,
          first_run_id, last_run_id, first_seen, last_push_at, reopened, change_kind, reason, note, merged_into, decided_by, decided_at, via,
          refs_at_status, types_at_status, snooze_until, decided_before_push)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'new', ?, ?, ?, ?, ?, 'local', ?, ?, ?, 1)`,
        [n, ref, projectKey, c.fp, r.status, c.record.lens, c.record.title, c.record.confidence, JSON.stringify(stored), ev.rows.length, types,
          runId, runId, at, at, sqlv(r.reason), sqlv(typeof r.note === 'string' && r.note.trim() ? r.note : undefined), sqlv(r.merged_into), r.decided_by, r.decided_at,
          ev.rows.length, types, sqlv(r.snooze_until)],
      );
    } catch (e) {
      if (!(e instanceof DuplicateKey)) throw e;
      const now = await getByFp(db, projectKey, c.fp); // filed concurrently: answer as an existing fp
      out.push({ fp: c.fp, result: now?.status === r.status ? 'present' : 'conflict', external_ref: now?.ref, current: now?.status });
      continue;
    }
    await insertMany(db, 'evidence', EVIDENCE_COLS, ev.rows);
    const row = (await db.query('SELECT * FROM proposals WHERE id = ?', [n]))[0];
    await appendVerdict(db, toProposal(row));
    out.push({ fp: c.fp, result: 'filed', external_ref: ref, external_url: await links.inboxUrl(ref) });
  }
  return out;
}

/**
 * Inserts the offer, or refreshes it while it is still offered (CAS on the state). A decided rule is left alone.
 * @param {Db} db
 * @param {string} projectKey
 * @param {RuleOffer} o
 */
async function upsertOffer(db, projectKey, o) {
  const titles = o.titles ? JSON.stringify(o.titles) : null;
  const have = await db.query('SELECT state FROM rules WHERE project_key = ? AND id = ?', [projectKey, o.id]);
  if (have.length === 0) {
    try {
      await db.exec(
        "INSERT INTO rules (project_key, id, lens, text, titles_json, state, offered_at, kind, until_date, match_json) VALUES (?, ?, ?, ?, ?, 'offered', ?, ?, ?, ?)",
        [projectKey, o.id, o.lens, o.text, titles, o.offered_at, sqlv(o.kind), sqlv(o.until), o.match ? JSON.stringify(o.match) : null],
      );
      return;
    } catch (e) {
      if (!(e instanceof DuplicateKey)) throw e; // a concurrent sync inserted it first; refresh below
    }
  }
  await db.exec("UPDATE rules SET lens = ?, text = ?, titles_json = ?, offered_at = ?, kind = ?, until_date = ?, match_json = ? WHERE project_key = ? AND id = ? AND state = 'offered'",
    [o.lens, o.text, titles, o.offered_at, sqlv(o.kind), sqlv(o.until), o.match ? JSON.stringify(o.match) : null, projectKey, o.id]);
}

/**
 * Checks `trust_json` (the skill's trust.mjs trustReport): `{slices: TrustSlice[], events: TrustEvent[]}`, at most
 * TRUST_SLICES_MAX slices and TRUST_EVENTS_MAX events. Absent or empty -> undefined (nothing stored). The levels are
 * the skill's store's; Forge shows them and never computes or trusts one for a decision of its own.
 * @param {unknown} raw
 * @returns {import('./types.mjs').Trust | undefined}
 */
export function checkTrust(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') throw new AppError('bad-input', 'trust_json must be a JSON object as a string');
  if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024) throw new AppError('bad-input', 'trust_json is larger than 1 MB');
  /** @type {any} */
  let t;
  try { t = JSON.parse(raw); } catch (e) { throw new AppError('bad-input', `trust_json is not valid JSON (${/** @type {Error} */ (e).message})`); }
  if (!isObj(t) || !Array.isArray(t.slices) || !Array.isArray(t.events)) throw new AppError('bad-input', 'trust_json must be {"slices": [...], "events": [...]}');
  if (t.slices.length > TRUST_SLICES_MAX || t.events.length > TRUST_EVENTS_MAX) {
    throw new AppError('bad-input', `trust_json holds at most ${TRUST_SLICES_MAX} slices and ${TRUST_EVENTS_MAX} events`);
  }
  const lvl = (/** @type {unknown} */ v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0 && /** @type {number} */ (v) <= 3;
  const cnt = (/** @type {unknown} */ v) => Number.isInteger(v) && /** @type {number} */ (v) >= 0;
  const share = (/** @type {unknown} */ v) => v === undefined || (typeof v === 'number' && v >= 0 && v <= 1);
  const line = (/** @type {unknown} */ v, /** @type {number} */ max) => str(v) && /** @type {string} */ (v).length <= max;
  const slices = t.slices.map((/** @type {any} */ s, /** @type {number} */ i) => {
    const at = `trust_json.slices[${i}]`;
    if (!isObj(s) || !line(s.slice, 200) || !lvl(s.level) || !lvl(s.ceiling) || !lvl(s.start) || !cnt(s.n) || !share(s.agreement)
      || !share(s.precision) || !share(s.coverage) || !(s.explicit === undefined || cnt(s.explicit))) {
      throw new AppError('bad-input', `${at} needs slice, level, ceiling, start (0-3), n (>= 0) and optional agreement, precision, coverage (0-1) and explicit (>= 0)`);
    }
    if (s.changed_at !== undefined && !isIso(s.changed_at)) throw new AppError('bad-input', `${at}.changed_at must be an ISO 8601 timestamp`);
    if (s.reason !== undefined && !line(s.reason, 500)) throw new AppError('bad-input', `${at}.reason must be 1-500 characters`);
    // precision (accept precision of the window), explicit and coverage: the skill's S1 ladder record, kept as sent
    return omitAbsent({ slice: s.slice, level: s.level, ceiling: s.ceiling, start: s.start, n: s.n, agreement: s.agreement, precision: s.precision,
      explicit: s.explicit, coverage: s.coverage, changed_at: s.changed_at, reason: s.reason });
  });
  const events = t.events.map((/** @type {any} */ e, /** @type {number} */ i) => {
    const at = `trust_json.events[${i}]`;
    if (!isObj(e) || !line(e.slice, 200) || !lvl(e.from) || !lvl(e.to) || !line(e.reason, 500) || !cnt(e.n) || !share(e.agreement) || !isIso(e.at)) {
      throw new AppError('bad-input', `${at} needs slice, from, to (0-3), reason, n, at and an optional agreement 0-1`);
    }
    if (e.item_id !== undefined && !(typeof e.item_id === 'string' && /^[0-9a-f]{16}$/.test(e.item_id))) throw new AppError('bad-input', `${at}.item_id must be a 16-hex fingerprint`);
    return omitAbsent({ slice: e.slice, from: e.from, to: e.to, reason: e.reason, agreement: e.agreement, n: e.n, item_id: e.item_id, at: e.at });
  });
  // the share of the skill's output that was known work, per lens (S2): {emitted, suppressed, near_held, judged_same,
  // judged_distinct, unjudged}, each a count >= 0; kept as sent, absent when the skill sent none
  /** @type {Record<string, Record<string, number>> | undefined} */
  let known;
  if (t.known_work !== undefined) {
    const KEYS = ['emitted', 'suppressed', 'near_held', 'judged_same', 'judged_distinct', 'unjudged'];
    if (!isObj(t.known_work) || !Object.entries(t.known_work).every(([l, k]) => isOneOf(LENSES, l) && isObj(k)
      && Object.entries(/** @type {object} */ (k)).every(([f, v]) => KEYS.includes(f) && cnt(v)))) {
      throw new AppError('bad-input', `trust_json.known_work must map a lens to counts (${KEYS.join(', ')})`);
    }
    known = /** @type {Record<string, Record<string, number>>} */ (t.known_work);
  }
  // the overrules of each accepted rule (follow-up 2026-11-25): rule id -> distinct cards kept over its hold (>= 1)
  /** @type {Record<string, number> | undefined} */
  let overrules;
  if (t.overrules !== undefined) {
    if (!isObj(t.overrules) || Object.keys(t.overrules).length > RULES_MAX * 10
      || !Object.entries(t.overrules).every(([id, n]) => RULE_ID_RE.test(id) && Number.isInteger(n) && /** @type {number} */ (n) >= 1)) {
      throw new AppError('bad-input', `trust_json.overrules must map at most ${RULES_MAX * 10} rule ids to counts >= 1`);
    }
    overrules = /** @type {Record<string, number>} */ (t.overrules);
  }
  return /** @type {import('./types.mjs').Trust} */ (omitAbsent({ slices, events, known_work: known, overrules }));
}

/**
 * Replaces the inbox's trust row (check-then-insert; a concurrent insert falls back to the update).
 * @param {Db} db
 * @param {string} projectKey
 * @param {import('./types.mjs').Trust} trust
 * @param {string} at
 */
async function putTrust(db, projectKey, trust, at) {
  const json = JSON.stringify(trust);
  const have = await db.query('SELECT project_key FROM trust WHERE project_key = ?', [projectKey]);
  if (have.length === 0) {
    try {
      await db.exec('INSERT INTO trust (project_key, trust_json, updated_at) VALUES (?, ?, ?)', [projectKey, json, at]);
      return;
    } catch (e) {
      if (!(e instanceof DuplicateKey)) throw e;
    }
  }
  await db.exec('UPDATE trust SET trust_json = ?, updated_at = ? WHERE project_key = ?', [json, at, projectKey]);
}

/**
 * The inbox's trust as last synced, with `updated_at`; undefined when the skill never sent one.
 * @param {Db} db
 * @param {string} projectKey
 * @returns {Promise<(import('./types.mjs').Trust & {updated_at: string}) | undefined>}
 */
async function trustOf(db, projectKey) {
  const rows = await db.query('SELECT trust_json, updated_at FROM trust WHERE project_key = ?', [projectKey]);
  if (!rows.length) return undefined;
  try { return { ...JSON.parse(String(rows[0].trust_json)), updated_at: String(rows[0].updated_at) }; } catch { return undefined; }
}

/** The reason the skill's trust.mjs writes for a reversal: `reversal: <decider> <verb> <fp>, which <machine> pre-triaged`. */
const REVERSAL_REASON = /^reversal: (\S+) (\S+) ([0-9a-f]+), which \S+ pre-triaged$/;

/**
 * Trust events with each reversal's decider and proposal resolved for reading: the stored reason holds ids a person
 * cannot read. Best effort: a name or a proposal that cannot be found is left out.
 * @template {import('./types.mjs').Trust} T
 * @param {Deps} deps
 * @param {string} projectKey
 * @param {T} trust
 * @returns {Promise<T>}
 */
async function readableTrust(deps, projectKey, trust) {
  const parsed = trust.events.map((e) => REVERSAL_REASON.exec(e.reason));
  const hits = parsed.filter((m) => m !== null);
  if (hits.length === 0) return trust;
  const fps = [...new Set(hits.map((m) => m[3]))];
  const rows = await deps.db.query(`SELECT fp, ref, title FROM proposals WHERE project_key = ? AND fp IN (${fps.map(() => '?').join(', ')})`, [projectKey, ...fps]);
  const byFp = new Map(rows.map((r) => [String(r.fp), r]));
  const names = await namesOf(deps, hits.map((m) => m[1]));
  return { ...trust, events: trust.events.map((e, i) => {
    const m = parsed[i];
    if (!m) return e;
    const row = byFp.get(m[3]);
    return { ...e, reversal: /** @type {import('./types.mjs').TrustReversal} */ (omitAbsent({
      by_name: names[m[1]], verb: m[2], ref: row ? String(row.ref) : undefined, title: row ? String(row.title) : undefined,
    })) };
  }) };
}

// ---------------------------------------------------------------------------------------------- row mapping

/** @param {Row} r @returns {Outcome} */
const toOutcome = (r) => /** @type {Outcome} */ (omitAbsent({
  ref: String(r.ref), fp: String(r.fp), rating: r.rating, note: r.note, issue_ref: String(r.issue_ref),
  decided_by: String(r.decided_by), recorded_at: String(r.recorded_at),
}));

/** @param {Row} r @returns {RuleRow} */
function toRuleRow(r) {
  /** @type {string[] | undefined} */
  let titles;
  if (typeof r.titles_json === 'string' && r.titles_json) { try { titles = JSON.parse(r.titles_json); } catch { /* unreadable titles are omitted */ } }
  return /** @type {RuleRow} */ (omitAbsent({
    // kind as stored (a rule offered before kinds has none: an exclude), until on a later rule
    id: String(r.id), lens: String(r.lens), kind: isOneOf(RULE_KINDS, r.kind) ? r.kind : undefined, text: String(r.text), titles, state: r.state,
    until: r.until_date ?? undefined, offered_at: String(r.offered_at), decided_at: r.decided_at,
  }));
}

// ------------------------------------------------------------------------------------------ reflect.data

/**
 * The newest pushes with today's status of the items each one created. A push is a run: pushes of one
 * `run_id` (a run of more than 50 records is several calls) are one row. An item belongs to the push in
 * which it first appeared (`proposals.first_run_id`), not to the latest push that grew it (`last_run_id`):
 * "what did that scan yield, and what became of it" has one stable answer per item, while `last_run_id`
 * moves the item to a newer push every time its evidence grows. `created`/`updated` come from the push rows.
 * Merged items count in no status column, so `open + accepted + rejected + snoozed` may be below `created`.
 * `deciding_minutes` (with `first_decided_at`) and `triage_minutes` (with `decided_at`) are time to triage:
 * see `triageOf`.
 * @param {Db} db
 * @param {string} projectKey
 * @returns {Promise<PushRetro[]>}
 */
async function pushRetros(db, projectKey) {
  const rows = await db.query('SELECT run_id, head_sha, at, created, updated FROM pushes WHERE project_key = ? ORDER BY at DESC, id LIMIT 500', [projectKey]);
  /** @type {Map<string, {run_id: string, head_sha?: string, at: string, first_at: string, created: number, updated: number}>} */
  const byRun = new Map();
  for (const r of rows) {
    const k = String(r.run_id);
    const g = byRun.get(k);
    if (!g) {
      byRun.set(k, /** @type {any} */ (omitAbsent({ run_id: k, head_sha: r.head_sha, at: String(r.at), first_at: String(r.at), created: Number(r.created), updated: Number(r.updated) })));
    } else {
      g.created += Number(r.created);
      g.updated += Number(r.updated);
      g.first_at = String(r.at); // rows come `at DESC`: the last one seen is the run's earliest push
    }
  }
  const newest = [...byRun.values()].slice(0, RETRO_PUSHES);
  if (newest.length === 0) return [];
  const marks = newest.map(() => '?').join(', ');
  const counts = await db.query(
    `SELECT first_run_id, status, COUNT(*) AS n, MIN(decided_at) AS first_at, MAX(decided_at) AS last_at FROM proposals
      WHERE project_key = ? AND first_run_id IN (${marks}) GROUP BY first_run_id, status`,
    [projectKey, ...newest.map((g) => g.run_id)],
  );
  return newest.map(({ first_at, ...g }) => {
    /** @type {Record<string, number>} */
    const by = { open: 0, accepted: 0, rejected: 0, snoozed: 0 };
    const mine = counts.filter((c) => String(c.first_run_id) === g.run_id);
    for (const c of mine) if (String(c.status) in by) by[String(c.status)] = Number(c.n);
    const total = g.created + g.updated;
    return /** @type {PushRetro} */ (omitAbsent({
      ...g, dup_rate: total > 0 ? Math.round((g.updated / total) * 100) / 100 : undefined,
      open: by.open, accepted: by.accepted, rejected: by.rejected, snoozed: by.snoozed,
      ...(by.open === 0 ? triageOf(first_at, mine) : {}),
    }));
  });
}

/**
 * Time to triage one push whose items are all decided, as two figures over its accepted, rejected and snoozed
 * items. `deciding_minutes` runs from the first decision (`first_decided_at`) to the last one (`decided_at`):
 * the time spent deciding, which goal G-1 reads. `triage_minutes` runs from the run's earliest push to the last
 * decision, so it also counts the time the inbox waited (a Friday push decided on Monday). Both are whole
 * minutes rounded up. Merged items are not a triage answer of their own, so a push whose items are all merged
 * has none of the keys; so does a clock that runs backwards (a last decision stamped before the push).
 * @param {string} pushedAt
 * @param {Row[]} groups  this push's `(status, n, first_at, last_at)` rows, without open ones
 * @returns {{first_decided_at?: string, decided_at?: string, deciding_minutes?: number, triage_minutes?: number}}
 */
function triageOf(pushedAt, groups) {
  let first = '';
  let last = '';
  for (const c of groups) {
    const s = String(c.status);
    if (s !== 'accepted' && s !== 'rejected' && s !== 'snoozed') continue;
    if (isIso(c.last_at) && String(c.last_at) > last) last = String(c.last_at);
    if (isIso(c.first_at) && (!first || String(c.first_at) < first)) first = String(c.first_at);
  }
  const ms = last ? Date.parse(last) - Date.parse(pushedAt) : NaN;
  if (!(ms >= 0)) return {};
  if (!first) first = last;
  return {
    first_decided_at: first, decided_at: last,
    deciding_minutes: Math.ceil((Date.parse(last) - Date.parse(first)) / 60000), triage_minutes: Math.ceil(ms / 60000),
  };
}

/**
 * Accepted items without an outcome, with the Jira status of their issue. Items whose issue is done come
 * first (newest decision first inside each group). When Jira cannot be read, every candidate answers
 * `issue_status: "unknown"` and `done: false`; the call never fails for it.
 * @param {Deps} deps
 * @param {string} projectKey
 * @returns {Promise<OutcomeCandidate[]>}
 */
export async function candidatesOf(deps, projectKey) {
  const rows = await deps.db.query(
    `SELECT * FROM proposals p WHERE p.project_key = ? AND p.status = 'accepted' AND p.issue_ref IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM outcomes o WHERE o.ref = p.ref) ORDER BY p.decided_at DESC, p.id DESC LIMIT ${CANDIDATE_SCAN}`,
    [projectKey],
  );
  const items = rows.map(toProposal);
  const delivered = await deliveriesOf(deps.db, items.map((p) => p.id));
  /** @type {Record<string, {name: string, category: string}>} */
  let status = {};
  if (items.length && deps.jira) {
    try { status = await deps.jira.issueStatuses([...new Set(items.map((p) => /** @type {string} */ (p.issue_ref)))]); } catch (e) {
      logLine(deps, { dowser: 'warn', what: 'jira issue statuses', error: errTag(e) });
    }
  }
  const all = items.map((p) => {
    const s = status[/** @type {string} */ (p.issue_ref)];
    const dv = delivered.get(p.id);
    // an issue event (core/delivery.mjs) is fresher than the poll; the poll answers until one has arrived
    const jira = typeof dv?.jira_state === 'string' ? String(dv.jira_state) : undefined;
    const done = jira ? jira === 'delivered' : s ? s.category === 'done' : false;
    const code = typeof dv?.code_state === 'string' ? String(dv.code_state) : undefined;
    return /** @type {OutcomeCandidate} */ (omitAbsent({
      ref: p.ref, title: p.title, issue_ref: /** @type {string} */ (p.issue_ref), issue_url: p.issue_url ?? '',
      issue_status: jira ? String(dv?.jira_status ?? jira) : s ? s.name : 'unknown', done,
      delivery: jira, code_state: code,
      still_in_code: done && code === 'present' ? true : undefined,
      recurred: dv?.recurred_at ? true : undefined,
    }));
  });
  return [...all.filter((c) => c.done), ...all.filter((c) => !c.done)].slice(0, CANDIDATES_MAX);
}

/**
 * `reflect.data`: the whole Learning tab for one inbox.
 * @param {Deps} deps
 * @param {Record<string, any>} p
 * @returns {Promise<ReflectData>}
 */
export async function reflectData(deps, p) {
  const { db } = deps;
  const projectKey = needStr(p, 'project_key');
  await needInbox(db, projectKey);

  /** @type {Record<string, number>} */
  const totals = Object.fromEntries(INBOX_STATUSES.map((s) => [s, 0]));
  /** @type {Map<string, LensYield>} */
  const yields = new Map();
  for (const r of await db.query('SELECT lens, status, COUNT(*) AS n FROM proposals WHERE project_key = ? GROUP BY lens, status', [projectKey])) {
    const n = Number(r.n);
    const s = String(r.status);
    if (s in totals) totals[s] += n;
    let y = yields.get(String(r.lens));
    if (!y) yields.set(String(r.lens), (y = { lens: String(r.lens), proposed: 0, accepted: 0, rejected: 0, snoozed: 0, open: 0 }));
    y.proposed += n;
    if (s === 'accepted' || s === 'rejected' || s === 'snoozed' || s === 'open') y[s] += n;
  }
  // Only lenses that proposed something: a lens with no row was not run (unmeasured), not a measured zero.
  const lens_yield = [...yields.keys()].sort((a, b) => lensRank(a) - lensRank(b) || a.localeCompare(b)).map((l) => /** @type {LensYield} */ (yields.get(l)));

  const rejects = (await db.query(
    "SELECT lens, reason, COUNT(*) AS n FROM proposals WHERE project_key = ? AND status = 'rejected' AND reason IS NOT NULL GROUP BY lens, reason ORDER BY n DESC, lens, reason",
    [projectKey],
  )).map((r) => ({ lens: String(r.lens), reason: String(r.reason), count: Number(r.n) }));

  const noteRows = await db.query(
    `SELECT v.status, v.note, v.decided_by, v.decided_at, v.external_ref, p.title FROM verdicts v
      JOIN proposals p ON p.project_key = v.project_key AND p.fp = v.fp
      WHERE v.project_key = ? AND v.note IS NOT NULL AND v.note <> '' AND v.status IN ('accepted', 'rejected', 'snoozed')
      ORDER BY v.decided_at DESC, v.seq DESC LIMIT ${NOTES_MAX_SHOWN}`,
    [projectKey],
  );
  const ruleRows = await db.query("SELECT * FROM rules WHERE project_key = ? ORDER BY CASE state WHEN 'offered' THEN 0 ELSE 1 END, offered_at DESC, id", [projectKey]);
  const outcomeRows = await db.query(
    `SELECT o.*, p.title FROM outcomes o JOIN proposals p ON p.ref = o.ref WHERE o.project_key = ? ORDER BY o.recorded_at DESC, o.ref DESC LIMIT ${OUTCOMES_MAX}`,
    [projectKey],
  );
  const names = await namesOf(deps, [...noteRows.map((r) => r.decided_by), ...ruleRows.map((r) => r.decided_by), ...outcomeRows.map((r) => r.decided_by)]);
  const stored = await trustOf(db, projectKey);
  const trust = stored && await readableTrust(deps, projectKey, stored);
  // the verdict log counted apart for people and for a delegate (core/delegate.mjs): a delegate's verdicts teach the
  // memory, but the tab never lets them pass for a person's
  const zero = () => /** @type {Record<VerdictStatus, number>} */ (Object.fromEntries(VERDICT_STATUSES.map((s) => [s, 0])));
  const verdicts_by = { human: zero(), delegate: zero() };
  for (const r of await db.query(
    `SELECT CASE WHEN decided_by LIKE ? THEN 'delegate' ELSE 'human' END AS who, status, COUNT(*) AS n FROM verdicts WHERE project_key = ? GROUP BY who, status`,
    [`${DELEGATE_KIND}:%`, projectKey],
  )) {
    const side = verdicts_by[r.who === 'delegate' ? 'delegate' : 'human'];
    const s = String(r.status);
    if (isOneOf(VERDICT_STATUSES, s)) side[/** @type {VerdictStatus} */ (s)] += Number(r.n);
  }
  // verdicts from before v038 get their prediction once, so an existing inbox has a figure on its first read
  try { await backfillPredictions(deps, { budgetMs: 3000 }); } catch (e) {
    logLine(deps, { dowser: 'warn', what: 'prediction backfill', error: errTag(e) });
  }
  const prediction = await predictionOf(db, projectKey);

  return {
    totals: /** @type {ReflectData['totals']} */ (totals),
    rejects,
    notes: noteRows.map((r) => omitAbsent({
      ref: String(r.external_ref), title: String(r.title), status: r.status, note: String(r.note),
      decided_by_name: names[String(r.decided_by)], decided_at: String(r.decided_at),
    })),
    pushes: await pushRetros(db, projectKey),
    lens_yield,
    rules: ruleRows.map((r) => {
      // an accepted rule carries the skill's overrule count as last synced; RETIRE_OVERRULES or more flags it for retirement
      const n = r.state === 'accepted' ? stored?.overrules?.[String(r.id)] : undefined;
      return omitAbsent({ ...toRuleRow(r), decided_by_name: r.decided_by ? names[String(r.decided_by)] : undefined,
        overrules: n, retire: n !== undefined && n >= RETIRE_OVERRULES ? true : undefined });
    }),
    candidates: await candidatesOf(deps, projectKey),
    outcomes: outcomeRows.map((r) => omitAbsent({ ...toOutcome(r), title: String(r.title), decided_by_name: names[String(r.decided_by)] })),
    ...(trust ? { trust } : {}),
    verdicts_by,
    ...(prediction ? { prediction } : {}),
  };
}

// --------------------------------------------------------------------------------- "Did Dowser call it?"

/** Below this many scored decisions a figure is counts only, never a percentage. */
export const PREDICTION_RATE_MIN = 5;
/** The newest misses shown with Dowser's why beside the person's reason. */
export const PREDICTION_MISSES = 5;
/** What each predicted verdict means as a decision; the order ranks them (overrated = predicted above the decision). */
const CALL_RANK = /** @type {const} */ ({ accept: 2, defer: 1, reject: 0 });
const STATUS_RANK = /** @type {const} */ ({ accepted: 2, snoozed: 1, rejected: 0 });
/** The verdict rows a prediction is scored on: a person's accept, reject or snooze of a card that carried one. Merges
 * are not an answer to "should we do this", and a delegate's verdicts never pass for a person's (`?` = the delegate kind). */
const SCORED = `v.project_key = ? AND v.predicted_verdict IS NOT NULL AND v.status IN ('accepted', 'rejected', 'snoozed') AND v.decided_by NOT LIKE ?`;
const AGREES = `((v.predicted_verdict = 'accept' AND v.status = 'accepted') OR (v.predicted_verdict = 'reject' AND v.status = 'rejected')
  OR (v.predicted_verdict = 'defer' AND v.status = 'snoozed'))`;

/** The checking methods the scan's evaluation lines name ("Method: quote - ..."); anything else is `other`. */
export const METHODS = /** @type {const} */ (['quote', 'count', 'run', 'test', 'measure']);
const METHOD_CASE = `CASE ${METHODS.map((m) => `WHEN p.record_json LIKE '%Method: ${m}%' THEN '${m}'`).join(' ')} ELSE 'other' END`;

/**
 * @param {number} n @param {number} agreed @param {number} over @param {number} under
 * @returns {import('./types.mjs').PredictionCount}
 */
const countOf = (n, agreed, over, under) => /** @type {import('./types.mjs').PredictionCount} */ (omitAbsent({
  n, agreed, overrated: over, underrated: under, rate: n >= PREDICTION_RATE_MIN ? Math.round((agreed / n) * 100) / 100 : undefined,
}));

/**
 * "Did Dowser call it?": how often the card's predicted verdict, as stamped on each verdict at decision time
 * (verdicts.mjs predictionOf), matched the person's decision, per lens and overall, split into overrated (Dowser
 * called it higher than the person: accept over snooze or reject, defer over reject) and underrated; plus the newest
 * misses with Dowser's why beside the person's reason. Every verdict row counts once: a card reopened and decided again
 * is scored on each decision, against the prediction it carried at that moment. One grouped read and one read of the
 * misses. Undefined when no decision has been scored (unmeasured, not zero).
 * @param {Db} db
 * @param {string} projectKey
 * @returns {Promise<import('./types.mjs').Prediction | undefined>}
 */
export async function predictionOf(db, projectKey) {
  const groups = await db.query(
    `SELECT p.lens, v.predicted_verdict AS pv, v.status, COUNT(*) AS n FROM verdicts v
      JOIN proposals p ON p.project_key = v.project_key AND p.fp = v.fp
      WHERE ${SCORED} GROUP BY p.lens, v.predicted_verdict, v.status`,
    [projectKey, `${DELEGATE_KIND}:%`],
  );
  /** @type {Map<string, [number, number, number, number]>} */
  const byLens = new Map();
  const all = [0, 0, 0, 0];
  for (const g of groups) {
    const pv = String(g.pv);
    const st = String(g.status);
    if (!isOneOf(VERDICTS, pv) || !(st in STATUS_RANK)) continue;
    const n = Number(g.n);
    const d = CALL_RANK[/** @type {keyof typeof CALL_RANK} */ (pv)] - STATUS_RANK[/** @type {keyof typeof STATUS_RANK} */ (st)];
    const row = byLens.get(String(g.lens)) ?? [0, 0, 0, 0];
    byLens.set(String(g.lens), row);
    for (const r of [row, all]) { r[0] += n; if (d === 0) r[1] += n; else if (d > 0) r[2] += n; else r[3] += n; }
  }
  if (all[0] === 0) return undefined;
  // L2: the blind / seen axis (verdicts.blind: 1 decided with the prediction sealed, 0 seen; NULL = not known, in
  // neither) and the checking-method axis (the card's "Method: <kind>" evaluation line, matched portably with LIKE)
  const axes = await db.query(
    `SELECT v.blind AS b, ${METHOD_CASE} AS m, CASE WHEN ${AGREES} THEN 1 ELSE 0 END AS ok, COUNT(*) AS n FROM verdicts v
      JOIN proposals p ON p.project_key = v.project_key AND p.fp = v.fp
      WHERE ${SCORED} GROUP BY v.blind, ${METHOD_CASE}, CASE WHEN ${AGREES} THEN 1 ELSE 0 END`,
    [projectKey, `${DELEGATE_KIND}:%`],
  );
  /** @type {Record<string, [number, number]>} */
  const seal = { blind: [0, 0], seen: [0, 0] };
  /** @type {Map<string, [number, number]>} */
  const byMethod = new Map();
  for (const a of axes) {
    const n = Number(a.n);
    const ok = Number(a.ok) === 1 ? n : 0;
    if (a.b !== null && a.b !== undefined) { const s = seal[Number(a.b) === 1 ? 'blind' : 'seen']; s[0] += n; s[1] += ok; }
    const m = byMethod.get(String(a.m)) ?? [0, 0];
    byMethod.set(String(a.m), m);
    m[0] += n; m[1] += ok;
  }
  /** @param {[number, number]} c */
  const rateOf = ([n, agreed]) => /** @type {import('./types.mjs').PredictionAxis} */ (omitAbsent({ n, agreed, rate: n >= PREDICTION_RATE_MIN ? Math.round((agreed / n) * 100) / 100 : undefined }));
  const missRows = await db.query(
    `SELECT v.external_ref, v.status, v.reason, v.note, v.predicted_verdict, v.predicted_why, v.decided_at, p.title, p.lens FROM verdicts v
      JOIN proposals p ON p.project_key = v.project_key AND p.fp = v.fp
      WHERE ${SCORED} AND NOT ${AGREES} ORDER BY v.decided_at DESC, v.seq DESC LIMIT ${PREDICTION_MISSES}`,
    [projectKey, `${DELEGATE_KIND}:%`],
  );
  return {
    ...countOf(all[0], all[1], all[2], all[3]),
    lenses: [...byLens.entries()].sort(([a], [b]) => lensRank(a) - lensRank(b) || a.localeCompare(b))
      .map(([lens, r]) => ({ lens, ...countOf(r[0], r[1], r[2], r[3]) })),
    ...(seal.blind[0] > 0 ? { blind: rateOf(seal.blind) } : {}),
    ...(seal.seen[0] > 0 ? { seen: rateOf(seal.seen) } : {}),
    methods: [...byMethod.entries()].sort(([a], [b]) => (a === 'other' ? 1 : 0) - (b === 'other' ? 1 : 0) || a.localeCompare(b))
      .map(([method, c]) => ({ method, ...rateOf(c) })),
    misses: missRows.map((r) => /** @type {import('./types.mjs').PredictionMiss} */ (omitAbsent({
      ref: String(r.external_ref), title: String(r.title), lens: String(r.lens), predicted: r.predicted_verdict, predicted_why: r.predicted_why,
      status: r.status, reason: r.reason, note: r.note, decided_at: String(r.decided_at),
    }))),
  };
}

/** Marks the one-time backfill of predictions on verdicts from before v038 as done. */
const PREDICTION_BACKFILL = 'predictions_backfill_v1';
/** Verdict rows the backfill reads a page. */
const PREDICTION_BACKFILL_PAGE = 200;

/**
 * Once per installation: stamps the prediction on verdicts logged before v038 from the card as it is stored now
 * (`proposals.record_json`), so existing inboxes have a "Did Dowser call it?" figure on day one. Only rows whose card
 * carries a prediction are read (a portable LIKE; the JSON is checked in code). Runs from the migrate trigger and, until
 * it has finished once, from `reflect.data` within `budgetMs`; an unfinished run resumes on the next call (stamped rows
 * no longer match). A verdict decided after v038 is stamped at decision time and never touched here.
 * @param {Deps} deps
 * @param {{budgetMs?: number, page?: number}} [o]
 * @returns {Promise<{stamped: number, more?: true}>}
 */
export async function backfillPredictions(deps, { budgetMs = 5000, page = PREDICTION_BACKFILL_PAGE } = {}) {
  const { db } = deps;
  if (await counterValue(db, PREDICTION_BACKFILL) > 0) return { stamped: 0 };
  const start = deps.now().getTime();
  let stamped = 0;
  let after = { key: '', seq: 0 };
  for (;;) {
    const rows = await db.query(
      `SELECT v.project_key, v.seq, p.record_json FROM verdicts v JOIN proposals p ON p.project_key = v.project_key AND p.fp = v.fp
        WHERE v.predicted_verdict IS NULL AND p.record_json LIKE '%"predicted_verdict"%' AND (v.project_key > ? OR (v.project_key = ? AND v.seq > ?))
        ORDER BY v.project_key, v.seq LIMIT ${page}`,
      [after.key, after.key, after.seq],
    );
    for (const r of rows) {
      if (deps.now().getTime() - start >= budgetMs) return { stamped, more: true };
      /** @type {any} */
      let rec;
      try { rec = JSON.parse(String(r.record_json)); } catch { continue; }
      if (!isOneOf(VERDICTS, rec?.predicted_verdict)) continue;
      const why = typeof rec.predicted_why === 'string' && rec.predicted_why.trim() ? rec.predicted_why : null;
      const u = await db.exec('UPDATE verdicts SET predicted_verdict = ?, predicted_why = ? WHERE project_key = ? AND seq = ? AND predicted_verdict IS NULL',
        [rec.predicted_verdict, why, String(r.project_key), Number(r.seq)]);
      stamped += u.affectedRows;
    }
    if (rows.length < page) break;
    const last = rows[rows.length - 1];
    after = { key: String(last.project_key), seq: Number(last.seq) };
  }
  await nextCounter(db, PREDICTION_BACKFILL);
  return { stamped };
}

/** @param {string} lens */
const lensRank = (lens) => { const i = /** @type {readonly string[]} */ (LENSES).indexOf(lens); return i < 0 ? LENSES.length : i; };

// --------------------------------------------------------------------------------------------- rule.decide

/**
 * `rule.decide`: offered -> accepted|declined by the caller (compare-and-set), or accepted -> retired (a rule people
 * keep overruling, retired by a person; one statement, CAS on the state). `text` (accept only) replaces the draft
 * wording. A rule not in the state the move starts from is refused with its current state.
 * @param {Deps} deps
 * @param {Record<string, any>} p
 * @param {string} accountId
 * @returns {Promise<{rule: RuleRow}>}
 */
export async function ruleDecide(deps, p, accountId) {
  const { db } = deps;
  const projectKey = needStr(p, 'project_key');
  const id = needStr(p, 'id');
  const state = p.state;
  if (state !== 'accepted' && state !== 'declined' && state !== 'retired') throw new AppError('bad-input', 'state must be accepted, declined or retired');
  const text = optStr(p, 'text');
  if (text !== undefined && state !== 'accepted') throw new AppError('bad-input', 'text goes only with accepting a rule');
  if (text !== undefined && text.length > RULE_TEXT_MAX) throw new AppError('bad-input', `text is longer than ${RULE_TEXT_MAX} characters`);
  await needInbox(db, projectKey);
  const cur = await db.query('SELECT * FROM rules WHERE project_key = ? AND id = ?', [projectKey, id]);
  if (cur.length === 0) throw new AppError('bad-input', `no rule ${id} in ${projectKey}`);
  const by = deciderOf(accountId);
  const at = deps.now().toISOString();
  const from = state === 'retired' ? 'accepted' : 'offered';
  const r = await db.exec(
    'UPDATE rules SET state = ?, text = ?, decided_by = ?, decided_at = ? WHERE project_key = ? AND id = ? AND state = ?',
    [state, text ?? String(cur[0].text), by, at, projectKey, id, from],
  );
  if (r.affectedRows !== 1) {
    const now = (await db.query('SELECT state FROM rules WHERE project_key = ? AND id = ?', [projectKey, id]))[0];
    throw new AppError('bad-input', `rule ${id} is ${now?.state ?? 'gone'}, not ${from}; reload it`);
  }
  const row = (await db.query('SELECT * FROM rules WHERE project_key = ? AND id = ?', [projectKey, id]))[0];
  const names = await namesOf(deps, [by]);
  return { rule: /** @type {RuleRow} */ (omitAbsent({ ...toRuleRow(row), decided_by_name: names[by] })) };
}

// ------------------------------------------------------------------------------------------ outcome.record

/**
 * `outcome.record`: how an accepted item turned out. One outcome per ref, for accepted items only; it is not
 * overwritten (a second call is refused with the rating on file).
 * @param {Deps} deps
 * @param {Record<string, any>} p
 * @param {string} accountId
 * @returns {Promise<{outcome: Outcome & {title: string, decided_by_name?: string}, candidates: OutcomeCandidate[]}>}
 */
export async function outcomeRecord(deps, p, accountId) {
  const { db } = deps;
  const item = await findProposal(db, needStr(p, 'ref'));
  if (!isOneOf(OUTCOME_RATINGS, p.rating)) throw new AppError('bad-input', `rating must be one of ${OUTCOME_RATINGS.join(', ')}`);
  const note = optStr(p, 'note');
  if (note !== undefined && note.length > NOTE_MAX) throw new AppError('bad-input', `note is longer than ${NOTE_MAX} characters`);
  if (item.status !== 'accepted' || !item.issue_ref) throw new AppError('bad-input', `${item.ref} is ${item.status}; an outcome is recorded only for an accepted item`);
  const have = await db.query('SELECT rating FROM outcomes WHERE ref = ?', [item.ref]);
  if (have.length) throw new AppError('bad-input', `${item.ref} already has an outcome (${have[0].rating})`);
  const by = deciderOf(accountId);
  const at = deps.now().toISOString();
  try {
    await db.exec('INSERT INTO outcomes (ref, project_key, fp, rating, note, issue_ref, decided_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [item.ref, item.project_key, item.fp, p.rating, sqlv(note), item.issue_ref, by, at]);
  } catch (e) {
    if (!(e instanceof DuplicateKey)) throw e;
    throw new AppError('bad-input', `${item.ref} already has an outcome`);
  }
  const names = await namesOf(deps, [by]);
  const outcome = omitAbsent({
    ref: item.ref, fp: item.fp, rating: p.rating, note, issue_ref: item.issue_ref, decided_by: by, recorded_at: at,
    title: item.title, decided_by_name: names[by],
  });
  return { outcome: /** @type {any} */ (outcome), candidates: await candidatesOf(deps, item.project_key) };
}
