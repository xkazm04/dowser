// @ts-check
// Dowser reflection (WP2 of the learning loop): the skill's side of the `dowser_reflect_sync` Forge tool
// (docs/contracts/forge-mcp-2.md, additive tool 7; wire types in forge/src/core/types.mjs).
//   exportOffers   -> the tool's arguments {project_key, rules_json, trust_json?, retired_json?, more?}: the rules in
//                     state `offered` (oldest first, at most RULES_MAX, titles at most TITLES_MAX), the per-slice trust
//                     (trust.mjs trustReport, the newest TRUST_EVENTS_MAX events) for the Learning tab, and the rules a
//                     person retired here that Forge has not answered yet; read-only
//   ingestReflect  <- the tool's response {rules: RuleDecision[], outcomes: Outcome[], retired?}: each decided rule is
//                     a compare-and-set offered -> accepted|declined (a rule not `offered` is skipped, so a replay
//                     is a no-op); each outcome is an append-only row in `outcomes`, unique (fp, recorded_at); each
//                     answered retirement is marked sent, so it goes once
//   outcomeCounts / outcomesOf   what `context` and `show` read back
// Offers are created by `rules offer` (memory.mjs); nothing here creates one.
import { DECIDER_RE, DowserError, isOneOf } from './model.mjs';
import { clean, now, tx } from './store.mjs';
import { trustReport } from './trust.mjs';
import { knownWorkAll, ruleMatch } from './rulebook.mjs';
import { proposalRecord, withheldQuotes } from './sync.mjs';

/** @typedef {import('./store.mjs').Db} Db @typedef {import('./store.mjs').Row} Row */

export const OUTCOME_RATINGS = /** @type {const} */ (['right', 'partly', 'wrong']);
/** At most this many delivery re-checks per `dowser_reflect_sync` call (forge/src/core/delivery.mjs DELIVERIES_MAX). */
export const DELIVERIES_MAX = 500;
/** At most this many offered rules per `dowser_reflect_sync` call, and titles per rule (forge/src/core/types.mjs). */
export const RULES_MAX = 50;
export const TITLES_MAX = 10;
/** The newest trust events `trust_json` carries (forge/src/core/types.mjs TRUST_EVENTS_MAX). */
export const TRUST_EVENTS_MAX = 50;
/** At most this many locally decided records per `dowser_reflect_sync` call (`decided_json`, C2). */
export const DECIDED_MAX = 50;
/** The sync_state key that marks a local retirement as answered by Forge (sent once). @param {string} id */
const retireSentKey = (id) => `retire-sent:${id}`;
/** The Forge answers to a local retirement after which it is not sent again (`conflict` only on a terminal state). */
const RETIRE_DONE = ['retired', 'present'];

/** The decider kind for a Forge decision whose `decided_by` carries no `<kind>:` of its own. */
const FORGE_KIND = 'forge';

/** @param {unknown} v */
const str = (v) => typeof v === 'string' && v.trim().length > 0;
/** @param {unknown} v @returns {v is Row} */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A decider as the store keeps it: `<kind>:<name>`. A bare Forge account id becomes `forge:<id>`.
 * @param {unknown} v
 * @returns {string | undefined}
 */
function decider(v) {
  if (!str(v)) return undefined;
  const s = String(v).trim();
  if (DECIDER_RE.test(s)) return s;
  const prefixed = `${FORGE_KIND}:${s}`;
  return DECIDER_RE.test(prefixed) ? prefixed : undefined;
}

