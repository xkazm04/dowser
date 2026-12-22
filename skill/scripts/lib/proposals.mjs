// @ts-check
// The Dowser store's proposals: reading a card and its append-only evidence and transitions, propose (one
// candidate line into a running run, with the resurfacing rule), move (the compare-and-set status move), and the
// snooze date helpers (untilProblem, wakeSnoozed, withSnoozeUntil). Imports store-core.mjs, never runs.mjs.
import {
  DECIDER_RE, DowserError, MoveRefused, QUOTED_TYPES, STATUSES,
  canMove, deciderAllowed, decisionProblem, heldBy, isOneOf, resurfaces, validateCandidate,
} from './model.mjs';
import { nearHeld, predicatesFor, tallyKnown } from './rulebook.mjs';
import { evidenceKey, fingerprint, normalizeAnchor, normalizeTopic, squash } from './fingerprint.mjs';
import { SYSTEM_DECIDER, clean, localDate, now, requireRunning, sql, tx } from './store-core.mjs';
import { closestPrecedent, predictionOf, ruleTokens, scoreOf } from './predict.mjs';
import { validateChecks } from './checks.mjs';

/** @import { Db, Row, EvidenceSnapshot, ProposeResult } from './store-core.mjs' */

/** @param {unknown} v */
const json = (v) => (v === undefined ? null : JSON.stringify(v));

/**
 * Why `until` is not a usable snooze date (a real calendar date `YYYY-MM-DD` after `today`), else undefined.
 * @param {string} until
 * @param {string} today `YYYY-MM-DD`
 * @returns {string | undefined}
 */
export function untilProblem(until, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : undefined;
  if (!m || !d || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
    return `--until is a calendar date YYYY-MM-DD (got ${JSON.stringify(until)})`;
  }
  if (until <= today) return `--until must be after today (${today}); got ${until}`;
  return undefined;
}

/**
 * Wakes snoozed items whose date has passed (`snooze_until <= today`): each is a compare-and-set move
 * `snoozed -> verified` by SYSTEM_DECIDER with the note `snooze until <date> passed`, recorded in `transitions`.
 * An item with no date stays snoozed (it comes back only on new evidence).
 * @param {Db} db
 * @param {{today: string, runId?: string}} o
 * @returns {string[]} the fingerprints that woke, in fp order
 */
export function wakeSnoozed(db, { today, runId }) {
  return tx(db, () => {
    const due = /** @type {Row[]} */ (db.prepare(`SELECT fp, snooze_until FROM proposals
      WHERE status = 'snoozed' AND snooze_until IS NOT NULL AND snooze_until <= ? ORDER BY fp`).all(today));
    for (const r of due) {
      move(db, String(r.fp), 'verified', { from: 'snoozed', by: SYSTEM_DECIDER, note: `snooze until ${r.snooze_until} passed`, runId });
    }
    return due.map((r) => String(r.fp));
  });
}

/**
 * The rows with `snooze_until` added to each snoozed one that has a date (`list` rows; absent stays omitted).
 * @param {Db} db
 * @param {Row[]} rows
 * @returns {Row[]}
 */
export function withSnoozeUntil(db, rows) {
  const get = db.prepare('SELECT snooze_until FROM proposals WHERE fp = ?');
  return rows.map((r) => {
    if (r.status !== 'snoozed') return r;
    const until = /** @type {Row | undefined} */ (get.get(r.fp))?.snooze_until;
    return until ? { ...r, snooze_until: until } : r;
  });
}

// ------------------------------------------------------------------------------------------------ proposals

/**
 * A proposal row as a `dowser-proposal/1` record (JSON columns parsed, absent keys omitted), with its evidence.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row | undefined}
 */
export function getProposal(db, fp) {
  const r = clean(/** @type {Row | undefined} */ (db.prepare('SELECT * FROM proposals WHERE fp = ?').get(fp)));
  if (!r) return undefined;
  /** @type {Row} */
  const out = {};
  for (const [k, v] of Object.entries(r)) {
    if (k.endsWith('_json')) out[k.slice(0, -5)] = JSON.parse(v);
    else out[k] = v;
  }
  delete out.asserted;
  if (out.mvp === 1) out.mvp = true; else delete out.mvp;
  out.evidence = evidenceOf(db, fp).map(({ type, ref, quote, url }) => clean({ type, ref, quote, url }));
  return out;
}

