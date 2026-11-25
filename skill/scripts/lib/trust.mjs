// @ts-check
// Per-slice trust (scan-finding/1 "Autonomy ladder", with Dowser's overlay in docs/contracts/scan-finding-1.md),
// computed in the local store from its own record: the gate lives here, not in the prompt, and the agent's claim
// of a level is never read.
//
// Dowser's ladder grades L1 on what L1 automates. L1 lets `pretriage` skip the person's pre-triage for a slice's
// ranked cards the lens judge predicted `accept`; so the record that earns it is how often such a card, once a person
// saw it, was kept or accepted (accept precision), not how often every prediction matched every verdict.
//  - Slice: `<category>|<lens>|-|-` (sliceOf): the window pools sizes, so a lens collects a record within a few real
//    sheets instead of scattering it over five sizes.
//  - Start: every slice starts at L0 with no record (earned-autonomy-tiers: a standing is earned on a record; no
//    record resolves below the ladder). Before tiger triage-memory S1 a technical slice started at L1 unearned.
//  - Signals: a person's verdict (a human: or forge: transition to accepted, rejected or snoozed) and a person's sheet
//    answer (triage_marks: keep, reject, snooze, merge; `swept` when `rest keep` kept it). Per item the latest verdict
//    outranks any mark (Jira's answer is the person's final one); without a verdict the latest mark counts. A
//    `delegate:` verdict never counts, so the ladder stays human-earned.
//  - Eligible: items ranked (band) and predicted `accept` by the lens judge itself (not a store-derived `:memory`
//    prediction); marks freeze band and prediction as they were on the sheet.
//  - Earn L0 -> L1: of the last WINDOW (20) eligible items with a signal since the window opened, at least
//    EARN_KEPT (18) were kept or accepted, and at least EXPLICIT_MIN (5) of the 20 signals were explicit (a verdict,
//    or a mark the person named: a slice cannot earn L1 on `rest keep` alone). Predicting snoozes earns nothing:
//    only predicted accepts are eligible.
//  - Lose: a slice drops one level, and its window resets, on a person's reversal of a machine pre-triage: a reject or
//    snooze of a card pretriaged_by machine:dowser. At L0 the window still resets.
// Every level change appends one trust_events row (append-only; `agreement` holds the accept precision of the
// window for events written since S1, the reason says which). sync_state `trust_through` (transitions.id) and
// `trust_marks_through` (triage_marks.id) are the last signals replayed, so a replay adds nothing.
// `coverage` (C1): the share of the slice's person-decided items whose card carried a real prediction.
import { MACHINE_DECIDER } from './model.mjs';
import { placeholderSql } from './predict.mjs';
import { clean, now, tx } from './store-core.mjs';
import { notHeldSql } from './rulebook.mjs';

/** @import { Db, Row } from './store-core.mjs' */

export const CEILING = 1;
/** Every slice starts at L0: a level is earned on a record (Dowser's overlay on the contract's start levels). */
export const START = { technical: 0, product: 0 };
/**
 * A slice's level before it has any history: L0 for every category.
 * @param {string} slice
 */
export function startOf(slice) {
  const category = String(slice).split('|')[0];
  return Math.min(CEILING, Object.hasOwn(START, category) ? START[/** @type {'technical'|'product'} */ (category)] : 0);
}
export const WINDOW = 20;
/** Kept or accepted items, of the last WINDOW eligible items, that earn L1. */
export const EARN_KEPT = 18;
/** Explicit signals (a verdict, or a mark the person named) the window needs. */
export const EXPLICIT_MIN = 5;

/**
 * A card's trust slice: `<category>|<lens>|-|-` (sizes pooled).
 * @param {{category?: string | null, lens: string}} p
 */
export const sliceOf = (p) => `${p.category ?? 'technical'}|${p.lens}|-|-`;

/** SQL: the card carries a real prediction (a judge's, or a decided precedent's), not none and not the placeholder. */
const PREDICTED = `p.predicted_verdict IS NOT NULL AND NOT ${placeholderSql('p')}`;
/** SQL: the lens judge itself predicted accept (a store-derived `:memory` prediction is not the judge's). */
const JUDGE_ACCEPT = "p.predicted_verdict = 'accept' AND p.predicted_by IS NOT NULL AND p.predicted_by NOT LIKE '%:memory'";

/**
 * @typedef {{type: 'verdict' | 'mark', id: number, seq: number, fp: string, slice: string, eligible: boolean, positive: boolean,
 *   explicit: boolean, reversal: boolean, by: string, to: string, predicted: boolean}} Signal
 */

