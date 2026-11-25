// @ts-check
// Dowser memory and learning (WP2): the context pack a lens gets before it gathers, the near tier of the
// fingerprint (`similar`), ask-why (`show`), compact listing (`list`), rule offers learned from repeated
// rejections, and the runner's preferences. Pattern from ai-registry explorer (passes.md: a reason seen 3+
// times is offered as a preference rule; the operator accepts it) and friend/references/learning.md.
//
// Reads go straight to the store; every write is a compare-and-set or an idempotent insert. The resurfacing
// predicate stays in model.mjs (`resurfaces`) - nothing here decides who comes back.
import { createHash, randomBytes } from 'node:crypto';
import { linksOf } from './edges.mjs';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECIDER_RE, DELEGATE_KIND, DowserError, EVIDENCE_ROLES, LENSES, QUOTED_TYPES, STATUSES, heldBy, isOneOf } from './model.mjs';
import { matchAnchors, ruleMatch } from './rulebook.mjs';
import { dowserHome, isInside } from './paths.mjs';
import { endOf, outcomeCounts, outcomeNotes, outcomesOf } from './reflect.mjs';
import { GENERIC_TOKENS, topicTokens } from './predict.mjs';
import { directionFor } from './direction.mjs';
import { assertedChecks, clean, evidenceOf, getProposal, getRun, localDate, now, sql, transitionsOf, tx } from './store.mjs';
import { claimExpiredOf } from './proof.mjs';

/**
 * @typedef {import('./store.mjs').Db} Db
 * @typedef {import('./store.mjs').Row} Row
 * @typedef {{id: string, version: string, kinds: string[], budget: number, [k: string]: unknown}} LensPack
 */

/** Where the lens packs live: `skill/lenses/`. */
export const LENS_DIR = fileURLToPath(new URL('../../lenses/', import.meta.url));

/** Statuses `near` shows under NEAR_CAP: open items plus the ones a human held back (accepted ones have their own cap). */
const NEAR_STATUSES = ['candidate', 'verified', 'pushed', 'snoozed', 'rejected'];
/** Statuses whose fingerprints `propose` holds back (or that are folded into another item). */
const SUPPRESSED_STATUSES = ['rejected', 'snoozed', 'merged'];
export const NEAR_CAP = 40;
/** Accepted items `near` lists per lens (newest decision first), on top of the NEAR_CAP open and held-back ones. */
export const ACCEPTED_NEAR_CAP = 20;
export const EXEMPLAR_CAP = 5;
/** Accepted cards that went wrong, shown as what not to repeat (S3). */
export const COUNTER_EXEMPLAR_CAP = 3;
/** Accepted cards of a lens read to choose the exemplars (newest decision first). */
const EXEMPLAR_POOL = 60;
/** Outcome notes `context` carries per lens (newest first), and the length a note is clipped to there. */
export const OUTCOME_NOTES_CAP = 5;
export const NOTE_CAP = 300;
/** @param {string} s @param {number} n */
const clip = (s, n) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** Items of one (lens, reason, token) needed before a rule is offered (D5). */
export const RULE_THRESHOLD = 3;
/**
 * The reason one rejection is enough for: "true, but not where the product is going" is a team saying no to a
 * direction, so a single one becomes an exclude offer (operator default, tiger triage-memory C4).
 */
export const DIRECTION_REASON = 'not-our-direction';
/** Snoozed items of one (lens, token) that make a `later` offer. */
export const LATER_THRESHOLD = 2;
/**
 * The days an undated snooze counts as holding, from the day it was made, when it helps form a `later` offer
 * (operator default, tiger triage-memory follow-up 2026-11-25): a rule must expire on its own, and an undated
 * snooze has no day of its own to expire on.
 */
export const UNDATED_SNOOZE_DAYS = 30;

/** `day` (YYYY-MM-DD) plus `n` calendar days. @param {string} day @param {number} n */
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** Accepted items of one (lens, token), decided on at least FOCUS_DAYS distinct days, that make a `focus` offer. */
export const FOCUS_THRESHOLD = 3;
export const FOCUS_DAYS = 2;
/** New offers one `rules offer` makes at most (one call per run): the rest wait for the next run. */
export const OFFERS_PER_RUN = 2;
/** A rule's kind: exclude (do not propose), later (hold until a date, then expire on its own), focus (look for more). */
export const RULE_KINDS = /** @type {const} */ (['exclude', 'later', 'focus']);

// ------------------------------------------------------------------------------------------- lens packs

/**
 * Parses the YAML subset lens packs use in their frontmatter: `key: value` lines, where a value is an inline
 * list `[a, b]`, `true`/`false`, an integer, or a (possibly quoted) string. Unknown keys are kept, so a pack
 * may grow fields (e.g. `optional_sources`) without breaking older readers. Zero dependencies.
 * @param {string} text the whole pack
 * @returns {Record<string, unknown>}
 */
export function parseFrontmatter(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') throw new DowserError('lens pack has no frontmatter', 2);
  /** @type {Record<string, unknown>} */
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') return out;
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!m) throw new DowserError(`lens pack frontmatter line ${i + 1} is not key: value`, 2);
    out[m[1]] = scalarOrList(m[2].trim());
  }
  throw new DowserError('lens pack frontmatter is not closed with ---', 2);
}

