// @ts-check
// The rulebook propose checks a new card against (tiger triage-memory C3): the predicates of the accepted rules that
// hold today, and the team's direction `exclude` lines compiled to the same predicate. model.mjs heldBy applies them.
// Reads the store only; imports store-core.mjs and predict.mjs, never proposals.mjs or memory.mjs.
import { normalizeTopic } from './fingerprint.mjs';
import { ruleTokens } from './predict.mjs';

/** @import { Db, Row } from './store-core.mjs' */

/** The sources_cache type direction rows use (direction.mjs DIRECTION_TYPE). */
const DIRECTION_TYPE = 'direction';
/** The id prefix a direction exclude holds under: `exclude:<the line as the team wrote it>`. */
export const EXCLUDE_PREFIX = 'exclude:';

/**
 * A rule's predicate tokens: its `match_json` when it has one, else its cluster's token and also_tokens (a rule
 * offered before v12), else none (a rule hydrated without a predicate binds through the prompt only).
 * @param {Row} r
 * @returns {string[]}
 */
export function ruleMatch(r) {
  try {
    if (typeof r.match_json === 'string') {
      const m = JSON.parse(r.match_json);
      if (Array.isArray(m?.tokens)) return m.tokens.map(String);
    }
    if (typeof r.cluster_json === 'string') {
      const c = JSON.parse(r.cluster_json);
      if (typeof c?.token === 'string') return [c.token, ...(Array.isArray(c.also_tokens) ? c.also_tokens.map(String) : [])];
    }
  } catch { /* an unreadable predicate holds nothing */ }
  return [];
}

/**
 * A rule's predicate anchors (a rule formed from confirmed re-wordings, L1): `match_json.anchors`, else none.
 * @param {Row} r
 * @returns {string[]}
 */
export function matchAnchors(r) {
  try {
    const m = typeof r.match_json === 'string' ? JSON.parse(r.match_json) : undefined;
    return Array.isArray(m?.anchors) ? m.anchors.map(String) : [];
  } catch { return []; }
}

/**
 * The predicates that hold a card of `lens` in run `runId` today: accepted `exclude` rules, accepted `later` rules
 * before their date (a `focus` rule never holds), then the run's direction exclude lines. Rules first, oldest
 * decision first, so the id a card is held by is stable.
 * @param {Db} db
 * @param {{lens: string, runId: string, today: string}} o
 * @returns {{id: string, lens: string, tokens: string[], anchors?: string[]}[]}
 */
export function predicatesFor(db, { lens, runId, today }) {
  const rules = /** @type {Row[]} */ (db.prepare(
    `SELECT id, lens, match_json, cluster_json FROM rules WHERE lens = ? AND state = 'accepted'
       AND (kind = 'exclude' OR (kind = 'later' AND until > ?)) ORDER BY decided_at, id`,
  ).all(lens, today)).map((r) => {
    const anchors = matchAnchors(r);
    return anchors.length ? { id: String(r.id), lens, tokens: ruleMatch(r), anchors } : { id: String(r.id), lens, tokens: ruleMatch(r) };
  });
  /** @type {{id: string, lens: string, tokens: string[]}[]} */
  const excludes = [];
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT body FROM sources_cache WHERE run_id = ? AND type = ? AND ref = ?').get(runId, DIRECTION_TYPE, lens));
  if (row && typeof row.body === 'string') {
    try {
      const d = JSON.parse(row.body);
      for (const line of Array.isArray(d?.exclude) ? d.exclude : []) {
        if (typeof line === 'string' && line.trim()) excludes.push({ id: `${EXCLUDE_PREFIX}${line.trim()}`, lens, tokens: ruleTokens(normalizeTopic(line)) });
      }
    } catch { /* an unreadable direction holds nothing */ }
  }
  return [...rules, ...excludes];
}

/**
 * SQL: the card is not held back, or a person overruled its hold (a keep on the sheet appends an `overrule`
 * rule_events row; held_by itself stays as the fact of what held it). `alias` is the proposals alias.
 * @param {string} [alias]
 */
export const notHeldSql = (alias = 'p') => `(${alias}.held_by IS NULL OR EXISTS (SELECT 1 FROM rule_events re WHERE re.rule_id = ${alias}.held_by AND re.fp = ${alias}.fp AND re.kind = 'overrule'))`;

/**
 * The held-back cards (rejected or snoozed) a new card strictly re-words (S2): one that shares a SYMBOL anchor
 * (`path#symbol`, any lens), or one of the same lens that shares an anchor AND at least 2 non-generic topic tokens.
 * Looser than the fingerprint, stricter than `similar`. A pair a person judged distinct (`distinct-from`) is skipped.
 * Sorted fps.
 * @param {Db} db
 * @param {{fp: string, lens: string, topic: string, anchors: string[]}} c  topic and anchors normalized
 * @returns {string[]}
 */