/**
 * Every person's signal, in one order: verdicts by transitions.id, marks by the seq they were written at (a mark
 * written in the same batch as a move sorts after it).
 * @param {Db} db
 * @returns {Signal[]}
 */
function signals(db) {
  const verdicts = /** @type {Row[]} */ (db.prepare(
    `SELECT t.id, t.fp, t.to_status, t.by, p.lens, p.category, p.band, p.pretriaged_by,
       CASE WHEN ${JUDGE_ACCEPT} THEN 1 ELSE 0 END AS judge_accept, CASE WHEN ${PREDICTED} THEN 1 ELSE 0 END AS predicted
     FROM transitions t JOIN proposals p ON p.fp = t.fp
     WHERE t.to_status IN ('accepted', 'rejected', 'snoozed') AND (t.by LIKE 'human:%' OR t.by LIKE 'forge:%') -- never delegate:%
     ORDER BY t.id`,
  ).all()).map((r) => /** @type {Signal} */ ({
    type: 'verdict', id: Number(r.id), seq: Number(r.id), fp: String(r.fp), slice: sliceOf({ category: r.category, lens: String(r.lens) }),
    eligible: r.band === 'ranked' && Number(r.judge_accept) === 1, positive: r.to_status === 'accepted', explicit: true,
    // the machine's pre-triage says accept; a person's reject or snooze of the card reverses it
    reversal: r.pretriaged_by === MACHINE_DECIDER && r.to_status !== 'accepted', by: String(r.by), to: String(r.to_status), predicted: Number(r.predicted) === 1,
  }));
  const marks = /** @type {Row[]} */ (db.prepare('SELECT * FROM triage_marks ORDER BY id').all()).map((m) => /** @type {Signal} */ ({
    type: 'mark', id: Number(m.id), seq: Number(m.seq), fp: String(m.fp), slice: String(m.slice),
    eligible: m.band === 'ranked' && m.predicted_verdict === 'accept' && Number(m.judged) === 1, positive: m.mark === 'keep',
    explicit: Number(m.swept) !== 1, reversal: false, by: String(m.by), to: String(m.mark), predicted: false,
  }));
  return [...verdicts, ...marks].sort((a, b) => a.seq - b.seq || (a.type === b.type ? a.id - b.id : a.type === 'verdict' ? -1 : 1));
}

/**
 * The accept-precision window over `list` (one slice's signals, in order) after `after`: per eligible item the latest
 * verdict, else the latest mark; the last WINDOW items by the order of the signal that stands for them.
 * @param {Signal[]} list
 * @param {number} after  signals with seq <= after are before the window
 * @returns {{n: number, kept: number, explicit: number, precision?: number}}
 */
function windowStats(list, after) {
  /** @type {Map<string, Signal>} */
  const verdict = new Map();
  /** @type {Map<string, Signal>} */
  const mark = new Map();
  /** @type {Map<string, number>} order of the item's standing signal */
  const order = new Map();
  let i = 0;
  for (const s of list) {
    i++;
    if (s.seq <= after || !s.eligible) continue;
    if (s.type === 'verdict') { verdict.set(s.fp, s); order.set(s.fp, i); } else {
      mark.set(s.fp, s);
      if (!verdict.has(s.fp)) order.set(s.fp, i);
    }
  }
  const items = [...order.entries()].sort((a, b) => a[1] - b[1]).slice(-WINDOW).map(([fp]) => /** @type {Signal} */ (verdict.get(fp) ?? mark.get(fp)));
  if (!items.length) return { n: 0, kept: 0, explicit: 0 };
  const kept = items.filter((s) => s.positive).length;
  return { n: items.length, kept, explicit: items.filter((s) => s.explicit).length, precision: Math.round((kept / items.length) * 1000) / 1000 };
}

/** @param {Db} db @param {string} key */
const cursor = (db, key) => Number(/** @type {Row | undefined} */ (db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key))?.value ?? 0);

/**
 * Replays the signals recorded since the last sync and applies the ladder: each promotion or demotion updates
 * trust_state and appends one trust_events row. Idempotent. Returns the events it appended.
 * @param {Db} db
 * @returns {Row[]}
 */