/**
 * The append-only evidence rows of a fingerprint, oldest first.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row[]}
 */
export function evidenceOf(db, fp) {
  return /** @type {Row[]} */ (db.prepare('SELECT * FROM evidence WHERE fp = ? ORDER BY id').all(fp)).map((r) => /** @type {Row} */ (clean(r)));
}

/**
 * The append-only transition history of a fingerprint, oldest first.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row[]}
 */
export function transitionsOf(db, fp) {
  return /** @type {Row[]} */ (db.prepare('SELECT * FROM transitions WHERE fp = ? ORDER BY id').all(fp)).map((r) => /** @type {Row} */ (clean(r)));
}

/**
 * The evidence the fingerprint's NEWEST propose line carried (`proposals.asserted_json`), each joined to its
 * evidence row, with the ref and line hint as that line gave them. This is what `verify` checks: a quote an
 * earlier line carried and the newest one no longer does is stale and never re-checked.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row[]}
 */
export function assertedEvidence(db, fp) {
  const p = /** @type {Row | undefined} */ (db.prepare('SELECT asserted_json FROM proposals WHERE fp = ?').get(fp));
  if (!p) return [];
  const get = db.prepare('SELECT * FROM evidence WHERE fp = ? AND type = ? AND key = ?');
  /** @type {Row[]} */
  const out = [];
  for (const a of /** @type {Row[]} */ (JSON.parse(p.asserted_json))) {
    // a source quote propose refused (not in the fetched text) has no row: it comes back marked, so verify drops the card
    if (a.quote_failed === true) { out.push({ type: a.type, ref: a.ref, key: a.key, quote_failed: true }); continue; }
    const row = /** @type {Row | undefined} */ (get.get(fp, a.type, a.key));
    if (row) out.push(/** @type {Row} */ (clean({ ...row, ref: a.ref, line: a.line ?? null })));
  }
  return out;
}

/** The source types whose `quote` is checked against the text the run fetched (sourceQuote). */
export const QUOTED_SOURCE_TYPES = /** @type {const} */ (['ticket', 'page', 'goal']);

/**
 * Whether a ticket, page or goal quote is in the text this run fetched for that ref (`sources_cache` title or body,
 * both whitespace-squashed, the quote a literal substring of one): `found`, `not-found`, or `not-cached` when the
 * run holds no row for the ref (verify reports that as ref-not-ingested).
 * @param {Db} db
 * @param {string} runId
 * @param {string} type
 * @param {string} ref
 * @param {string} quote
 * @returns {'found' | 'not-found' | 'not-cached'}
 */
export function sourceQuote(db, runId, type, ref, quote) {
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT title, body FROM sources_cache WHERE run_id = ? AND type = ? AND ref = ?').get(runId, type, ref.trim()));
  if (!row) return 'not-cached';
  const q = squash(quote);
  return [row.title, row.body].some((t) => typeof t === 'string' && squash(t).includes(q)) ? 'found' : 'not-found';
}

/**
 * The done checks the fingerprint's newest check set asserted (lib/checks.mjs), in their order; empty when no line
 * carried any. A propose line with `checks` writes a new set; a line without the key keeps the last one.
 * @param {Db} db
 * @param {string} fp
 * @returns {import('./checks.mjs').DoneCheck[]}
 */
export function assertedChecks(db, fp) {
  const rows = /** @type {Row[]} */ (db.prepare(
    'SELECT spec_json FROM checks WHERE fp = ? AND line_no = (SELECT MAX(line_no) FROM checks WHERE fp = ?) ORDER BY idx',
  ).all(fp, fp));
  return rows.map((r) => JSON.parse(String(r.spec_json)));
}

/**
 * The done role of each code/doc evidence row the newest propose line asserted, keyed `<type>0000<key>` (rows with
 * no role, and rows an earlier line carried, are absent: today's rule applies to them).
 * @param {Db} db
 * @param {string} fp
 * @returns {Map<string, string>}
 */