export function nearHeld(db, { fp, lens, topic, anchors }) {
  const mine = new Set(anchors);
  const tokens = new Set(ruleTokens(topic));
  const distinct = new Set(/** @type {Row[]} */ (db.prepare("SELECT from_fp, to_fp FROM edges WHERE kind = 'distinct-from' AND (from_fp = ? OR to_fp = ?)").all(fp, fp))
    .map((e) => (e.from_fp === fp ? String(e.to_fp) : String(e.from_fp))));
  /** @type {string[]} */
  const out = [];
  for (const r of /** @type {Row[]} */ (db.prepare("SELECT fp, lens, topic, anchors_json FROM proposals WHERE status IN ('rejected', 'snoozed') AND fp <> ? ORDER BY fp").all(fp))) {
    if (distinct.has(String(r.fp))) continue;
    const shared = /** @type {string[]} */ (JSON.parse(String(r.anchors_json))).filter((a) => mine.has(a));
    const symbol = shared.some((a) => a.includes('#'));
    const words = ruleTokens(String(r.topic)).filter((t) => tokens.has(t)).length;
    if (symbol || (r.lens === lens && shared.length > 0 && words >= 2)) out.push(String(r.fp));
  }
  return out;
}

/** The sync_state key of a run's known-work tally. @param {string} runId */
const knownKey = (runId) => `known_work:${runId}`;

/**
 * Adds one propose line to the run's known-work tally (sync_state `known_work:<run>`): per lens `emitted` (every
 * valid line), `suppressed` (a line the memory held back by its fingerprint), and `near` (a created card that
 * re-words held-back work: fp -> the held-back fps).
 * @param {Db} db
 * @param {string} runId
 * @param {string} lens
 * @param {{suppressed?: boolean, near?: {fp: string, held: string[]}}} line
 */
export function tallyKnown(db, runId, lens, { suppressed, near }) {
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT value FROM sync_state WHERE key = ?').get(knownKey(runId)));
  /** @type {Record<string, {emitted: number, suppressed: number, near: Record<string, string[]>}>} */
  const t = row ? JSON.parse(String(row.value)) : {};
  const l = (t[lens] ??= { emitted: 0, suppressed: 0, near: {} });
  l.emitted++;
  if (suppressed) l.suppressed++;
  if (near && near.held.length) l.near[near.fp] = near.held;
  db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(knownKey(runId), JSON.stringify(t));
}

/**
 * The share of a run's output that was known work, per lens: `{emitted, suppressed, near_held, judged_same,
 * judged_distinct, unjudged}`. near_held = created cards that re-worded held-back work; judged_same = those a person
 * linked `duplicate-of` one of them (a reject or snooze on the sheet), judged_distinct = `distinct-from` (a keep),
 * unjudged = the rest. A run that proposed nothing for a lens has no entry.
 * @param {Db} db
 * @param {string} runId
 * @returns {Record<string, {emitted: number, suppressed: number, near_held: number, judged_same: number, judged_distinct: number, unjudged: number}>}
 */
export function knownWork(db, runId) {
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT value FROM sync_state WHERE key = ?').get(knownKey(runId)));
  if (!row) return {};
  /** @type {Record<string, {emitted: number, suppressed: number, near: Record<string, string[]>}>} */
  const t = JSON.parse(String(row.value));
  const edge = db.prepare("SELECT 1 FROM edges WHERE kind = ? AND by LIKE 'human:%' AND ((from_fp = ? AND to_fp = ?) OR (from_fp = ? AND to_fp = ?))");
  /** @type {Record<string, any>} */
  const out = {};
  for (const [lens, l] of Object.entries(t)) {
    let same = 0;
    let distinct = 0;
    for (const [fp, held] of Object.entries(l.near)) {
      if (held.some((h) => edge.get('duplicate-of', fp, h, h, fp))) same++;
      else if (held.some((h) => edge.get('distinct-from', fp, h, h, fp))) distinct++;
    }
    const near = Object.keys(l.near).length;
    out[lens] = { emitted: l.emitted, suppressed: l.suppressed, near_held: near, judged_same: same, judged_distinct: distinct, unjudged: near - same - distinct };
  }
  return out;
}

/**
 * knownWork summed over every run of the store, per lens (quality, reflect export). `{}` when nothing was tallied.
 * @param {Db} db
 */
export function knownWorkAll(db) {
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const r of /** @type {Row[]} */ (db.prepare("SELECT key FROM sync_state WHERE key LIKE 'known_work:%' ORDER BY key").all())) {
    for (const [lens, k] of Object.entries(knownWork(db, String(r.key).slice('known_work:'.length)))) {
      const o = (out[lens] ??= {});
      for (const [f, v] of Object.entries(k)) o[f] = (o[f] ?? 0) + Number(v);
    }
  }
  return out;
}