/**
 * The `dowser_reflect_sync` arguments. Read-only. `rules_json` is omitted when no rule is offered (the call is
 * still worth making: it brings back decisions and outcomes). `more: true` = more than RULES_MAX rules are
 * offered, so only the oldest RULES_MAX went out; the rest follow once those are decided. The agent passes
 * every field but `more`. `outcomes_since` is the newest `recorded_at` this store holds (absent before the first
 * outcome): Forge then pages forward from it, so more than one page of outcomes between syncs is never lost.
 * `deliveries_json` is the newest code re-check (`delivery`) of each accepted card the inbox knows, absent when none.
 * `decided_json` (only with `shareDecisions`, the runner's `share_decisions=on`; C2): the cards a person decided on
 * this machine (rejected, snoozed, merged by `human:`) that never reached the inbox (no external_ref) and were not
 * filed yet, as records with their decision, oldest decision first, at most DECIDED_MAX (`decided_more: true` when
 * more wait). `quotes: 'omit'` withholds their quotes as outbox does. An offline accept is never sent: acceptance
 * creates a Jira issue, which is the inbox's act.
 * `retired_json` (follow-up 2026-11-25): the rules a person retired on this machine (`rules retire --by human:`, the
 * `retired` rule_events row) that Forge has not answered yet, `[{id, retired_by, retired_at, note?}]`, oldest first,
 * at most RULES_MAX. Forge applies each as a compare-and-set accepted -> retired; a retirement that came from Forge
 * is never sent back.
 * @param {Db} db
 * @param {string} projectKey
 * @param {{shareDecisions?: boolean, quotes?: 'send' | 'omit'}} [o]
 * @returns {Row}
 */