export function syncTrust(db) {
  return tx(db, () => {
    const tThrough = cursor(db, 'trust_through');
    const mThrough = cursor(db, 'trust_marks_through');
    /** @type {Map<string, Signal[]>} */
    const bySlice = new Map();
    /** @type {Row[]} */
    const events = [];
    const getState = db.prepare('SELECT * FROM trust_state WHERE slice = ?');
    const putState = db.prepare(`INSERT INTO trust_state (slice, level, window_after, changed_at, reason) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (slice) DO UPDATE SET level = excluded.level, window_after = excluded.window_after, changed_at = excluded.changed_at, reason = excluded.reason`);
    const putEvent = db.prepare('INSERT INTO trust_events (at, slice, from_level, to_level, reason, agreement, n, item_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    let lastT = tThrough;
    let lastM = mThrough;
    for (const d of signals(db)) {
      const list = bySlice.get(d.slice) ?? [];
      bySlice.set(d.slice, list);
      list.push(d);
      if (d.type === 'verdict' ? d.id <= tThrough : d.id <= mThrough) continue;
      if (d.type === 'verdict') lastT = Math.max(lastT, d.id); else lastM = Math.max(lastM, d.id);
      const stored = /** @type {Row | undefined} */ (getState.get(d.slice));
      const st = stored ?? { level: startOf(d.slice), window_after: 0 };
      const level = Number(st.level);
      const at = now();
      /** @param {number} to @param {string} reason @param {number} windowAfter @param {{n: number, precision?: number}} s */
      const change = (to, reason, windowAfter, s) => {
        putState.run(d.slice, to, windowAfter, at, reason);
        putEvent.run(at, d.slice, level, to, reason, s.precision ?? null, s.n, d.fp);
        events.push(/** @type {Row} */ (clean({ slice: d.slice, from: level, to, reason, agreement: s.precision, n: s.n, item_id: d.fp, at })));
      };
      const s = windowStats(list, Number(st.window_after));
      if (d.reversal && level > 0) {
        change(level - 1, `reversal: ${d.by} ${d.to} ${d.fp}, which ${MACHINE_DECIDER} pre-triaged`, d.seq, s);
      } else if (d.reversal) {
        // L0: no level change (so no event), but the window restarts after the reversal
        putState.run(d.slice, level, d.seq, at, `window reset: ${d.by} ${d.to} ${d.fp}, which ${MACHINE_DECIDER} pre-triaged, at L0`);
      } else if (d.eligible && level < CEILING && s.n >= WINDOW && s.kept >= EARN_KEPT && s.explicit >= EXPLICIT_MIN) {
        change(level + 1, `earned: accept precision ${s.kept} of the last ${s.n} predicted accepts kept or accepted (${s.explicit} explicit)`, Number(st.window_after), s);
      } else if (!stored) {
        putState.run(d.slice, level, Number(st.window_after), null, null);
      }
    }
    const put = db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
    if (lastT !== tThrough) put.run('trust_through', String(lastT));
    if (lastM !== mThrough) put.run('trust_marks_through', String(lastM));
    return events;
  });
}

/**
 * The current level of a slice (its start when it has no history).
 * @param {Db} db
 * @param {string} slice
 * @returns {number}
 */
export function levelOf(db, slice) {
  const r = /** @type {Row | undefined} */ (db.prepare('SELECT level FROM trust_state WHERE slice = ?').get(slice));
  return r ? Number(r.level) : startOf(slice);
}

/**
 * The slices of every proposal that is not dropped (the slices `pretriage` can meet), sorted.
 * @param {Db} db
 * @returns {string[]}
 */
function cardSlices(db) {
  return [...new Set(/** @type {Row[]} */ (db.prepare("SELECT lens, category FROM proposals WHERE status <> 'dropped'").all())
    .map((r) => sliceOf({ category: r.category, lens: String(r.lens) })))].sort();
}

/**
 * The share of the slice's items a person decided (after `after`, each counted once by its latest verdict) whose card
 * carried a real prediction; undefined when nothing was decided (unmeasured, never 0).
 * @param {Signal[]} list
 * @param {number} after
 * @returns {number | undefined}
 */
function coverageOf(list, after) {
  /** @type {Map<string, boolean>} */
  const latest = new Map();
  for (const d of list) if (d.type === 'verdict' && d.seq > after) latest.set(d.fp, d.predicted);
  if (!latest.size) return undefined;
  return Math.round(([...latest.values()].filter(Boolean).length / latest.size) * 1000) / 1000;
}

/**
 * `trust [--slice <key>]`: syncs, then reports every slice with history or with a card (a card-only slice at its
 * start level, as `pretriage` sees it) - `{slice, level, ceiling, start, n, precision?, explicit?, coverage?,
 * changed_at?, reason?}` (n, precision and explicit over the slice's current window: eligible items with a signal;
 * coverage: the share of decided items that carried a real prediction; each omitted when unmeasured) - and every
 * trust event, oldest first. Slices are `<category>|<lens>|-|-`; a pre-S1 sized slice's state is history only and is
 * not listed. `slice` limits both to one slice. `sync: false` reads without replaying (reflect export stays
 * read-only). `events` keeps the newest `maxEvents` when given. `cards: false` lists only slices with history.
 * @param {Db} db
 * @param {{slice?: string, sync?: boolean, maxEvents?: number, cards?: boolean}} [o]
 * @returns {{slices: Row[], events: Row[]}}
 */
export function trustReport(db, { slice, sync = true, maxEvents, cards = true } = {}) {
  if (sync) syncTrust(db);
  const all = signals(db);
  const states = /** @type {Row[]} */ (db.prepare("SELECT * FROM trust_state WHERE slice LIKE '%|-|-' ORDER BY slice").all());
  const keys = slice !== undefined ? [slice] : [...new Set([...states.map((s) => String(s.slice)), ...(cards ? cardSlices(db) : [])])].sort();
  const slices = keys.map((k) => {
    const st = states.find((s) => s.slice === k);
    const mine = all.filter((d) => d.slice === k);
    const after = Number(st?.window_after ?? 0);
    const s = windowStats(mine, after);
    return /** @type {Row} */ (clean({
      slice: k, level: st ? Number(st.level) : startOf(k), ceiling: CEILING, start: startOf(k), n: s.n, precision: s.precision,
      explicit: s.n ? s.explicit : undefined, coverage: coverageOf(mine, after), changed_at: st?.changed_at, reason: st?.reason,
    }));
  });
  const events = /** @type {Row[]} */ (slice !== undefined
    ? db.prepare('SELECT * FROM trust_events WHERE slice = ? ORDER BY id').all(slice)
    : db.prepare('SELECT * FROM trust_events ORDER BY id').all())
    .map((e) => /** @type {Row} */ (clean({ slice: e.slice, from: e.from_level, to: e.to_level, reason: e.reason, agreement: e.agreement, n: e.n, item_id: e.item_id, at: e.at })));
  return { slices, events: maxEvents !== undefined ? events.slice(-maxEvents) : events };
}

/**
 * `pretriage --run <id>`: the store's L1 gate. Syncs trust, then marks `pretriaged_by: machine:dowser` on every
 * verified, ranked card of the run, predicted `accept`, whose slice is at level >= 1. The gate is checked again on a
 * card an earlier run marked: one that no longer passes (its slice was demoted, say) loses the mark and goes to the
 * person. No status moves. In an L0 slice the same cards are listed under `would_pretriage` (the shadow of the next
 * rung: what L1 would skip, for the person to see before the slice earns it). Returns the cards marked, the cards left
 * for the person (with their slice and its level) and `would_pretriage` (omitted when empty).
 * @param {Db} db
 * @param {string} runId
 * @returns {Row}
 */
export function pretriageRun(db, runId) {
  syncTrust(db);
  return tx(db, () => {
    const rows = /** @type {Row[]} */ (db.prepare(
      // a held card (a team rule's no) is neither pre-triaged nor the person's to pre-triage: the sheet lists it apart
      `SELECT p.fp, p.title, p.lens, p.category, p.band, p.predicted_verdict, p.pretriaged_by FROM proposals p
       WHERE p.last_run_id = ? AND p.status = 'verified' AND ${notHeldSql('p')} ORDER BY p.lens, p.score DESC, p.fp`,
    ).all(runId));
    const mark = db.prepare("UPDATE proposals SET pretriaged_by = ? WHERE fp = ? AND status = 'verified' AND pretriaged_by IS NULL");
    const unmark = db.prepare("UPDATE proposals SET pretriaged_by = NULL WHERE fp = ? AND status = 'verified' AND pretriaged_by = ?");
    /** @type {Row[]} */
    const pretriaged = [];
    /** @type {Row[]} */
    const forPerson = [];
    /** @type {Row[]} */
    const would = [];
    for (const r of rows) {
      const slice = sliceOf({ category: r.category, lens: String(r.lens) });
      const level = levelOf(db, slice);
      const item = { fp: r.fp, title: r.title, slice, level };
      const automatable = r.band === 'ranked' && r.predicted_verdict === 'accept';
      if (level >= 1 && automatable) {
        if (r.pretriaged_by !== MACHINE_DECIDER) mark.run(MACHINE_DECIDER, r.fp);
        pretriaged.push(item);
      } else {
        if (r.pretriaged_by === MACHINE_DECIDER) unmark.run(r.fp, MACHINE_DECIDER);
        forPerson.push(item);
        if (automatable) would.push(item);
      }
    }
    return { run_id: runId, pretriaged, for_person: forPerson, ...(would.length ? { would_pretriage: would } : {}) };
  });
}