/** @param {string} v @returns {unknown} */
function scalarOrList(v) {
  if (v.startsWith('[')) {
    if (!v.endsWith(']')) throw new DowserError(`unterminated list ${v}`, 2);
    const inner = v.slice(1, -1).trim();
    return inner ? inner.split(',').map((s) => unquote(s.trim())).filter((s) => s !== '') : [];
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  return unquote(v);
}

/** @param {string} s */
const unquote = (s) => (/^(['"]).*\1$/.test(s) ? s.slice(1, -1) : s);

/**
 * The lens pack's frontmatter, checked: `id` matches the lens, `version` is a string, `kinds` is a non-empty
 * list, `budget` a positive integer. An unknown lens or a missing pack exits 2.
 * @param {string} lens
 * @param {string} [dir]
 * @returns {LensPack}
 */
export function loadLensPack(lens, dir = LENS_DIR) {
  if (!isOneOf(LENSES, lens)) throw new DowserError(`unknown lens ${JSON.stringify(lens)} (one of ${LENSES.join(', ')})`, 2);
  /** @type {string} */
  let text;
  try { text = readFileSync(join(dir, `${lens}.md`), 'utf8'); } catch (e) {
    throw new DowserError(`lens pack ${lens}.md is not readable (${/** @type {Error} */ (e).message})`, 2);
  }
  const fm = parseFrontmatter(text);
  if (fm.id !== lens) throw new DowserError(`lens pack ${lens}.md declares id ${JSON.stringify(fm.id)}`, 2);
  if (typeof fm.version !== 'string' || !fm.version) throw new DowserError(`lens pack ${lens}.md has no version`, 2);
  if (!Array.isArray(fm.kinds) || fm.kinds.length === 0) throw new DowserError(`lens pack ${lens}.md declares no kinds`, 2);
  if (!Number.isInteger(fm.budget) || /** @type {number} */ (fm.budget) < 1) throw new DowserError(`lens pack ${lens}.md has no positive budget`, 2);
  if (fm.roles !== undefined) rolesOf(lens, fm.roles);
  return /** @type {LensPack} */ (fm);
}

/**
 * A pack's `roles` frontmatter (`roles: [doc=change, code=keep]`) as {evidence type: role}: the default done role of
 * that pack's code/doc evidence rows (model.mjs EVIDENCE_ROLES), which a candidate's own `role` overrides. A type the
 * list does not name has no default (today's rule). Malformed exits 2, naming the pack.
 * @param {string} lens
 * @param {unknown} raw
 * @returns {Partial<Record<typeof QUOTED_TYPES[number], typeof EVIDENCE_ROLES[number]>>}
 */
export function rolesOf(lens, raw) {
  if (raw === undefined) return {};
  if (!Array.isArray(raw)) throw new DowserError(`lens pack ${lens}.md: roles is a list like [doc=change, code=keep]`, 2);
  /** @type {Record<string, string>} */
  const out = {};
  for (const item of raw) {
    const m = String(item).match(/^([a-z]+)=([a-z]+)$/);
    if (!m || !isOneOf(QUOTED_TYPES, m[1]) || !isOneOf(EVIDENCE_ROLES, m[2])) {
      throw new DowserError(`lens pack ${lens}.md: roles entry ${JSON.stringify(item)} is not <${QUOTED_TYPES.join('|')}>=<${EVIDENCE_ROLES.join('|')}>`, 2);
    }
    out[m[1]] = m[2];
  }
  return /** @type {any} */ (out);
}

/**
 * Every readable pack's default evidence roles (`rolesOf`), keyed by lens; a broken pack is left out, as in packStatus.
 * @param {string} [dir]
 * @returns {Record<string, Partial<Record<string, typeof EVIDENCE_ROLES[number]>>>}
 */
export function packRoles(dir = LENS_DIR) {
  /** @type {Record<string, Partial<Record<string, typeof EVIDENCE_ROLES[number]>>>} */
  const out = {};
  for (const lens of LENSES) {
    try { out[lens] = rolesOf(lens, loadLensPack(lens, dir).roles); } catch (e) { if (!(e instanceof DowserError)) throw e; }
  }
  return out;
}

/**
 * Every readable lens's closed kind list, read from its pack's frontmatter (`loadLensPack`), and why each
 * unreadable pack failed. One broken pack (a typo in a forked pack) leaves the other lenses working: its lens is
 * absent from `kinds`, so `propose` refuses that lens's lines naming the pack, and `outbox` sends no kinds for it.
 * @param {string} [dir]
 * @returns {{kinds: Record<string, string[]>, broken: Record<string, string>}}
 */
export function packStatus(dir = LENS_DIR) {
  /** @type {Record<string, string[]>} */
  const kinds = {};
  /** @type {Record<string, string>} */
  const broken = {};
  for (const lens of LENSES) {
    try { kinds[lens] = loadLensPack(lens, dir).kinds; } catch (e) {
      if (!(e instanceof DowserError)) throw e;
      broken[lens] = e.message;
    }
  }
  return { kinds, broken };
}

/**
 * Every readable lens's closed kind list (`packStatus`): the one source of the kinds `propose` checks and
 * `outbox` sends. Exits 2 only when NO pack is readable; a single broken pack drops just its lens.
 * @param {string} [dir]
 * @returns {Record<string, string[]>}
 */
export function packKinds(dir = LENS_DIR) {
  const { kinds, broken } = packStatus(dir);
  if (Object.keys(kinds).length === 0) throw new DowserError(Object.values(broken)[0] ?? 'no lens pack is readable', 2);
  return kinds;
}

// ------------------------------------------------------------------------------------------- shared

/** topicTokens lives in predict.mjs (propose's precedent search uses it too); re-exported here. */
export { topicTokens } from './predict.mjs';

/** @param {Row} r @param {string} k */
const parsed = (r, k) => (r[k] === null || r[k] === undefined ? undefined : JSON.parse(r[k]));

// ------------------------------------------------------------------------------------------- context

/**
 * The context pack for one lens in one run: what the lens must not re-propose, what it already knows, the
 * runner's accepted rules and the accepted exemplars, plus the pack's version, kinds and budget. `near` lists the
 * open and held-back items (up to NEAR_CAP), then the accepted ones (up to ACCEPTED_NEAR_CAP, newest decision
 * first), each with fp, title, topic, anchors and status, so a lens reuses a known item's topic and quotes it by fp.
 * `near` rows carry the person's `reason` and `note` (clipped to NOTE_CAP) when the item has them; `exemplars`
 * carry their fp. `outcomes` counts how the lens's
 * accepted items fared once built ({right, partly, wrong}, latest rating per item) and carries up to
 * OUTCOME_NOTES_CAP of their notes (`notes: [{title, rating, note}]`, newest first, omitted when none); `outcomes`
 * is omitted when none was recorded.
 * `since_sha` is the run's base_sha on an incremental run (omitted otherwise). `direction` is what the team set
 * for this lens in Forge Settings, as `ingest-direction` cached it on the run (omitted when there is none); a
 * local `focus` applies on top of it for this run. Absent values are omitted.
 * @param {Db} db
 * @param {{runId: string, lens: string, focus?: string, lensDir?: string}} o
 * @returns {Row}
 */
export function contextPack(db, { runId, lens, focus, lensDir }) {
  const pack = loadLensPack(lens, lensDir);
  const run = getRun(db, runId);
  if (!run) throw new DowserError(`run ${runId} does not exist`, 2);

  const suppressed = /** @type {Row[]} */ (db.prepare(
    `SELECT fp FROM proposals WHERE lens = ? AND status IN (${SUPPRESSED_STATUSES.map(() => '?').join(',')}) ORDER BY fp`,
  ).all(lens, ...SUPPRESSED_STATUSES)).map((r) => String(r.fp));

  // a held-back item carries the person's reason and note: titles alone are not memory (scan-finding/1)
  const near = /** @type {Row[]} */ (db.prepare(
    `SELECT fp, title, topic, anchors_json, status, reason, note FROM proposals WHERE lens = ? AND status IN (${NEAR_STATUSES.map(() => '?').join(',')})
     ORDER BY updated_at DESC, fp LIMIT ?`,
  ).all(lens, ...NEAR_STATUSES, NEAR_CAP)).map((r) => /** @type {Row} */ (clean({
    fp: r.fp, title: r.title, topic: r.topic, anchors: parsed(r, 'anchors_json'), status: r.status,
    reason: r.reason, note: typeof r.note === 'string' ? clip(r.note, NOTE_CAP) : undefined,
  })));
  // accepted items are known items too: without them a lens re-words decided work into a "new" proposal and cannot
  // quote an accepted precedent by fp (self-scan cycle 2: 9 accepted doc-drift items, 0 in near). Own cap, so a long
  // accepted history never pushes the open and held-back items out.
  for (const r of /** @type {Row[]} */ (db.prepare(
    `SELECT fp, title, topic, anchors_json, status, note FROM proposals WHERE lens = ? AND status = 'accepted'
     ORDER BY decided_at DESC, updated_at DESC, fp LIMIT ?`,
  ).all(lens, ACCEPTED_NEAR_CAP))) {
    // how it turned out rides along (S3): the latest rating and the Jira fate, so a lens does not copy an accept that went wrong
    const end = endOf(db, String(r.fp));
    near.push(/** @type {Row} */ (clean({
      fp: r.fp, title: r.title, topic: r.topic, anchors: parsed(r, 'anchors_json'), status: r.status,
      note: typeof r.note === 'string' ? clip(r.note, NOTE_CAP) : undefined, outcome: end.rating, fate: end.fate,
    })));
  }

  // accepted rules of the lens; a `later` rule holds until its date, then drops out on its own
  const ruleRows = activeRules(db, lens, localDate());
  const rules = ruleRows.map((r) => ({ id: String(r.id), text: String(r.text) }));

  // exemplars teach by how the work turned out (S3, exposure is not credit): proven first (rated right, or its quoted
  // problem resolved in the code), then unrated, then rated partly; an accept that ended badly (rated wrong, abandoned
  // in Jira, found again after delivery) is never an exemplar: up to COUNTER_EXEMPLAR_CAP of them are counter_exemplars
  const pool = /** @type {Row[]} */ (db.prepare(
    `SELECT p.fp, p.title, p.rationale, p.effort_json FROM proposals p WHERE p.lens = ? AND p.status = 'accepted'
     ORDER BY p.decided_at DESC, (SELECT MAX(t.id) FROM transitions t WHERE t.fp = p.fp) DESC LIMIT ?`,
  ).all(lens, EXEMPLAR_POOL)).map((r, i) => ({ r, i, end: endOf(db, String(r.fp)) }));
  const tier = (/** @type {ReturnType<typeof endOf>} */ e) => (e.proven ? 0 : e.rating === undefined ? 1 : 2);
  const exemplarRows = pool.filter((x) => !x.end.bad_end).sort((a, b) => tier(a.end) - tier(b.end) || a.i - b.i).slice(0, EXEMPLAR_CAP).map((x) => x.r);
  const counterExemplars = pool.filter((x) => x.end.bad_end).slice(0, COUNTER_EXEMPLAR_CAP)
    .map((x) => /** @type {Row} */ (clean({ fp: x.r.fp, title: x.r.title, outcome: x.end.rating, fate: x.end.fate, why: clip(String(x.end.why), NOTE_CAP) })));
  // the exemplars' evidence types in one query, not one per exemplar
  /** @type {Map<string, string[]>} */
  const typesOf = new Map();
  for (const e of /** @type {Row[]} */ (db.prepare(
    'SELECT DISTINCT fp, type FROM evidence WHERE fp IN (SELECT value FROM json_each(?)) ORDER BY fp, type',
  ).all(JSON.stringify(exemplarRows.map((r) => String(r.fp)))))) {
    const list = typesOf.get(String(e.fp)) ?? [];
    list.push(String(e.type));
    typesOf.set(String(e.fp), list);
  }
  const exemplars = exemplarRows.map((r) => ({
    fp: r.fp, title: r.title, rationale: r.rationale, effort: parsed(r, 'effort_json'),
    evidence_types: typesOf.get(String(r.fp)) ?? [],
  }));

  const counts = outcomeCounts(db, lens);
  const notes = counts ? outcomeNotes(db, lens, OUTCOME_NOTES_CAP, NOTE_CAP) : [];
  return /** @type {Row} */ (clean({
    lens, lens_version: pack.version, kinds: pack.kinds, budget: pack.budget, suppressed, near, rules, exemplars,
    counter_exemplars: counterExemplars.length ? counterExemplars : undefined,
    outcomes: counts ? { ...counts, ...(notes.length ? { notes } : {}) } : undefined,
    since_sha: run.mode === 'incremental' ? run.base_sha : undefined,
    focus: focus ?? run.focus,
    direction: withLearned(directionFor(db, runId, lens), ruleRows),
  }));
}

/**
 * The accepted rules of a lens that hold today: every accepted rule but a `later` one whose date has come (it
 * expires on its own, as a dated snooze wakes on its day). Oldest decision first.
 * @param {Db} db
 * @param {string} lens
 * @param {string} today `YYYY-MM-DD`
 * @returns {Row[]}
 */
export function activeRules(db, lens, today) {
  return /** @type {Row[]} */ (db.prepare(
    "SELECT * FROM rules WHERE lens = ? AND state = 'accepted' AND NOT (kind = 'later' AND (until IS NULL OR until <= ?)) ORDER BY decided_at, id",
  ).all(lens, today));
}

/**
 * The team's direction with what the team accepted from Dowser's offers added under `learned`
 * (`[{id, kind, text, tokens, until?}]`, read-only: it changes only when a rule is decided). Undefined when there is
 * neither.
 * @param {import('./direction.mjs').LensDirection | undefined} direction
 * @param {Row[]} rules  activeRules
 * @returns {Row | undefined}
 */
function withLearned(direction, rules) {
  const learned = rules.map((r) => {
    const c = r.cluster_json ? JSON.parse(String(r.cluster_json)) : {};
    const tokens = typeof c.token === 'string' ? [c.token, ...(Array.isArray(c.also_tokens) ? c.also_tokens : [])] : undefined;
    return /** @type {Row} */ (clean({ id: String(r.id), kind: String(r.kind), text: String(r.text), tokens, until: r.until }));
  });
  if (!learned.length) return direction;
  return { ...(direction ?? {}), learned };
}

// ------------------------------------------------------------------------------------------- similar

/**
 * The near tier of the fingerprint (D3): items of the same lens that share at least one normalized anchor or
 * at least two topic tokens with `fp`, plus items of ANOTHER lens that share at least one normalized SYMBOL anchor
 * (`path#symbol`; those carry `lens` and `cross_lens: true`: one lens's card can be the union of another lens's
 * cards on the same code), any status except `dropped`. Noise the self-scan showed is left out: a shared whole-file
 * anchor (`SKILL.md`, `dowser.mjs`) never makes a cross-lens hit, and GENERIC_TOKENS (`docs`, `md`, `lens`, ...)
 * never count as shared topic tokens. A same-lens hit on a whole-file anchor alone still counts, ranked below a
 * symbol-anchor hit. Each hit states its overlap. The agent judges whether a hit is the same work;
 * nothing is merged here.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row}
 */
export function similar(db, fp) {
  const self = /** @type {Row | undefined} */ (db.prepare('SELECT fp, lens, topic, anchors_json, title, status FROM proposals WHERE fp = ?').get(fp));
  if (!self) throw new DowserError(`proposal ${fp} does not exist`, 2, { error: 'not-found', fp });
  const anchors = new Set(/** @type {string[]} */ (parsed(self, 'anchors_json')));
  const tokens = new Set(topicTokens(String(self.topic)).filter((t) => !GENERIC_TOKENS.has(t)));
  // a pair a person judged different work (distinct-from, S2) is never offered as near again
  const distinct = new Set(/** @type {Row[]} */ (db.prepare("SELECT from_fp, to_fp FROM edges WHERE kind = 'distinct-from' AND (from_fp = ? OR to_fp = ?)").all(fp, fp))
    .map((e) => (e.from_fp === fp ? String(e.to_fp) : String(e.from_fp))));
  /** @type {Row[]} */
  const hits = [];
  for (const r of /** @type {Row[]} */ (db.prepare(
    "SELECT fp, lens, title, topic, anchors_json, status, reason, merged_into, decided_by, decided_at FROM proposals WHERE fp <> ? AND status <> 'dropped' ORDER BY updated_at DESC, fp",
  ).all(fp))) {
    if (distinct.has(String(r.fp))) continue;
    const cross = r.lens !== self.lens;
    const theirAnchors = /** @type {string[]} */ (parsed(r, 'anchors_json'));
    const sharedAnchors = theirAnchors.filter((a) => anchors.has(a));
    const sharedTokens = topicTokens(String(r.topic)).filter((t) => tokens.has(t));
    if (cross ? !sharedAnchors.some(isSymbolAnchor) : sharedAnchors.length < 1 && sharedTokens.length < 2) continue;
    hits.push(/** @type {Row} */ (clean({
      fp: r.fp, lens: cross ? r.lens : undefined, cross_lens: cross ? true : undefined,
      title: r.title, topic: r.topic, anchors: theirAnchors, status: r.status, reason: r.reason,
      merged_into: r.merged_into, decided_by: r.decided_by, decided_at: r.decided_at,
      overlap: clean({ anchors: sharedAnchors.length ? sharedAnchors : undefined, topic_tokens: sharedTokens.length ? sharedTokens : undefined }),
    })));
  }
  hits.sort((a, b) => score(b) - score(a));
  return { fp, lens: self.lens, title: self.title, topic: self.topic, similar: hits };
}

/** GENERIC_TOKENS lives in predict.mjs (propose's rule hold uses it too); re-exported here. */
export { GENERIC_TOKENS } from './predict.mjs';
/** @param {string} a a normalized anchor */
const isSymbolAnchor = (a) => a.includes('#');

/**
 * Same-lens hits first; inside each, a symbol anchor weighs more than a whole-file anchor, which weighs more than
 * wording. @param {Row} h
 */
const score = (h) => {
  const a = /** @type {string[]} */ (h.overlap.anchors ?? []);
  const sym = a.filter(isSymbolAnchor).length;
  return (h.cross_lens ? 0 : 1000) + sym * 10 + (a.length - sym) * 3 + (h.overlap.topic_tokens?.length ?? 0);
};

// ------------------------------------------------------------------------------------------- show / list

/**
 * Ask-why: the card, every evidence row (oldest first) and every transition (in order). Reads the store only;
 * never rescans.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row}
 */
export function show(db, fp) {
  const card = getProposal(db, fp);
  if (!card) throw new DowserError(`proposal ${fp} does not exist`, 2, { error: 'not-found', fp });
  delete card.evidence;
  const evidence = evidenceOf(db, fp).map(({ id: _id, fp: _fp, key: _key, ...rest }) => rest);
  // a delegate's verdict (`delegate:<name>`, pulled from Jira) is marked, so no reader takes it for a person's
  const transitions = transitionsOf(db, fp).map(({ id: _id, fp: _fp, evidence_seq: _seq, ...rest }) => (
    String(rest.by ?? '').startsWith(`${DELEGATE_KIND}:`) ? { ...rest, delegate: true } : rest));
  const outcomes = outcomesOf(db, fp);
  const links = linksOf(db, fp);
  // the card's done checks (lib/checks.mjs) and, for a pushed card, the commit at which they all read green
  const checks = assertedChecks(db, fp);
  const expired = claimExpiredOf(db, fp);
  return /** @type {Row} */ (clean({ fp, external_ref: card.external_ref, external_url: card.external_url, issue_ref: card.issue_ref, issue_url: card.issue_url, card, evidence, transitions, outcomes: outcomes.length ? outcomes : undefined, links: links.length ? links : undefined,
    checks: checks.length ? checks : undefined, claim_expired: expired }));
}

/**
 * Compact rows `{fp, lens, status, title, decided_at?}`, most recently updated first, filtered by lens, status
 * and a case-insensitive title substring.
 * @param {Db} db
 * @param {{lens?: string, status?: string, title?: string}} [o]
 * @returns {Row}
 */
export function list(db, { lens, status, title } = {}) {
  if (lens !== undefined && !isOneOf(LENSES, lens)) throw new DowserError(`--lens must be one of ${LENSES.join('|')}`, 2);
  if (status !== undefined && !isOneOf(STATUSES, status)) throw new DowserError(`--status must be one of ${STATUSES.join('|')}`, 2);
  /** @type {string[]} */
  const where = [];
  /** @type {string[]} */
  const args = [];
  if (lens !== undefined) { where.push('lens = ?'); args.push(lens); }
  if (status !== undefined) { where.push('status = ?'); args.push(status); }
  if (title !== undefined) { where.push("instr(lower(title), lower(?)) > 0"); args.push(title); }
  const rows = /** @type {Row[]} */ (db.prepare(
    `SELECT fp, lens, status, title, decided_at FROM proposals ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, fp`,
  ).all(...args)).map((r) => /** @type {Row} */ (clean(r)));
  return { proposals: rows };
}

// ------------------------------------------------------------------------------------------- rules

/**
 * A rule id, deterministic per cluster key (kind, lens, reason, token): the same cluster can never be inserted
 * twice, whatever became of the first offer. An exclude keeps the pre-v11 key (lens, reason, token), so a store's
 * existing offers keep their ids.
 * @param {string} lens @param {string} reason @param {string} token @param {typeof RULE_KINDS[number]} [kind]
 */
export const ruleId = (lens, reason, token, kind = 'exclude') =>
  `rule-${createHash('sha256').update(kind === 'exclude' ? `${lens}|${reason}|${token}` : `${kind}|${lens}|${reason}|${token}`).digest('hex').slice(0, 12)}`;

/**
 * The rule as JSON (cluster parsed, absent keys omitted).
 * @param {Row} r
 * @returns {Row}
 */
function ruleOut(r) {
  const { cluster_json, match_json, ...rest } = r;
  return /** @type {Row} */ (clean({ ...rest, cluster: cluster_json ? JSON.parse(cluster_json) : undefined, match: match_json ? JSON.parse(match_json) : undefined }));
}

/** Overrules (distinct cards a person kept although the rule held them) that list an accepted rule for retirement. */
export const RETIRE_OVERRULES = 2;

/**
 * The accepted rules people keep overruling: at least RETIRE_OVERRULES distinct cards kept over the rule's hold.
 * Listed only; a person retires a rule (`retireRule`), Dowser never does. `[{id, lens, kind, text, overrules, fps}]`.
 * @param {Db} db
 * @returns {Row[]}
 */
export function retireCandidates(db) {
  return /** @type {Row[]} */ (db.prepare(
    `SELECT r.id, r.lens, r.kind, r.text, COUNT(DISTINCT e.fp) AS n, json_group_array(DISTINCT e.fp) AS fps FROM rules r
     JOIN rule_events e ON e.rule_id = r.id AND e.kind = 'overrule' WHERE r.state = 'accepted'
     GROUP BY r.id HAVING COUNT(DISTINCT e.fp) >= ? ORDER BY r.decided_at, r.id`,
  ).all(RETIRE_OVERRULES)).map((r) => ({ id: String(r.id), lens: String(r.lens), kind: String(r.kind), text: String(r.text), overrules: Number(r.n),
    fps: /** @type {string[]} */ (JSON.parse(String(r.fps))).sort() }));
}

/**
 * Retires an accepted rule: a compare-and-set accepted -> retired, by a human only (an agent or the store never
 * retires a team's rule), with one append-only `retired` rule_events row. A retired rule holds nothing and leaves
 * `context`.
 * @param {Db} db
 * @param {string} id
 * @param {{by: string, note?: string}} o
 * @returns {Row}
 */
export function retireRule(db, id, { by, note }) {
  if (!by || !DECIDER_RE.test(by)) throw new DowserError(`--by names the decider as <kind>:<name> (got ${JSON.stringify(by)})`, 2);
  if (!by.startsWith('human:')) throw new DowserError(`a rule is retired by a human (--by human:<name>), got ${by}`, 2, { error: 'refused', id, by });
  return tx(db, () => {
    const cur = /** @type {Row | undefined} */ (db.prepare('SELECT state FROM rules WHERE id = ?').get(id));
    if (!cur) throw new DowserError(`rule ${id} does not exist`, 2, { error: 'refused', id, current: 'not-found', to: 'retired' });
    const row = /** @type {Row | undefined} */ (db.prepare("UPDATE rules SET state = 'retired' WHERE id = ? AND state = 'accepted' RETURNING *").get(id));
    if (!row) throw new DowserError(`rule ${id} is ${cur.state}, not accepted`, 2, { error: 'refused', id, current: cur.state, to: 'retired' });
    db.prepare("INSERT OR IGNORE INTO rule_events (rule_id, kind, fp, by, at, note) VALUES (?, 'retired', '', ?, ?, ?)").run(id, by, now(), sql(note?.trim() || undefined));
    return ruleOut(row);
  });
}

/**
 * The items whose LATEST decision (a move to accepted, rejected, snoozed or merged, by anyone: local moves, Forge
 * verdicts and a delegate's alike) is `to`, with that decision's reason, day and the card's topic tokens (generic
 * words left out). An item rejected, resurfaced and then accepted stands for the accept only.
 * @param {Db} db
 * @param {'rejected' | 'snoozed' | 'accepted'} to
 * @returns {{fp: string, lens: string, title: string, reason?: string, day: string, until?: string, tokens: string[]}[]}
 */
function latestDecided(db, to) {
  return /** @type {Row[]} */ (db.prepare(
    `SELECT p.fp, p.lens, p.topic, p.title, p.status, p.snooze_until, t.reason, t.at FROM transitions t JOIN proposals p ON p.fp = t.fp
     WHERE t.to_status = ?
       AND NOT EXISTS (SELECT 1 FROM transitions t2 WHERE t2.fp = t.fp AND t2.id > t.id
         AND t2.to_status IN ('accepted', 'rejected', 'snoozed', 'merged'))
     ORDER BY p.fp, t.id`,
  ).all(to)).map((r) => /** @type {any} */ (clean({
    fp: String(r.fp), lens: String(r.lens), title: String(r.title), reason: r.reason ?? undefined, day: String(r.at).slice(0, 10),
    until: r.status === 'snoozed' && r.snooze_until ? String(r.snooze_until) : undefined,
    tokens: topicTokens(String(r.topic)).filter((t) => !GENERIC_TOKENS.has(t)),
  })));
}

/**
 * Clusters items by (lens, key, token) and folds the clusters of one (lens, key) that cover the very same items
 * into one group, named by its longest token (`tokens[0]`; the rest ride along). `min` is the size a cluster needs.
 * @template {{fp: string, lens: string, tokens: string[]}} T
 * @param {T[]} items
 * @param {(it: T) => string} keyOf
 * @param {(key: string) => number} min
 * @returns {{lens: string, key: string, tokens: string[], items: T[]}[]}
 */
function groupsOf(items, keyOf, min) {
  /** @type {Map<string, {lens: string, key: string, token: string, items: Map<string, T>}>} */
  const clusters = new Map();
  for (const it of items) {
    for (const token of it.tokens) {
      const k = `${it.lens}|${keyOf(it)}|${token}`;
      let c = clusters.get(k);
      if (!c) clusters.set(k, (c = { lens: it.lens, key: keyOf(it), token, items: new Map() }));
      c.items.set(it.fp, it);
    }
  }
  /** @type {Map<string, {lens: string, key: string, tokens: string[], items: T[]}>} */
  const groups = new Map();
  for (const c of clusters.values()) {
    if (c.items.size < min(c.key)) continue;
    const fps = [...c.items.keys()].sort();
    const k = `${c.lens}|${c.key}|${fps.join(',')}`;
    const g = groups.get(k);
    if (g) g.tokens.push(c.token); else groups.set(k, { lens: c.lens, key: c.key, tokens: [c.token], items: fps.map((fp) => /** @type {T} */ (c.items.get(fp))) });
  }
  return [...groups.values()].map((g) => ({ ...g, tokens: g.tokens.sort((a, b) => b.length - a.length || a.localeCompare(b)) }))
    // biggest first, so a single item a bigger group of the same (lens, key) already covers adds no offer of its own
    .sort((a, b) => b.items.length - a.items.length || `${a.lens}|${a.key}|${a.tokens[0]}`.localeCompare(`${b.lens}|${b.key}|${b.tokens[0]}`));
}

/** Confirmed re-wordings a shadow rule needs, with no call against it, before it is offered (L1). */
export const SHADOW_SUPPORT = 2;
/** A shadow rule's id: deterministic per seed (the rejected or snoozed card the re-wordings confirm). @param {string} seed */
export const shadowId = (seed) => `shadow-${createHash('sha256').update(`shadow|${seed}`).digest('hex').slice(0, 12)}`;

/**
 * Replays the person's same/distinct calls into the shadow ledger (L1: pending beliefs live apart). Each human
 * `duplicate-of` edge from a card to a seed (a rejected or snoozed card) is a confirmed re-wording: one `support`
 * row for the seed's shadow rule, which is formed (state `shadow`: never shown, never binding) with a predicate that
 * narrows to what the seed and its re-wordings share (topic tokens and anchors). A `distinct-from` edge to the seed,
 * or an accept of a card propose named as re-wording it (`near_held`), is a `counter` row. Rows are unique per
 * (rule, card, kind), and sync_state `rules_through` is the last edge replayed: replaying twice adds nothing. A
 * delegate's verdicts make no edges, so they never move the ledger here. Returns the rules touched.
 * @param {Db} db
 * @returns {string[]}
 */
export function replayShadow(db) {
  return tx(db, () => {
    const through = Number(/** @type {Row | undefined} */ (db.prepare("SELECT value FROM sync_state WHERE key = 'rules_through'").get())?.value ?? 0);
    const edges = /** @type {Row[]} */ (db.prepare(
      `SELECT e.id, e.from_fp, e.to_fp, e.kind, e.by, e.at FROM edges e JOIN proposals s ON s.fp = e.to_fp
       WHERE e.id > ? AND e.kind IN ('duplicate-of', 'distinct-from') AND e.by LIKE 'human:%' AND s.status IN ('rejected', 'snoozed') ORDER BY e.id`,
    ).all(through));
    const ins = db.prepare('INSERT OR IGNORE INTO rule_events (rule_id, kind, fp, by, at, note) VALUES (?, ?, ?, ?, ?, ?)');
    /** @type {Set<string>} */
    const touched = new Set();
    let last = through;
    // a re-wording of a re-wording confirms the same work: support goes to the root seed, found by following the
    // person's duplicate-of edges from the target (cycle-safe)
    const up = db.prepare("SELECT to_fp FROM edges WHERE from_fp = ? AND kind = 'duplicate-of' AND by LIKE 'human:%' ORDER BY id LIMIT 1");
    const rootOf = (/** @type {string} */ fp) => {
      const seen = new Set([fp]);
      let cur = fp;
      for (;;) {
        const next = /** @type {Row | undefined} */ (up.get(cur))?.to_fp;
        if (!next || seen.has(String(next))) return cur;
        seen.add(String(next));
        cur = String(next);
      }
    };
    for (const e of edges) {
      last = Number(e.id);
      const seed = rootOf(String(e.to_fp));
      const id = shadowId(seed);
      ins.run(id, e.kind === 'duplicate-of' ? 'support' : 'counter', String(e.from_fp), String(e.by), String(e.at), `edge ${e.kind} ${e.from_fp} -> ${seed}`);
      touched.add(seed);
    }
    // an accept of a card propose named as a re-wording of the seed counts against the seed's rule
    for (const r of /** @type {Row[]} */ (db.prepare("SELECT key, value FROM sync_state WHERE key LIKE 'known_work:%'").all())) {
      for (const l of Object.values(/** @type {Record<string, {near: Record<string, string[]>}>} */ (JSON.parse(String(r.value))))) {
        for (const [fp, held] of Object.entries(l.near ?? {})) {
          const p = /** @type {Row | undefined} */ (db.prepare("SELECT decided_by, decided_at FROM proposals WHERE fp = ? AND status = 'accepted'").get(fp));
          if (!p) continue;
          for (const near of held) {
            const seed = rootOf(near);
            if (Number(ins.run(shadowId(seed), 'counter', fp, String(p.decided_by), String(p.decided_at), `accepted re-wording ${fp} of ${seed}`).changes)) touched.add(seed);
          }
        }
      }
    }
    for (const seed of touched) formShadow(db, seed);
    if (last !== through) db.prepare("INSERT INTO sync_state (key, value) VALUES ('rules_through', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(String(last));
    return [...touched].map(shadowId);
  });
}

/**
 * Forms or narrows the shadow rule of one seed from its ledger: the predicate is what the seed and every supporting
 * re-wording share (topic tokens without generic words, and anchors). A rule that left `shadow` (offered or decided) is
 * not touched; with no support yet there is no rule row (the ledger rows wait).
 * @param {Db} db
 * @param {string} seed
 */
function formShadow(db, seed) {
  const id = shadowId(seed);
  const support = /** @type {Row[]} */ (db.prepare("SELECT fp FROM rule_events WHERE rule_id = ? AND kind = 'support' ORDER BY id").all(id)).map((r) => String(r.fp));
  if (!support.length) return;
  const cards = /** @type {Row[]} */ (db.prepare('SELECT fp, lens, topic, anchors_json FROM proposals WHERE fp IN (SELECT value FROM json_each(?))').all(JSON.stringify([seed, ...support])));
  const s = cards.find((c) => c.fp === seed);
  if (!s) return;
  let tokens = ruleTokensOf(String(s.topic));
  let anchors = /** @type {string[]} */ (JSON.parse(String(s.anchors_json)));
  for (const c of cards) {
    if (c.fp === seed) continue;
    const t = new Set(ruleTokensOf(String(c.topic)));
    const a = new Set(/** @type {string[]} */ (JSON.parse(String(c.anchors_json))));
    tokens = tokens.filter((x) => t.has(x));
    anchors = anchors.filter((x) => a.has(x));
  }
  const match = clean({ lens: String(s.lens), tokens, anchors: anchors.length ? anchors : undefined });
  const about = [...tokens, ...(anchors.length ? [`at ${anchors.join(', ')}`] : [])].join(' ');
  const text = `Do not propose ${s.lens} items about ${about} (re-worded known work)`;
  const cluster = { kind: 'shadow', seed, fps: [seed, ...support] };
  const have = /** @type {Row | undefined} */ (db.prepare('SELECT state FROM rules WHERE id = ?').get(id));
  if (!have) {
    db.prepare("INSERT INTO rules (id, lens, text, cluster_json, state, offered_at, kind, match_json) VALUES (?, ?, ?, ?, 'shadow', ?, 'exclude', ?)")
      .run(id, String(s.lens), text, JSON.stringify(cluster), now(), JSON.stringify(match));
  } else if (have.state === 'shadow') {
    db.prepare("UPDATE rules SET text = ?, cluster_json = ?, match_json = ? WHERE id = ? AND state = 'shadow'").run(text, JSON.stringify(cluster), JSON.stringify(match), id);
  }
}

/** @param {string} topic */
const ruleTokensOf = (topic) => topicTokens(topic).filter((t) => !GENERIC_TOKENS.has(t));

/**
 * A shadow rule's record, replayed over the stored cards: `support` (confirmed re-wordings), `counter` (calls against
 * it), `runs` (distinct runs its seed and supports came from), `would_hold` (stored cards of its lens, not dropped, its
 * predicate holds) and `spares` (accepted cards among those: work a person wanted that it would have held).
 * @param {Db} db
 * @param {Row} r  a rules row
 */
export function shadowRecord(db, r) {
  const count = (/** @type {string} */ kind) => Number(/** @type {Row} */ (db.prepare('SELECT COUNT(DISTINCT fp) AS n FROM rule_events WHERE rule_id = ? AND kind = ?').get(r.id, kind)).n);
  const pred = { id: String(r.id), lens: String(r.lens), tokens: ruleMatch(r), anchors: matchAnchors(r) };
  let hold = 0;
  let spares = 0;
  for (const c of /** @type {Row[]} */ (db.prepare("SELECT fp, topic, anchors_json, status FROM proposals WHERE lens = ? AND status <> 'dropped'").all(r.lens))) {
    if (!heldBy({ lens: String(r.lens), tokens: ruleTokensOf(String(c.topic)), anchors: JSON.parse(String(c.anchors_json)) }, [pred])) continue;
    hold++;
    if (c.status === 'accepted') spares++;
  }
  const fps = r.cluster_json ? /** @type {string[]} */ (JSON.parse(String(r.cluster_json)).fps ?? []) : [];
  const runs = Number(/** @type {Row} */ (db.prepare('SELECT COUNT(DISTINCT first_run_id) AS n FROM proposals WHERE fp IN (SELECT value FROM json_each(?))').get(JSON.stringify(fps))).n);
  return { support: count('support'), counter: count('counter'), runs, would_hold: hold, spares };
}

/**
 * Steering offers from every verdict kind (tiger triage-memory C4; D5 for the first). Over the decision history
 * (local moves, Forge verdicts and a delegate's alike), each item counted by its LATEST decision only:
 *  - exclude: a (lens, reason, topic token) shared by RULE_THRESHOLD rejected items, or by ONE item rejected as
 *    DIRECTION_REASON (`not-our-direction`): "Do not propose <lens> items about <token>";
 *  - later: a (lens, token) shared by LATER_THRESHOLD items still snoozed; `until` is the latest of their dates,
 *    where an undated snooze counts as UNDATED_SNOOZE_DAYS after the day it was made, and the rule stops holding on
 *    it (it expires on its own). A cluster whose date has passed makes no offer;
 *  - focus: a (lens, token) shared by FOCUS_THRESHOLD accepted items decided on at least FOCUS_DAYS distinct days.
 * Generic tokens (GENERIC_TOKENS) never make a cluster. Clusters of one (lens, key) covering the same items are one
 * offer, named by its longest token; an item already covered by a bigger group of the same (lens, key), or by an
 * existing rule's cluster, adds no offer of its own. The id is deterministic per (kind, lens, reason, token)
 * (`ruleId`): a cluster whose id exists (offered, accepted or declined) is never offered again. At most
 * OFFERS_PER_RUN new offers per call, excludes first, then later, then focus; the rest come on the next run.
 * Returns the offers inserted now, the earlier ones still unanswered under `earlier`, and under `retire` the
 * accepted rules people keep overruling (retireCandidates: a person decides, `rules retire`).
 * @param {Db} db
 * @param {{today?: string}} [o]  today `YYYY-MM-DD` (default: the local date)
 * @returns {{offers: Row[], earlier?: Row[], retire?: Row[]}}
 */
export function offerRules(db, { today = localDate() } = {}) {
  replayShadow(db);
  return tx(db, () => {
    const exists = db.prepare('SELECT 1 FROM rules WHERE id = ?');
    // L1: a shadow rule whose record earned it (SHADOW_SUPPORT confirmed re-wordings, no call against it, a predicate
    // that holds something) becomes one offer with its record; it counts toward OFFERS_PER_RUN, ahead of new drafts
    /** @type {Row[]} */
    const promoted = [];
    for (const r of /** @type {Row[]} */ (db.prepare("SELECT * FROM rules WHERE state = 'shadow' ORDER BY offered_at, id").all())) {
      if (promoted.length >= OFFERS_PER_RUN) break;
      const rec = shadowRecord(db, r);
      if (rec.support < SHADOW_SUPPORT || rec.counter > 0 || !ruleMatch(r).length) continue;
      const seed = /** @type {Row | undefined} */ (db.prepare('SELECT status FROM proposals WHERE fp = ?').get(JSON.parse(String(r.cluster_json)).seed));
      const verb = seed?.status === 'snoozed' ? 'snoozed' : 'rejected';
      const why = `re-proposed what you ${verb} ${rec.support}x in ${rec.runs} runs; would hold ${rec.would_hold}; ${rec.spares ? `would also hold ${rec.spares} you accepted` : 'spares nothing you accepted'}`;
      const at = now();
      const row = /** @type {Row | undefined} */ (db.prepare("UPDATE rules SET state = 'offered', offered_at = ? WHERE id = ? AND state = 'shadow' RETURNING *").get(at, r.id));
      if (!row) continue;
      const out = ruleOut(row);
      promoted.push(/** @type {Row} */ (clean({ ...out, record: { ...rec, why } })));
    }
    // every fp an existing rule (any state, any kind) already stands on, per (kind, lens)
    /** @type {Set<string>} */
    const covered = new Set();
    for (const r of /** @type {Row[]} */ (db.prepare('SELECT lens, kind, cluster_json FROM rules').all())) {
      const fps = r.cluster_json ? /** @type {string[]} */ (JSON.parse(String(r.cluster_json)).fps ?? []) : [];
      for (const fp of fps) covered.add(`${r.kind}|${r.lens}|${fp}`);
    }
    /** @typedef {{kind: typeof RULE_KINDS[number], lens: string, reason: string, tokens: string[], fps: string[], titles: string[], until?: string, days?: number}} Draft */
    /** @type {Draft[]} */
    const drafts = [];
    /** @param {Draft} d */
    const consider = (d) => {
      if (d.fps.every((fp) => covered.has(`${d.kind}|${d.lens}|${fp}`))) return;
      if (d.tokens.some((t) => exists.get(ruleId(d.lens, d.reason, t, d.kind)))) return;
      for (const fp of d.fps) covered.add(`${d.kind}|${d.lens}|${fp}`);
      drafts.push(d);
    };

    const rejected = latestDecided(db, 'rejected').filter((r) => r.reason !== undefined);
    for (const g of groupsOf(rejected, (r) => String(r.reason), (reason) => (reason === DIRECTION_REASON ? 1 : RULE_THRESHOLD))) {
      consider({ kind: 'exclude', lens: g.lens, reason: g.key, tokens: g.tokens, fps: g.items.map((i) => i.fp), titles: g.items.map((i) => i.title) });
    }
    for (const g of groupsOf(latestDecided(db, 'snoozed'), () => 'snoozed', () => LATER_THRESHOLD)) {
      const until = g.items.map((i) => i.until ?? addDays(i.day, UNDATED_SNOOZE_DAYS)).sort().pop();
      if (until === undefined || until <= today) continue;
      consider({ kind: 'later', lens: g.lens, reason: 'snoozed', tokens: g.tokens, fps: g.items.map((i) => i.fp), titles: g.items.map((i) => i.title), until });
    }
    for (const g of groupsOf(latestDecided(db, 'accepted'), () => 'accepted', () => FOCUS_THRESHOLD)) {
      const days = new Set(g.items.map((i) => i.day)).size;
      if (days < FOCUS_DAYS) continue;
      consider({ kind: 'focus', lens: g.lens, reason: 'accepted', tokens: g.tokens, fps: g.items.map((i) => i.fp), titles: g.items.map((i) => i.title), days });
    }

    const ins = db.prepare("INSERT INTO rules (id, lens, text, cluster_json, state, offered_at, kind, until, match_json) VALUES (?, ?, ?, ?, 'offered', ?, ?, ?, ?)");
    const at = now();
    const rank = (/** @type {Draft} */ d) => RULE_KINDS.indexOf(d.kind);
    const offers = [...promoted];
    for (const d of drafts.sort((a, b) => rank(a) - rank(b) || `${a.lens}|${a.reason}`.localeCompare(`${b.lens}|${b.reason}`)).slice(0, OFFERS_PER_RUN - promoted.length)) {
      const [token, ...also] = d.tokens;
      const id = ruleId(d.lens, d.reason, token, d.kind);
      const n = d.fps.length;
      const text = d.kind === 'exclude' ? `Do not propose ${d.lens} items about ${[token, ...also].join(' ')} (rejected ${n}x as ${d.reason})`
        : d.kind === 'later' ? `Hold ${d.lens} items about ${[token, ...also].join(' ')} until ${d.until} (snoozed ${n}x)`
          : `Look for more ${d.lens} work like ${[token, ...also].join(' ')} (accepted ${n}x over ${d.days} days)`;
      const cluster = clean({ kind: d.kind === 'exclude' ? undefined : d.kind, reason: d.reason, token, also_tokens: also.length ? also : undefined, fps: d.fps,
        until: d.until, days: d.days });
      // the predicate an accepted exclude or later rule holds cards with (rulebook.mjs, model.mjs heldBy): what the cluster shares
      const match = { lens: d.lens, tokens: [token, ...also] };
      ins.run(id, d.lens, text, JSON.stringify(cluster), at, d.kind, sql(d.until), JSON.stringify(match));
      // today's clusters feed the same ledger (L1): each item behind the offer is one support row
      const sup = db.prepare("INSERT OR IGNORE INTO rule_events (rule_id, kind, fp, by, at, note) VALUES (?, 'support', ?, 'skill:dowser', ?, ?)");
      for (const fp of d.fps) sup.run(id, fp, at, `${d.kind} cluster (${d.reason})`);
      offers.push(/** @type {Row} */ (clean({ id, lens: d.lens, kind: d.kind, state: 'offered', text, cluster, match, until: d.until, titles: d.titles, offered_at: at })));
    }
    // Offers a runner left unanswered on an earlier run are still `offered`: they come back, marked `earlier`,
    // after the new ones (the campaign's offers were shown once and then never again). Declined and accepted
    // rules never come back. The key is omitted when there are none.
    const fresh = new Set(offers.map((o) => o.id));
    const pending = /** @type {Row[]} */ (db.prepare("SELECT * FROM rules WHERE state = 'offered' ORDER BY offered_at, id").all())
      .filter((r) => !fresh.has(String(r.id)))
      .map((r) => ({ r, cluster: r.cluster_json ? JSON.parse(String(r.cluster_json)) : undefined }));
    // every earlier offer's card titles in one query, not one per card
    const allFps = [...new Set(pending.flatMap(({ cluster }) => /** @type {string[]} */ (cluster?.fps ?? [])))];
    const titleOf = new Map(/** @type {Row[]} */ (allFps.length ? db.prepare(
      'SELECT fp, title FROM proposals WHERE fp IN (SELECT value FROM json_each(?))',
    ).all(JSON.stringify(allFps)) : []).map((p) => [String(p.fp), p.title]));
    const earlier = pending
      .map(({ r, cluster }) => {
        const fps = /** @type {string[]} */ (cluster?.fps ?? []);
        const t = fps.map((fp) => titleOf.get(fp)).filter(Boolean);
        return /** @type {Row} */ (clean({ id: r.id, lens: r.lens, kind: r.kind, state: 'offered', earlier: true, text: r.text, cluster, until: r.until,
          titles: t.length ? t : undefined, offered_at: r.offered_at }));
      });
    const retire = retireCandidates(db);
    return /** @type {{offers: Row[], earlier?: Row[], retire?: Row[]}} */ (clean({ offers, earlier: earlier.length ? earlier : undefined, retire: retire.length ? retire : undefined }));
  });
}

/**
 * Accepts or declines an offered rule: a compare-and-set offered -> accepted|declined, by a human. `text`
 * (accept only) replaces the draft wording. The decider is recorded in the cluster record.
 * @param {Db} db
 * @param {string} id
 * @param {'accepted' | 'declined'} to
 * @param {{by: string, text?: string}} o
 * @returns {Row}
 */
export function decideRule(db, id, to, { by, text }) {
  if (!by || !DECIDER_RE.test(by)) throw new DowserError(`--by names the decider as <kind>:<name> (got ${JSON.stringify(by)})`, 2);
  if (!by.startsWith('human:')) throw new DowserError(`a rule is accepted or declined by a human (--by human:<name>), got ${by}`, 2);
  if (text !== undefined && to !== 'accepted') throw new DowserError('--text goes only with rules accept', 2);
  if (text !== undefined && !text.trim()) throw new DowserError('--text is empty', 2);
  return tx(db, () => {
    const cur = /** @type {Row | undefined} */ (db.prepare('SELECT * FROM rules WHERE id = ?').get(id));
    if (!cur) throw new DowserError(`rule ${id} does not exist`, 2, { error: 'refused', id, current: 'not-found', to });
    if (cur.state !== 'offered') throw new DowserError(`rule ${id} is ${cur.state}, not offered`, 2, { error: 'refused', id, current: cur.state, to });
    const cluster = cur.cluster_json ? JSON.parse(cur.cluster_json) : {};
    cluster.decided_by = by;
    if (text !== undefined) cluster.draft_text = cur.text;
    const row = /** @type {Row | undefined} */ (db.prepare("UPDATE rules SET state = ?, text = ?, cluster_json = ?, decided_at = ? WHERE id = ? AND state = 'offered' RETURNING *")
      .get(to, text !== undefined ? text.trim() : cur.text, JSON.stringify(cluster), now(), id));
    if (!row) throw new DowserError(`rule ${id} changed under us`, 2, { error: 'refused', id, to });
    return ruleOut(row);
  });
}

/**
 * Every rule, optionally of one lens, oldest offer first.
 * @param {Db} db
 * @param {{lens?: string}} [o]
 * @returns {{rules: Row[]}}
 */
export function listRules(db, { lens } = {}) {
  if (lens !== undefined && !isOneOf(LENSES, lens)) throw new DowserError(`--lens must be one of ${LENSES.join('|')}`, 2);
  const rows = /** @type {Row[]} */ (lens === undefined
    ? db.prepare('SELECT * FROM rules ORDER BY offered_at, id').all()
    : db.prepare('SELECT * FROM rules WHERE lens = ? ORDER BY offered_at, id').all(lens));
  return { rules: rows.map(ruleOut) };
}

// ------------------------------------------------------------------------------------------- prefs

/**
 * The preferences Dowser knows, with their allowed values. `quotes=omit` keeps quoted source lines on the
 * machine: `outbox` sends each code/doc quote as its `quote_sha` instead (forge-mcp-2); the store keeps the quote.
 * `refuter=shadow` runs the fresh-context refuter on each ranked card after verify (SKILL.md, references/refuter.md);
 * its verdicts are recorded and reported by `quality`, and move no band. Off by default.
 * `share_decisions=on` lets `reflect export` file the runner's local rejects, snoozes and merges of cards never
 * pushed in the team inbox as decided items (C2); absent means off (operator decision: opt-in).
 */
export const PREFS = Object.freeze({ mode: ['dev', 'guided'], verbosity: ['short', 'full'], quotes: ['send', 'omit'], refuter: ['off', 'shadow'], share_decisions: ['on', 'off'] });

/** `~/.dowser/user.json` (`DOWSER_HOME` overrides the home). */
export const prefsPath = () => join(dowserHome(), 'user.json');

/**
 * The runner's preferences; `{}` when none were stored. Refuses (exit 3) a prefs file inside `repoRoot`.
 * @param {string} [repoRoot]
 * @returns {Record<string, unknown>}
 */
export function readPrefs(repoRoot) {
  const file = prefsPath();
  if (repoRoot !== undefined && isInside(repoRoot, file)) {
    throw new DowserError(`the prefs file ${file} lies inside the scanned repo ${repoRoot}; set DOWSER_HOME outside it`, 3);
  }
  /** @type {string} */
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return {};
    throw new DowserError(`prefs unavailable: ${/** @type {Error} */ (e).message}`, 3);
  }
  try {
    const v = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* fall through */ }
  throw new DowserError(`${file} is not a JSON object`, 3);
}

/**
 * Sets preferences from `key=value` pairs (only known keys and values) and writes them atomically
 * (tmp file + rename) under the Dowser home. Returns the full preferences.
 * @param {string[]} pairs
 * @param {string} [repoRoot]
 * @returns {Record<string, unknown>}
 */
export function setPrefs(pairs, repoRoot) {
  if (pairs.length === 0) throw new DowserError('prefs set key=value [key=value ...]', 2);
  const prefs = readPrefs(repoRoot);
  for (const p of pairs) {
    const m = p.match(/^([a-z_]+)=(.+)$/);
    if (!m) throw new DowserError(`${JSON.stringify(p)} is not key=value`, 2);
    const allowed = /** @type {Record<string, readonly string[]>} */ (PREFS)[m[1]];
    if (!allowed) throw new DowserError(`unknown preference ${m[1]} (one of ${Object.keys(PREFS).join(', ')})`, 2);
    if (!allowed.includes(m[2])) throw new DowserError(`${m[1]} must be one of ${allowed.join('|')}`, 2);
    prefs[m[1]] = m[2];
  }
  const file = prefsPath();
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    mkdirSync(dowserHome(), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(prefs, null, 2)}\n`);
    renameSync(tmp, file);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    throw new DowserError(`prefs unavailable: ${/** @type {Error} */ (e).message}`, 3);
  }
  return prefs;
}

/**
 * `prefs get [key ...]`: the named preferences (absent ones omitted), or all of them.
 * @param {string[]} keys
 * @param {string} [repoRoot]
 * @returns {Record<string, unknown>}
 */
export function getPrefs(keys, repoRoot) {
  const prefs = readPrefs(repoRoot);
  if (keys.length === 0) return prefs;
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const k of keys) {
    if (!Object.hasOwn(PREFS, k)) throw new DowserError(`unknown preference ${k} (one of ${Object.keys(PREFS).join(', ')})`, 2);
    if (prefs[k] !== undefined) out[k] = prefs[k];
  }
  return out;
}