export function rolesOfCard(db, fp) {
  const p = /** @type {Row | undefined} */ (db.prepare('SELECT asserted_json FROM proposals WHERE fp = ?').get(fp));
  /** @type {Map<string, string>} */
  const out = new Map();
  if (!p) return out;
  for (const a of /** @type {Row[]} */ (JSON.parse(p.asserted_json))) if (typeof a.role === 'string') out.set(`${a.type}\u0000${a.key}`, a.role);
  return out;
}

/**
 * The evidence snapshot of a fingerprint (all of it, or up to evidence id `seq`): `refs` counts distinct
 * evidence keys, so a re-assertion or a line shift never counts as new evidence.
 * @param {Db} db
 * @param {string} fp
 * @param {number} [seq]
 * @returns {EvidenceSnapshot & {seq: number}}
 */
export function evidenceSnapshot(db, fp, seq) {
  const rows = /** @type {Row[]} */ (db.prepare('SELECT id, type, key FROM evidence WHERE fp = ? AND id <= ? ORDER BY id').all(fp, seq ?? Number.MAX_SAFE_INTEGER));
  const keys = new Set(rows.map((r) => `${r.type}\u0000${r.key}`));
  return { refs: keys.size, types: [...new Set(rows.map((r) => String(r.type)))].sort(), seq: rows.length ? Number(rows[rows.length - 1].id) : 0 };
}

/** The resurfacing predicate lives in model.mjs (pure, shared with the Forge app); re-exported here. */
export { resurfaces } from './model.mjs';

/**
 * Proposes one candidate line into a running run.
 *  - new fp -> inserted as `candidate` (`created`);
 *  - existing fp -> evidence appended (one row per evidence key per run). A `snoozed`/`rejected` item that
 *    meets the resurfacing rule moves to `candidate` (`evidence-grew`, with `resurfaced`); one that does not
 *    is `suppressed`. A `dropped` item with a NEW evidence key moves to `candidate` (a retry); with only known
 *    keys it stays dropped. Any other status: `evidence-grew` when a new key landed, else `duplicate`.
 *  - `provenance.run_id` is stamped from `runId`; a different one on the line is overwritten and noted. So is
 *    `provenance.lens_version` from `opts.versions` (the loaded packs' versions) when it names the lens, so the
 *    quality ledger and `predicted_by` key on the pack that ran, not on a version copied from an example.
 *  - an invalid candidate: `invalid:<why>`; nothing is written.
 *  - a line without `predicted_verdict` (the lens worker's verdict is mandatory, SKILL.md section 5 step 6) is
 *    still taken, with `warning: 'no-predicted-verdict'` on its result; a re-propose without one keeps the judge's
 *    verdict an earlier line of the same fp recorded (only a store-derived `:memory` prediction is recomputed); with
 *    no judge verdict and no precedent the card carries no prediction (absent, never a store-made `defer`).
 *  - each code/doc row should carry the judge's own `role` (references/cards.md "Done roles"); a row without one takes
 *    the pack default and is counted as `roles_defaulted: n` on the result. A count, never a refusal, so an older line
 *    re-proposed without roles still lands.
 *  - a `category` the lens may not set (product -> technical, predict.mjs categoryOf) is stored as the lens default
 *    and reported as `clamped: {category: {asked, stored}}` on the result.
 * Card text is refreshed only while the item is a `candidate` (a verified/pushed card is what a person saw).
 *  - a NEW card an accepted rule or the run's direction exclude matches (rulebook.mjs, model.mjs heldBy) is stored
 *    with `held_by` and answers `held` with `held_by`: outbox never sends it, the sheet lists it in one line, and a
 *    person's keep there is an overrule. A security-cra card is never held: it answers `created` with `flagged_by`.
 * @param {Db} db
 * @param {string} runId
 * @param {unknown} input
 * Evidence roles: each code/doc row of the line is asserted with its done role (`asserted_json` `role`): the line's own
 * `role` (`role_by: judge`), else the lens pack's default for its type (`opts.roles`, `role_by: pack`), else none
 * (today's rule). The role lives in `asserted_json`, which the newest line rewrites, never on the append-only evidence
 * row, so a re-propose with a corrected role corrects it.
 * @param {{kinds: Record<string, readonly string[]>, versions?: Record<string, string>, roles?: Record<string, Partial<Record<string, string>>>}} opts
 * @returns {ProposeResult}
 */