export function exportOffers(db, projectKey, { shareDecisions = false, quotes } = {}) {
  const rows = /** @type {Row[]} */ (db.prepare("SELECT * FROM rules WHERE state = 'offered' ORDER BY offered_at, id LIMIT ?").all(RULES_MAX + 1));
  const more = rows.length > RULES_MAX;
  const offers = rows.slice(0, RULES_MAX).map((r) => {
    const fps = r.cluster_json ? /** @type {string[]} */ (JSON.parse(r.cluster_json).fps ?? []) : [];
    const titles = fps.slice(0, TITLES_MAX).map((fp) => {
      const p = /** @type {Row | undefined} */ (db.prepare('SELECT title FROM proposals WHERE fp = ?').get(fp));
      return p ? String(p.title) : undefined;
    }).filter((t) => t !== undefined);
    // kind (exclude | later | focus) and a later rule's until ride along, additive to forge-mcp-2 (absent kind = exclude)
    // match ({lens, tokens}) is the predicate the rule holds cards with, so a store hydrated from Forge binds it too
    const tokens = ruleMatch(r);
    return clean({ id: r.id, lens: r.lens, kind: r.kind, text: r.text, titles: titles.length ? titles : undefined, until: r.until,
      match: tokens.length ? { lens: r.lens, tokens } : undefined, offered_at: r.offered_at });
  });
  const trust = /** @type {Row} */ (trustReport(db, { sync: false, maxEvents: TRUST_EVENTS_MAX, cards: false }));
  // the share of output that was known work, per lens (S2): rides in trust_json, the skill's record for the Learning tab
  const known = knownWorkAll(db);
  if (Object.keys(known).length) trust.known_work = known;
  // the overrules of each accepted rule (distinct cards a person kept over its hold), for the Learning tab's retire list
  const overrules = Object.fromEntries((/** @type {Row[]} */ (db.prepare(
    `SELECT e.rule_id, COUNT(DISTINCT e.fp) AS n FROM rule_events e JOIN rules r ON r.id = e.rule_id
     WHERE e.kind = 'overrule' AND r.state = 'accepted' GROUP BY e.rule_id ORDER BY e.rule_id`,
  ).all())).map((r) => [String(r.rule_id), Number(r.n)]));
  if (Object.keys(overrules).length) trust.overrules = overrules;
  const newest = /** @type {Row} */ (db.prepare('SELECT MAX(recorded_at) AS at FROM outcomes').get()).at;
  // S3: Forge pages the Jira fates of accepted cards forward from the newest one this store holds
  const newestFate = /** @type {Row} */ (db.prepare('SELECT MAX(at) AS at FROM fates').get()).at;
  // the newest code re-check of each accepted card the inbox knows (lib/delivery.mjs), for the Learning tab
  const deliveries = /** @type {Row[]} */ (db.prepare(
    `SELECT d.fp, d.state, d.found, d.total, d.commits_json, d.checked_at FROM deliveries d JOIN proposals p ON p.fp = d.fp
     WHERE p.status = 'accepted' AND p.external_ref IS NOT NULL AND d.id = (SELECT MAX(id) FROM deliveries x WHERE x.fp = d.fp)
     ORDER BY d.id DESC LIMIT ${DELIVERIES_MAX}`,
  ).all()).map((d) => clean({ fp: d.fp, state: d.state, found: Number(d.found), total: Number(d.total),
    commits: d.commits_json ? JSON.parse(String(d.commits_json)).length : undefined, checked_at: d.checked_at }));
  /** @type {Row[]} */
  let decided = [];
  let decidedMore = false;
  if (shareDecisions) {
    const fps = /** @type {Row[]} */ (db.prepare(
      `SELECT p.fp FROM proposals p WHERE p.status IN ('rejected', 'snoozed', 'merged') AND p.external_ref IS NULL AND p.decided_by LIKE 'human:%'
         AND NOT EXISTS (SELECT 1 FROM sync_state s WHERE s.key = 'filed:' || p.fp) ORDER BY p.decided_at, p.fp LIMIT ?`,
    ).all(DECIDED_MAX + 1)).map((r) => String(r.fp));
    decidedMore = fps.length > DECIDED_MAX;
    decided = fps.slice(0, DECIDED_MAX).map((fp) => {
      const rec = proposalRecord(db, fp);
      const until = /** @type {Row | undefined} */ (db.prepare('SELECT snooze_until FROM proposals WHERE fp = ?').get(fp))?.snooze_until;
      const out = until ? { ...rec, snooze_until: until } : rec;
      return quotes === 'omit' ? withheldQuotes(out) : out;
    });
  }
  // the rules people retired here, not yet answered by Forge (a Forge retirement is marked sent when it is applied)
  const retired = /** @type {Row[]} */ (db.prepare(
    `SELECT e.rule_id, e.by, e.at, e.note FROM rule_events e JOIN rules r ON r.id = e.rule_id
     WHERE e.kind = 'retired' AND r.state = 'retired' AND e.by LIKE 'human:%'
       AND NOT EXISTS (SELECT 1 FROM sync_state s WHERE s.key = 'retire-sent:' || e.rule_id) ORDER BY e.at, e.rule_id LIMIT ?`,
  ).all(RULES_MAX)).map((e) => clean({ id: e.rule_id, retired_by: e.by, retired_at: e.at, note: e.note ?? undefined }));
  return /** @type {Row} */ (clean({
    project_key: projectKey, rules_json: JSON.stringify(offers), retired_json: retired.length ? JSON.stringify(retired) : undefined,
    decided_json: decided.length ? JSON.stringify(decided) : undefined, decided_more: decidedMore ? true : undefined,
    trust_json: trust.slices.length || trust.events.length || trust.known_work || trust.overrules ? JSON.stringify(trust) : undefined,
    outcomes_since: typeof newest === 'string' && newest ? newest : undefined,
    fates_since: typeof newestFate === 'string' && newestFate ? newestFate : undefined,
    deliveries_json: deliveries.length ? JSON.stringify(deliveries) : undefined,
    more: more ? true : undefined,
  }));
}

/**
 * Applies one Forge rule decision. Returns `applied`, `skipped` (unknown, or no longer `offered`) or `invalid`.
 * @param {Db} db
 * @param {unknown} raw
 * @returns {{outcome: 'applied' | 'skipped' | 'invalid', id?: string, why?: string}}
 */
