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
 * offered before v10), else none (a rule hydrated without a predicate binds through the prompt only).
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
 * The predicates that hold a card of `lens` in run `runId` today: accepted `exclude` rules, accepted `later` rules
 * before their date (a `focus` rule never holds), then the run's direction exclude lines. Rules first, oldest
 * decision first, so the id a card is held by is stable.
 * @param {Db} db
 * @param {{lens: string, runId: string, today: string}} o
 * @returns {{id: string, lens: string, tokens: string[]}[]}
 */
export function predicatesFor(db, { lens, runId, today }) {
  const rules = /** @type {Row[]} */ (db.prepare(
    `SELECT id, lens, match_json, cluster_json FROM rules WHERE lens = ? AND state = 'accepted'
       AND (kind = 'exclude' OR (kind = 'later' AND until > ?)) ORDER BY decided_at, id`,
  ).all(lens, today)).map((r) => ({ id: String(r.id), lens, tokens: ruleMatch(r) }));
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