export function propose(db, runId, input, { kinds, versions, roles }) {
  const run = requireRunning(db, runId);
  // done checks are a store-side field (dowser-proposal/2 on the wire is unchanged): split off and validated apart
  /** @type {import('./checks.mjs').DoneCheck[] | undefined} */
  let checks;
  if (input && typeof input === 'object' && !Array.isArray(input) && 'checks' in input) {
    const { checks: raw, ...rest } = /** @type {Record<string, unknown>} */ (input);
    const vc = validateChecks(raw);
    if (!vc.ok) return { result: `invalid:${vc.why}` };
    checks = vc.value;
    input = rest;
  }
  const v = validateCandidate(input);
  if (!v.ok) return { result: `invalid:${v.why}` };
  const c = v.value;
  /** @type {string} */
  let fp;
  // a lens whose pack could not be read (packStatus) is absent from kinds: refuse its lines, naming the pack
  if (kinds[c.lens] === undefined) return { result: `invalid:lens ${c.lens} has no kinds loaded (its pack is broken or missing, or --kinds did not name it)` };
  try { fp = fingerprint(c, kinds[c.lens]); } catch (e) {
    if (e instanceof DowserError) return { result: `invalid:${e.message}` };
    throw e;
  }
  if (c.fp !== undefined && c.fp !== fp) return { result: `invalid:fp-mismatch (computed ${fp})` };
  const packVersion = versions?.[c.lens];
  const notes = [
    ...(c.provenance.run_id !== undefined && c.provenance.run_id !== runId ? [`provenance.run_id ${c.provenance.run_id} replaced by ${runId}`] : []),
    ...(packVersion !== undefined && c.provenance.lens_version !== packVersion
      ? [`provenance.lens_version ${c.provenance.lens_version} replaced by ${packVersion} (lenses/${c.lens}.md)`] : []),
  ];
  const note = notes.length ? notes.join('; ') : undefined;
  const provenance = clean({ ...c.provenance, run_id: runId, lens_version: packVersion ?? c.provenance.lens_version, model: c.provenance.model ?? run.model, harness: c.provenance.harness ?? run.harness, focus: c.provenance.focus ?? run.focus });
  const anchors = [...new Set(c.anchors.map(normalizeAnchor).filter(Boolean))].sort();
  const s = scoreOf(c);
  const judged = c.predicted_verdict === undefined
    ? /** @type {Row | undefined} */ (db.prepare("SELECT predicted_verdict, predicted_why, predicted_by FROM proposals WHERE fp = ? AND predicted_verdict IS NOT NULL AND predicted_by NOT LIKE '%:memory'").get(fp))
    : undefined;
  /** code/doc rows of this line that carried no role of their own (the pack default, or none, applies to them) */
  let defaulted = 0;
  /** @param {ProposeResult} r @returns {ProposeResult} */
  const flag = (r) => {
    const w0 = c.predicted_verdict === undefined ? { ...r, warning: /** @type {const} */ ('no-predicted-verdict') } : r;
    const w = defaulted > 0 && !String(w0.result).startsWith('invalid:') ? { ...w0, roles_defaulted: defaulted } : w0;
    // an asked category the lens may not have is reported on every line that carried it, invalid ones excepted
    return s.clamped && !String(w.result).startsWith('invalid:') ? { ...w, clamped: { category: s.clamped } } : w;
  };
  const card = {
    title: c.title, rationale: c.rationale, body: c.body, effort_json: json(s.effort), confidence: c.confidence,
    confidence_why: c.confidence_why, doc_impact_json: json(c.doc_impact), delivery_risk_json: json(c.delivery_risk),
    provenance_json: json(provenance), artifacts_json: json(c.artifacts),
    impact: sql(c.impact), impact_why: sql(c.impact_why), risk: sql(s.risk), category: s.category,
    score: sql(s.score), score_parts_json: json(s.score_parts),
    // shadow mode: the prediction is recorded now, before any person sees the card
    // a re-propose without a verdict keeps the judge's earlier one: the store's `defer` never overwrites it
    ...(judged
      ? { predicted_verdict: String(judged.predicted_verdict), predicted_why: sql(judged.predicted_why), predicted_by: String(judged.predicted_by) }
      : predictionOf(c, closestPrecedent(db, { fp, lens: c.lens, topic: normalizeTopic(c.topic), anchors }), provenance?.model)),
  };
  const SCORED = ['impact', 'impact_why', 'risk', 'category', 'score', 'score_parts_json', 'predicted_verdict', 'predicted_why', 'predicted_by'];
  /** @type {(import('node:sqlite').SQLInputValue)[]} */
  const scored = SCORED.map((k) => sql(/** @type {any} */ (card)[k]));

  return flag(tx(db, () => {
    const at = now();
    const existing = /** @type {Row | undefined} */ (db.prepare('SELECT status FROM proposals WHERE fp = ?').get(fp));
    const addEvidence = () => {
      const known = new Set(/** @type {Row[]} */ (db.prepare('SELECT DISTINCT type, key FROM evidence WHERE fp = ?').all(fp)).map((r) => `${r.type}\u0000${r.key}`));
      const ins = db.prepare('INSERT INTO evidence (fp, run_id, type, ref, key, path, line, quote, url, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      let added = 0;
      /** @type {Map<string, Row>} */
      const asserted = new Map();
      for (const e of c.evidence) {
        const k = evidenceKey(e);
        const id = `${e.type}\u0000${k.key}`;
        // a ticket/page/goal quote not in the text this run fetched is not appended, so it cannot hold the evidence key
        // against a corrected re-propose; it is asserted as failed and verify drops the card (verify-failed:<type>:<ref>)
        if (e.quote !== undefined && isOneOf(QUOTED_SOURCE_TYPES, e.type) && sourceQuote(db, runId, e.type, e.ref, e.quote) === 'not-found') {
          asserted.set(id, { type: e.type, key: k.key, ref: e.ref.trim(), quote_failed: true });
          continue;
        }
        if (e.role === undefined && isOneOf(QUOTED_TYPES, e.type)) defaulted++;
        const role = e.role ?? roles?.[c.lens]?.[e.type];
        asserted.set(id, clean({ type: e.type, key: k.key, ref: e.ref.trim(), line: k.line, role, role_by: role === undefined ? undefined : e.role !== undefined ? 'judge' : 'pack' }) ?? {});
        if (known.has(id)) continue;
        ins.run(fp, runId, e.type, e.ref.trim(), k.key, sql(k.path), sql(k.line), sql(e.quote), sql(e.url), at);
        known.add(id);
        added++;
      }
      db.prepare('UPDATE proposals SET asserted_json = ? WHERE fp = ?').run(JSON.stringify([...asserted.values()]), fp);
      // a line repeating the asserted set adds no rows
      if (checks && JSON.stringify(assertedChecks(db, fp)) !== JSON.stringify(checks)) {
        const prev = /** @type {Row} */ (db.prepare('SELECT COALESCE(MAX(line_no), 0) AS n FROM checks WHERE fp = ?').get(fp));
        const line = Number(prev.n) + 1;
        const insCheck = db.prepare('INSERT INTO checks (fp, run_id, line_no, idx, kind, spec_json, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        checks.forEach((ck, i) => insCheck.run(fp, runId, line, i, ck.kind, JSON.stringify(ck), at));
      }
      return added;
    };
    const refreshCard = () => db.prepare(`UPDATE proposals SET title = ?, rationale = ?, body = ?, effort_json = ?, confidence = ?,
        confidence_why = ?, doc_impact_json = ?, delivery_risk_json = ?, provenance_json = ?, artifacts_json = ?,
        ${SCORED.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE fp = ?`)
      .run(card.title, card.rationale, card.body, card.effort_json, card.confidence, card.confidence_why,
        card.doc_impact_json, card.delivery_risk_json, card.provenance_json, card.artifacts_json, ...scored, at, fp);

    if (!existing) {
      // a team's no binds here: an accepted rule or a direction exclude holds the new card back (security is only flagged)
      const rule = heldBy({ lens: c.lens, tokens: ruleTokens(normalizeTopic(c.topic)), anchors }, predicatesFor(db, { lens: c.lens, runId, today: localDate() }));
      const held = rule !== undefined && c.lens !== 'security-cra' ? rule : undefined;
      db.prepare(`INSERT INTO proposals (fp, lens, kind, topic, anchors_json, title, rationale, body, effort_json, confidence,
          confidence_why, doc_impact_json, delivery_risk_json, provenance_json, artifacts_json, ${SCORED.join(', ')}, status, first_run_id, last_run_id, created_at, updated_at, held_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${SCORED.map(() => '?').join(', ')}, 'candidate', ?, ?, ?, ?, ?)`)
        .run(fp, c.lens, c.kind, normalizeTopic(c.topic), JSON.stringify(anchors), card.title, card.rationale, card.body,
          card.effort_json, card.confidence, card.confidence_why, card.doc_impact_json, card.delivery_risk_json,
          card.provenance_json, card.artifacts_json, ...scored, runId, runId, at, at, sql(held));
      const added = addEvidence();
      appendTransition(db, { fp, from: undefined, to: 'candidate', by: SYSTEM_DECIDER, at, runId });
      // re-worded known work (S2): the held-back cards this new one strictly looks like, named at propose
      const near = held ? [] : nearHeld(db, { fp, lens: c.lens, topic: normalizeTopic(c.topic), anchors });
      tallyKnown(db, runId, c.lens, { near: { fp, held: near } });
      if (held) return /** @type {ProposeResult} */ (clean({ result: 'held', fp, added, status: 'candidate', held_by: held, note }));
      return /** @type {ProposeResult} */ (clean({ result: 'created', fp, added, status: 'candidate', flagged_by: rule, near_held: near.length ? near : undefined, note }));
    }

    const status = String(existing.status);
    const added = addEvidence();
    /** @param {ProposeResult} r @returns {ProposeResult} */
    const tallied = (r) => { tallyKnown(db, runId, c.lens, { suppressed: r.result === 'suppressed' }); return r; };
    db.prepare('UPDATE proposals SET last_run_id = ?, updated_at = ? WHERE fp = ?').run(runId, at, fp);

    if (status === 'snoozed' || status === 'rejected' || status === 'dropped') {
      const then = enteredSnapshot(db, fp, status);
      const nowSnap = evidenceSnapshot(db, fp);
      const r = resurfaces(status, then, nowSnap);
      if (!r.resurface) {
        const stays = status === 'dropped' ? (added > 0 ? 'evidence-grew' : 'duplicate') : 'suppressed';
        return tallied(/** @type {ProposeResult} */ (clean({ result: stays, fp, added, status, note })));
      }
      move(db, fp, 'candidate', { from: status, by: SYSTEM_DECIDER, note: `resurfaced:${r.rule}`, runId });
      refreshCard();
      return tallied(/** @type {ProposeResult} */ (clean({ result: 'evidence-grew', fp, added, status: 'candidate', resurfaced: { from: status, rule: r.rule }, note })));
    }
    if (status === 'candidate') refreshCard();
    return tallied(/** @type {ProposeResult} */ (clean({ result: added > 0 ? 'evidence-grew' : 'duplicate', fp, added, status, note })));
  }));
}

/**
 * The evidence snapshot recorded when the fp last entered `status` (from its transition's evidence_seq).
 * @param {Db} db
 * @param {string} fp
 * @param {string} status
 * @returns {EvidenceSnapshot}
 */
function enteredSnapshot(db, fp, status) {
  const t = /** @type {Row | undefined} */ (db.prepare('SELECT evidence_seq FROM transitions WHERE fp = ? AND to_status = ? ORDER BY id DESC LIMIT 1').get(fp, status));
  return evidenceSnapshot(db, fp, t ? Number(t.evidence_seq) : 0);
}

/**
 * @param {Db} db
 * @param {{fp: string, from: string | undefined, to: string, by: string, at: string, reason?: string, note?: string, runId?: string}} t
 */
function appendTransition(db, { fp, from, to, by, at, reason, note, runId }) {
  const seq = evidenceSnapshot(db, fp).seq;
  db.prepare('INSERT INTO transitions (fp, from_status, to_status, by, at, reason, note, run_id, evidence_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(fp, sql(from), to, by, at, sql(reason), sql(note), sql(runId), seq);
}

/**
 * Why the move's input is refused before the store is read (exit 2 in `move`), else undefined: the status names, the
 * decider's shape, the reason / note rule (model.decisionProblem), the merge target's presence, and the snooze date.
 * Side-effect free and state-free: the compare-and-set, the transition table, the decider guard and the merge
 * target's existence are checked by `move` inside its transaction. `triage apply` runs it over a whole sheet
 * before the first move.
 * @param {string} fp
 * @param {string} to
 * @param {{from?: string, by: string, reason?: string, note?: string, into?: string, until?: string, today?: string, untilMayBePast?: boolean}} opts
 * @returns {string | undefined}
 */
export function moveProblem(fp, to, { from, by, reason, note, into, until, today, untilMayBePast }) {
  if (!isOneOf(STATUSES, to)) return `--to must be one of ${STATUSES.join('|')}`;
  if (from !== undefined && !isOneOf(STATUSES, from)) return `--from must be one of ${STATUSES.join('|')}`;
  if (!by || !DECIDER_RE.test(by)) return `--by names the decider as <kind>:<name>, e.g. human:jane for a person (got ${JSON.stringify(by)})`;
  const problem = decisionProblem({ to, reason, note });
  if (problem) return problem;
  if (to === 'merged' && !into) return 'a merge needs --into <fp>';
  if (to !== 'merged' && into !== undefined) return '--into goes only with --to merged';
  if (into !== undefined && into === fp) return 'a proposal cannot merge into itself';
  if (until !== undefined && to !== 'snoozed') return '--until goes only with --to snoozed';
  // '' sorts before every date, so a past date passes while the calendar-date check still applies
  return until === undefined ? undefined : untilProblem(until, untilMayBePast ? '' : today ?? localDate());
}

/**
 * Moves a proposal's status: a compare-and-set against model.TRANSITIONS. `from` (when given) is the status
 * the caller expects; a different current status is a stale refusal. An illegal or stale move throws
 * MoveRefused (exit 2) carrying the current status. Every move appends one `transitions` row and sets
 * reason / note / merged_into / decided_by / decided_at on the card. `until` (a date after `today`, only with
 * `to` = snoozed) sets `snooze_until`; every other move, and a snooze without a date, clears it. `untilMayBePast`
 * is for sync only: a snooze decided in the Jira inbox with a date that has passed by the time the skill pulls it
 * is still that person's decision, so it is recorded with its date and the next run start wakes it
 * (wakeSnoozed). A person's `move --until` never sets it and keeps refusing past dates.
 * @param {Db} db
 * @param {string} fp
 * @param {string} to
 * @param {{from?: string, by: string, reason?: string, note?: string, into?: string, runId?: string, until?: string, today?: string, untilMayBePast?: boolean}} opts
 * @returns {Row} the updated proposal row (absent columns omitted)
 */
export function move(db, fp, to, { from, by, reason, note, into, runId, until, today, untilMayBePast }) {
  const problem = moveProblem(fp, to, { from, by, reason, note, into, until, today, untilMayBePast });
  if (problem) throw new DowserError(problem, 2);

  return tx(db, () => {
    const cur = /** @type {Row | undefined} */ (db.prepare('SELECT status FROM proposals WHERE fp = ?').get(fp));
    if (!cur) throw new MoveRefused(`proposal ${fp} does not exist`, { fp, current: 'not-found', to });
    const current = String(cur.status);
    if (from !== undefined && from !== current) {
      throw new MoveRefused(`stale move: ${fp} is ${current}, not ${from}`, { fp, current, to, from });
    }
    if (!canMove(current, to)) throw new MoveRefused(`illegal move: ${fp} is ${current}; ${current} -> ${to} is not allowed`, { fp, current, to });
    if (!deciderAllowed(current, to, by)) {
      throw new MoveRefused(`refused: ${current} -> ${to} needs a human decider (--by human:<name>), got ${by}`, { fp, current, to });
    }
    if (into !== undefined && !db.prepare('SELECT 1 FROM proposals WHERE fp = ?').get(into)) {
      throw new DowserError(`--into ${into} is not a known proposal`, 2);
    }
    const at = now();
    const row = /** @type {Row | undefined} */ (db.prepare(`UPDATE proposals SET status = ?, reason = ?, note = ?, merged_into = ?,
        snooze_until = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE fp = ? AND status = ? RETURNING *`)
      .get(to, sql(reason), sql(note), sql(into), sql(until), by, at, at, fp, current));
    if (!row) {
      const again = /** @type {Row | undefined} */ (db.prepare('SELECT status FROM proposals WHERE fp = ?').get(fp));
      throw new MoveRefused(`stale move: ${fp} changed under us`, { fp, current: again ? String(again.status) : 'not-found', to, from: current });
    }
    appendTransition(db, { fp, from: current, to, by, at, reason, note, runId });
    return /** @type {Row} */ (clean(row));
  });
}

/**
 * The evidence of `fp` that verify has checked (D8). Every row up to the evidence seq of its newest verify move
 * (`candidate -> verified`), or of its hydrate insert (a card that arrives decided, checked where it was found), plus
 * the rows a later `verify` re-checked on the verified or pushed card (sync_state `rechecked:<fp>`, a JSON list of
 * evidence ids). A row added after that - a re-propose that grew a verified or pushed card, or a snoozed card's
 * suppressed line - is unchecked: `outbox` holds it back until `verify` finds it (verify.mjs recheck).
 * @param {Db} db
 * @param {string} fp
 * @returns {{through: number, ids: Set<number>}}
 */
export function checkedEvidence(db, fp) {
  const t = /** @type {Row | undefined} */ (db.prepare(`SELECT MAX(evidence_seq) AS seq FROM transitions WHERE fp = ?
    AND ((from_status = 'candidate' AND to_status = 'verified') OR (from_status IS NULL AND to_status <> 'candidate'))`).get(fp));
  const s = /** @type {Row | undefined} */ (db.prepare('SELECT value FROM sync_state WHERE key = ?').get(`rechecked:${fp}`));
  return { through: t?.seq == null ? 0 : Number(t.seq), ids: new Set(s ? /** @type {number[]} */ (JSON.parse(String(s.value))) : []) };
}

/**
 * The evidence rows of `fp` verify has checked (`checkedEvidence`), oldest first: what `outbox` sends.
 * @param {Db} db
 * @param {string} fp
 * @returns {Row[]}
 */
export function checkedEvidenceOf(db, fp) {
  const { through, ids } = checkedEvidence(db, fp);
  return evidenceOf(db, fp).filter((e) => Number(e.id) <= through || ids.has(Number(e.id)));
}

/**
 * Records evidence ids verify re-checked and found on a verified or pushed card (sync_state `rechecked:<fp>`).
 * @param {Db} db
 * @param {string} fp
 * @param {number[]} found
 */
export function markRechecked(db, fp, found) {
  if (!found.length) return;
  const ids = [...new Set([...checkedEvidence(db, fp).ids, ...found])].sort((a, b) => a - b);
  db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(`rechecked:${fp}`, JSON.stringify(ids));
}

/**
 * Fingerprints of `verified` or `pushed` proposals the run re-proposed (verify re-checks their new evidence).
 * @param {Db} db
 * @param {string} runId
 * @returns {string[]}
 */
export function grownOfRun(db, runId) {
  return /** @type {Row[]} */ (db.prepare("SELECT fp FROM proposals WHERE last_run_id = ? AND status IN ('verified', 'pushed') ORDER BY fp").all(runId)).map((r) => String(r.fp));
}

/**
 * Fingerprints of `candidate` proposals the run touched (proposed or re-proposed in it).
 * @param {Db} db
 * @param {string} runId
 * @returns {string[]}
 */
export function candidatesOfRun(db, runId) {
  return /** @type {Row[]} */ (db.prepare("SELECT fp FROM proposals WHERE last_run_id = ? AND status = 'candidate' ORDER BY fp").all(runId)).map((r) => String(r.fp));
}