function applyDecision(db, raw) {
  if (!isObj(raw) || !str(raw.id)) return { outcome: 'invalid', why: 'a rule decision needs id' };
  const id = String(raw.id);
  if (raw.state !== 'accepted' && raw.state !== 'declined' && raw.state !== 'retired') return { outcome: 'invalid', id, why: 'state must be accepted|declined|retired' };
  const by = decider(raw.decided_by);
  if (!by) return { outcome: 'invalid', id, why: 'decided_by is required (<kind>:<name>)' };
  if (raw.text !== undefined && !str(raw.text)) return { outcome: 'invalid', id, why: 'text is empty (omit it when absent)' };
  if (raw.decided_at !== undefined && !str(raw.decided_at)) return { outcome: 'invalid', id, why: 'decided_at is empty (omit it when absent)' };
  const to = raw.state;
  return tx(db, () => {
    const cur = /** @type {Row | undefined} */ (db.prepare('SELECT * FROM rules WHERE id = ?').get(id));
    if (!cur) return { outcome: 'skipped', id, why: 'no local rule with this id' };
    // a person retired it in Forge: CAS accepted -> retired, logged like a local retirement (an offered or decided
    // rule is never jumped there)
    if (to === 'retired') {
      if (cur.state !== 'accepted') return { outcome: 'skipped', id, why: `rule is ${cur.state}, not accepted` };
      const row = db.prepare("UPDATE rules SET state = 'retired' WHERE id = ? AND state = 'accepted' RETURNING id").get(id);
      if (!row) return { outcome: 'skipped', id, why: 'changed under us' };
      db.prepare("INSERT OR IGNORE INTO rule_events (rule_id, kind, fp, by, at) VALUES (?, 'retired', '', ?, ?)").run(id, by, str(raw.decided_at) ? String(raw.decided_at) : now());
      // Forge already holds it retired: never sent back as a local retirement
      db.prepare('INSERT OR IGNORE INTO sync_state (key, value) VALUES (?, ?)').run(retireSentKey(id), JSON.stringify({ result: 'present', at: now() }));
      return { outcome: 'applied', id };
    }
    if (cur.state !== 'offered') return { outcome: 'skipped', id, why: `rule is ${cur.state}, not offered` };
    const cluster = cur.cluster_json ? JSON.parse(cur.cluster_json) : {};
    cluster.decided_by = by;
    const text = to === 'accepted' && str(raw.text) ? String(raw.text).trim() : String(cur.text);
    if (text !== cur.text) cluster.draft_text = cur.text;
    const row = db.prepare("UPDATE rules SET state = ?, text = ?, cluster_json = ?, decided_at = ? WHERE id = ? AND state = 'offered' RETURNING id")
      .get(to, text, JSON.stringify(cluster), str(raw.decided_at) ? String(raw.decided_at) : now(), id);
    return row ? { outcome: 'applied', id } : { outcome: 'skipped', id, why: 'changed under us' };
  });
}

/**
 * Validates and appends one outcome. `added` = a new row, `seen` = (fp, recorded_at) already stored.
 * @param {Db} db
 * @param {unknown} raw
 * @returns {{outcome: 'added' | 'seen' | 'invalid', why?: string}}
 */
function appendOutcome(db, raw) {
  if (!isObj(raw)) return { outcome: 'invalid', why: 'an outcome is an object' };
  for (const k of ['ref', 'fp', 'issue_ref', 'recorded_at']) if (!str(raw[k])) return { outcome: 'invalid', why: `${k} is required` };
  if (!isOneOf(OUTCOME_RATINGS, raw.rating)) return { outcome: 'invalid', why: `rating must be one of ${OUTCOME_RATINGS.join('|')}` };
  const by = decider(raw.decided_by);
  if (!by) return { outcome: 'invalid', why: 'decided_by is required (<kind>:<name>)' };
  if (raw.note !== undefined && typeof raw.note !== 'string') return { outcome: 'invalid', why: 'note is a string (omit it when absent)' };
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note : null;
  const r = db.prepare('INSERT OR IGNORE INTO outcomes (fp, ref, rating, note, issue_ref, decided_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(String(raw.fp), String(raw.ref), String(raw.rating), note, String(raw.issue_ref), by, String(raw.recorded_at));
  return { outcome: Number(r.changes) > 0 ? 'added' : 'seen' };
}

/**
 * Applies a `dowser_reflect_sync` response. Idempotent: a replay applies nothing and adds nothing.
 * Output `{rules_applied, rules_skipped, outcomes_added, outcomes_seen}` (+ `invalid` and exit 1 when an entry
 * was malformed; the rest is still applied). `outcomes_seen` = outcomes in the response, new or not.
 * `outcomes_more: true` is echoed when Forge said more outcomes follow: export and sync again to read the next page.
 * @param {Db} db
 * @param {unknown} doc
 * @returns {{code: number, out: Row}}
 */
export function ingestReflect(db, doc) {
  if (!isObj(doc) || !Array.isArray(doc.rules) || !Array.isArray(doc.outcomes)) {
    throw new DowserError('not a dowser_reflect_sync response: expected {"rules": [...], "outcomes": [...]}', 2);
  }
  let rulesApplied = 0;
  let rulesSkipped = 0;
  let outcomesAdded = 0;
  /** @type {Row[]} */
  const invalid = [];
  for (const [i, raw] of doc.rules.entries()) {
    const r = applyDecision(db, raw);
    if (r.outcome === 'applied') rulesApplied++;
    else if (r.outcome === 'skipped') rulesSkipped++;
    else invalid.push({ kind: 'rule', index: i, ...clean({ id: r.id, why: r.why }) });
  }
  for (const [i, raw] of doc.outcomes.entries()) {
    const r = tx(db, () => appendOutcome(db, raw));
    if (r.outcome === 'added') outcomesAdded++;
    else if (r.outcome === 'invalid') invalid.push({ kind: 'outcome', index: i, why: r.why });
  }
  // S3: the Jira fate of accepted cards (abandoned, recurred): append-only, unique (fp, at), so a replay adds nothing
  let fatesAdded = 0;
  for (const [i, raw] of (Array.isArray(doc.fates) ? doc.fates : []).entries()) {
    if (!isObj(raw) || !str(raw.fp) || !str(raw.ref) || !str(raw.at) || !['abandoned', 'recurred'].includes(String(raw.fate))) {
      invalid.push({ kind: 'fate', index: i, why: 'a fate needs fp, ref, at and fate abandoned|recurred' });
      continue;
    }
    const r = db.prepare('INSERT OR IGNORE INTO fates (fp, ref, fate, status, at) VALUES (?, ?, ?, ?, ?)')
      .run(String(raw.fp), String(raw.ref), String(raw.fate), str(raw.status) ? String(raw.status) : null, String(raw.at));
    fatesAdded += Number(r.changes);
  }
  // C2: what the inbox did with the decided records sent (`decided_json`): filed (a new decided item), present (the
  // inbox already held it so) or conflict (it holds that fp otherwise, e.g. open: the inbox is never overwritten).
  // Each is marked filed here so it is sent once; filed/present link the card to its inbox ref.
  /** @type {Record<string, number>} */
  const decided = {};
  /** @type {Row[]} */
  const conflicts = [];
  for (const [i, raw] of (Array.isArray(doc.decided) ? doc.decided : []).entries()) {
    if (!isObj(raw) || !str(raw.fp) || !['filed', 'present', 'conflict', 'refused'].includes(String(raw.result))) {
      invalid.push({ kind: 'decided', index: i, why: 'a decided answer needs fp and result filed|present|conflict|refused' });
      continue;
    }
    const fp = String(raw.fp);
    const result = String(raw.result);
    tx(db, () => {
      if ((result === 'filed' || result === 'present') && str(raw.external_ref)) {
        db.prepare(`UPDATE proposals SET external_ref = ?, external_url = COALESCE(?, external_url) WHERE fp = ? AND external_ref IS NULL
          AND NOT EXISTS (SELECT 1 FROM proposals o WHERE o.external_ref = ?)`).run(String(raw.external_ref), str(raw.external_url) ? String(raw.external_url) : null, fp, String(raw.external_ref));
      }
      // a refused record is not marked: fixed, it goes again
      if (result !== 'refused') {
        db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
          .run(`filed:${fp}`, JSON.stringify(clean({ result, external_ref: str(raw.external_ref) ? raw.external_ref : undefined, current: raw.current, at: now() })));
      }
    });
    decided[result] = (decided[result] ?? 0) + 1;
    if (result === 'conflict' || result === 'refused') conflicts.push(/** @type {Row} */ (clean({ fp, result, current: raw.current, why: raw.why })));
  }
  // what Forge did with the local retirements sent (`retired_json`): retired (the CAS moved it), present (Forge holds it
  // retired already), conflict (Forge holds it otherwise, `current`; a terminal `declined` is not sent again, an
  // `offered` or unknown one goes again, since a person may still accept it there) or refused (malformed or not a human)
  /** @type {Record<string, number>} */
  const retiredOut = {};
  /** @type {Row[]} */
  const retiredConflicts = [];
  for (const [i, raw] of (Array.isArray(doc.retired) ? doc.retired : []).entries()) {
    if (!isObj(raw) || !str(raw.id) || !['retired', 'present', 'conflict', 'refused'].includes(String(raw.result))) {
      invalid.push({ kind: 'retired', index: i, why: 'a retired answer needs id and result retired|present|conflict|refused' });
      continue;
    }
    const id = String(raw.id);
    const result = String(raw.result);
    if (RETIRE_DONE.includes(result) || (result === 'conflict' && raw.current === 'declined')) {
      db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
        .run(retireSentKey(id), JSON.stringify(clean({ result, current: raw.current, at: now() })));
    }
    retiredOut[result] = (retiredOut[result] ?? 0) + 1;
    if (result === 'conflict' || result === 'refused') retiredConflicts.push(/** @type {Row} */ (clean({ id, result, current: raw.current, why: raw.why })));
  }
  return {
    code: invalid.length ? 1 : 0,
    out: /** @type {Row} */ (clean({
      retired: Object.keys(retiredOut).length ? retiredOut : undefined, retired_conflicts: retiredConflicts.length ? retiredConflicts : undefined,
      rules_applied: rulesApplied, rules_skipped: rulesSkipped, outcomes_added: outcomesAdded, outcomes_seen: doc.outcomes.length,
      invalid: invalid.length ? invalid : undefined,
      outcomes_more: doc.outcomes_more === true ? true : undefined,
      decided: Object.keys(decided).length ? decided : undefined, decided_conflicts: conflicts.length ? conflicts : undefined,
      fates_added: Array.isArray(doc.fates) ? fatesAdded : undefined, fates_more: doc.fates_more === true ? true : undefined,
    })),
  };
}

/**
 * The id of the newest outcome of `o.fp`, by when it was recorded (ties by insert order). Never MAX(id): Forge's first
 * reflect page arrives newest first, so insert order is not time order.
 */
const LATEST_OUTCOME = '(SELECT o2.id FROM outcomes o2 WHERE o2.fp = o.fp ORDER BY o2.recorded_at DESC, o2.id DESC LIMIT 1)';

/**
 * Per lens, the latest rating of each proposal that has an outcome: `{right, partly, wrong}`; `undefined` when
 * the lens has none (absent, not zero). Outcomes of fingerprints this store does not know are not counted.
 * @param {Db} db
 * @param {string} lens
 * @returns {{right: number, partly: number, wrong: number} | undefined}
 */
export function outcomeCounts(db, lens) {
  const rows = /** @type {Row[]} */ (db.prepare(
    `SELECT o.rating, COUNT(*) AS n FROM outcomes o JOIN proposals p ON p.fp = o.fp
     WHERE p.lens = ? AND o.id = ${LATEST_OUTCOME}
     GROUP BY o.rating`,
  ).all(lens));
  if (rows.length === 0) return undefined;
  const c = { right: 0, partly: 0, wrong: 0 };
  for (const r of rows) c[/** @type {'right' | 'partly' | 'wrong'} */ (String(r.rating))] = Number(r.n);
  return c;
}

/**
 * The newest outcome notes of a lens's items (latest rating per item, only ratings that carry a note), newest first:
 * `[{title, rating, note}]`, each note clipped to `noteCap` characters. What a person said once the item was built is
 * memory the judge reads before predicting (scan-finding/1 "Memory feeds the verdict").
 * @param {Db} db
 * @param {string} lens
 * @param {number} max
 * @param {number} noteCap
 * @returns {{title: string, rating: string, note: string}[]}
 */
export function outcomeNotes(db, lens, max, noteCap) {
  return /** @type {Row[]} */ (db.prepare(
    `SELECT p.title, o.rating, o.note FROM outcomes o JOIN proposals p ON p.fp = o.fp
     WHERE p.lens = ? AND o.note IS NOT NULL AND o.id = ${LATEST_OUTCOME}
     ORDER BY o.recorded_at DESC, o.id DESC LIMIT ?`,
  ).all(lens, max)).map((r) => {
    const note = String(r.note).replace(/\s+/g, ' ').trim();
    return { title: String(r.title), rating: String(r.rating), note: note.length > noteCap ? `${note.slice(0, noteCap - 1)}…` : note };
  });
}

/**
 * Every outcome row of `fp`, oldest first, absent columns omitted.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row[]}
 */
export function outcomesOf(db, fp) {
  return /** @type {Row[]} */ (db.prepare('SELECT ref, rating, note, issue_ref, decided_by, recorded_at FROM outcomes WHERE fp = ? ORDER BY recorded_at, id').all(fp))
    .map((r) => /** @type {Row} */ (clean(r)));
}

/**
 * What became of an accepted card, as memory reads it (S3): its latest outcome rating and note, its newest code
 * re-check, and its newest Jira fate. A person's rating outranks a fate: `bad_end` is a `wrong` rating, or, with no
 * `right` or `partly` rating, a fate (abandoned in Jira, or recurred); `proven` is a `right` rating or code resolved.
 * @param {Db} db
 * @param {string} fp
 * @returns {{rating?: string, note?: string, delivery?: string, fate?: string, fate_status?: string, proven: boolean, bad_end: boolean, why?: string}}
 */
export function endOf(db, fp) {
  const o = /** @type {Row | undefined} */ (db.prepare('SELECT rating, note FROM outcomes WHERE fp = ? ORDER BY recorded_at DESC, id DESC LIMIT 1').get(fp));
  const d = /** @type {Row | undefined} */ (db.prepare('SELECT state FROM deliveries WHERE fp = ? ORDER BY id DESC LIMIT 1').get(fp));
  const f = /** @type {Row | undefined} */ (db.prepare('SELECT fate, status FROM fates WHERE fp = ? ORDER BY at DESC, id DESC LIMIT 1').get(fp));
  const rating = o ? String(o.rating) : undefined;
  const fated = f !== undefined && rating !== 'right' && rating !== 'partly';
  const badEnd = rating === 'wrong' || fated;
  const why = rating === 'wrong' ? `rated wrong${o?.note ? `: ${String(o.note).replace(/\s+/g, ' ').trim()}` : ''}`
    : fated ? (f.fate === 'abandoned' ? `abandoned in Jira${f.status ? ` (${f.status})` : ''}` : `came back after delivery${f.status ? ` (${f.status})` : ''}`) : undefined;
  return /** @type {any} */ (clean({ rating, note: o?.note ?? undefined, delivery: d ? String(d.state) : undefined, fate: f ? String(f.fate) : undefined,
    fate_status: f?.status ?? undefined, proven: rating === 'right' || (d?.state === 'resolved' && !badEnd), bad_end: badEnd, why }));
}
