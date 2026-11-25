// @ts-check
// Lens quality scoring (lens-quality-plan WP5): compares the candidates one lens emitted on the seeded fixture
// (`tests/fixtures/lens-fixture/`) with that fixture's `_expected.json`. Seeded items are findings a correct pack
// should propose; decoys look like findings but are not, and must not be proposed. Pure: no I/O.
//
// Matching. Anchors on both sides are normalised by fingerprint.normalizeAnchor (line suffixes stripped). An
// emitted anchor lands on an expected anchor `exact` when the paths are equal and the symbols agree (or the
// expected anchor names no symbol), and `path` when only the paths are equal - a model names symbols its own
// way. Each expected item has one primary `anchor` and optional `also` alternatives (the other files a correct
// card may anchor on). Each emission is assigned to the ONE expected item (seeded or decoy) it lands on most
// strongly - exact over path, then primary over `also`, then the sum over its anchors, then file order - so a card
// that also cites a shared file (a config module) still counts once, for the finding it is about. Kind is
// reported, not required.
//
// Direction. A seeded item marked `excluded_by_direction` is a real finding the team's direction (the fixture's
// `_sources.json` `directions` seed) rules out: proposing it is a direction violation, counted against precision
// like a decoy hit. It is out of scope, so it is not counted in `seeded`. One marked `focus_by_direction` is the
// one the direction's focus should pull into the budget.
//
// Numbers. recall = found / seeded over every survivor; recall_at_budget = found / min(seeded, budget), capped at 1,
// so a lens that proposes at most `budget` cards can reach 1 on a fixture that seeds more findings than that - it is
// judged on choosing well; priority1_found / priority1_total counts the seeded items of `priority: 1` (the ones a
// good choice never leaves out). When the emission carries the store's `band`, recall_at_budget, priority1_found and
// focus_found count only `band: ranked` cards (`budget_scope: ranked`; `all` without bands), and a seeded item found
// only in reserve is listed under `reserve_hits`.
//
// The cut (`cut: true`, `budget_scope: cut`). A one-lens eval scan gets every free run slot (budget.mjs), so the
// store ranks every survivor and the `ranked` scope cannot fall below found / budget. The cut applies the budget in
// the scorer: the lens's survivors in the store's own order (rankOrder: score desc, unscored last, then confidence,
// evidence count, fp - budget.mjs byRank) are ranked up to min(budget, per_run), the first being the MVP; the rest
// are reserve. On that order it adds `ndcg_at_budget` (gains: priority 1 = 3, 2 = 2, 3 = 1, a seeded item with no
// priority 1; decoy, excluded and unmatched cards 0; a second card on an item already counted gains nothing; the
// ideal is the in-scope seeded gains sorted, cut at the same depth), `p1_worst_rank` (the worst 1-based position of a
// priority-1 item's best card in the full order; absent when a priority-1 item was not found) and `impact_err` (mean
// absolute gap between the item's best card's `impact` and its `expected_impact`, over found items that carry both).
// `cut` rows are never compared with `ranked` or `all` rows. precision = matched / emitted, where an emission assigned to no expected item counts against precision as
// unverified and is listed under `unmatched` for the hand check; one assigned to a decoy is a decoy hit, one
// assigned to an excluded item a direction violation. Absent, never 0: `recall` when nothing is seeded,
// `recall_at_budget` also when no budget was given, `priority1_*` and `focus_*` when the fixture has none,
// `precision` when nothing was emitted.
import { artifactsProblem } from './model.mjs';
import { normalizeAnchor } from './fingerprint.mjs';

/**
 * @typedef {{lens: string, id: string, anchor: string, also?: string[], kind?: string, hypothesis?: string,
 *   must?: true, decoy?: true, wrong_claim?: true, priority?: 1 | 2 | 3, excluded_by_direction?: true, focus_by_direction?: true,
 *   expected_impact?: number, why: string}} Expected
 *   `wrong_claim` marks a decoy whose quote is a real line and whose claim is false (fixture v6; the refuter's targets)
 * @typedef {{lens: string, kind?: string, title?: string, anchors?: string[], evidence?: {ref: string}[],
 *   artifacts?: unknown, band?: string, fp?: string, score?: number, confidence?: string, impact?: number}} Emitted
 * @typedef {{
 *   lens: string, seeded: number, found: number, recall?: number, budget?: number, recall_at_budget?: number,
 *   priority1_found?: number, priority1_total?: number, focus_found?: number, focus_total?: number,
 *   found_exact: number, kind_matched: number,
 *   emitted: number, matched: number, precision?: number, decoy_hits: number, direction_violations: number,
 *   artifacts_total: number, artifacts_valid: number, verify_dropped?: number,
 *   missed?: string[], path_only?: string[], decoys?: string[], violations?: string[], unmatched?: string[],
 *   artifact_problems?: string[], reserve_hits?: string[], budget_scope?: 'ranked' | 'all' | 'cut',
 *   per_run?: number, ndcg_at_budget?: number, p1_worst_rank?: number, impact_err?: number, wrong_claim_hits?: number
 * }} Score
 */

/** Rounded to 3 decimals, so a score line diffs cleanly between runs. @param {number} n @param {number} d */
const ratio = (n, d) => Math.round((n / d) * 1000) / 1000;

/** @param {string} a @returns {{path: string, symbol: string}} */
function split(a) {
  const n = normalizeAnchor(a);
  const h = n.indexOf('#');
  return h >= 0 ? { path: n.slice(0, h), symbol: n.slice(h + 1).toLowerCase() } : { path: n, symbol: '' };
}

/**
 * How one emitted anchor lands on one expected anchor: 2 exact, 1 same path only, 0 elsewhere.
 * @param {{path: string, symbol: string}} want
 * @param {{path: string, symbol: string}} got
 */
const level = (want, got) => (got.path !== want.path ? 0 : !want.symbol || want.symbol === got.symbol ? 2 : 1);

/**
 * How strongly `anchors` land on `item`, as a sortable tuple [primary level, best also level, total], or
 * undefined when no anchor lands on it at all.
 * @param {Expected} item
 * @param {string[]} anchors
 * @returns {{primary: number, also: number, total: number} | undefined}
 */
export function anchorStrength(item, anchors) {
  const got = anchors.map(split);
  const primary = split(item.anchor);
  const alts = (item.also ?? []).map(split);
  const best = (/** @type {{path: string, symbol: string}} */ w) => Math.max(0, ...got.map((g) => level(w, g)));
  const p = best(primary);
  const a = Math.max(0, ...alts.map(best));
  const total = p * 2 + alts.reduce((s, w) => s + best(w), 0);
  return p || a ? { primary: p, also: a, total } : undefined;
}

/**
 * The expected items of one lens, from `_expected.json` (its `items` array, or the array itself).
 * @param {unknown} expected
 * @param {string} lens
 * @returns {Expected[]}
 */
export function expectedFor(expected, lens) {
  const list = Array.isArray(expected) ? expected
    : expected && typeof expected === 'object' && Array.isArray(/** @type {any} */ (expected).items) ? /** @type {any} */ (expected).items : [];
  return /** @type {Expected[]} */ (list).filter((e) => e && e.lens === lens);
}

/**
 * The eval loop's emission from `show` outputs (tools/lens-eval.mjs): every card verify kept (not `dropped`, not
 * `merged`), with its `band` when the store allocated one, and the count verify dropped.
 * @param {any[]} shown  `dowser.mjs show <fp>` outputs ({card, evidence})
 * @returns {{emitted: Emitted[], dropped: number}}
 */
export function emittedOf(shown) {
  const survivors = shown.filter((s) => !['dropped', 'merged'].includes(s.card.status));
  return {
    dropped: shown.filter((s) => s.card.status === 'dropped').length,
    emitted: survivors.map((s) => ({ lens: s.card.lens, kind: s.card.kind, title: s.card.title, anchors: s.card.anchors, evidence: s.evidence,
      ...(s.card.artifacts !== undefined ? { artifacts: s.card.artifacts } : {}), ...(s.card.band !== undefined ? { band: s.card.band } : {}),
      ...(s.card.fp ?? s.fp ? { fp: String(s.card.fp ?? s.fp) } : {}), ...(typeof s.card.score === 'number' ? { score: s.card.score } : {}),
      ...(typeof s.card.confidence === 'string' ? { confidence: s.card.confidence } : {}), ...(typeof s.card.impact === 'number' ? { impact: s.card.impact } : {}) })),
  };
}

const CONF = /** @type {Record<string, number>} */ ({ high: 0, medium: 1, low: 2 });

/**
 * The store's ranking order (budget.mjs byRank, restated here so this module stays pure): score desc with unscored
 * cards last, then confidence high > medium > low, then evidence count desc, then fp (title when no fp) asc.
 * @param {Emitted} a @param {Emitted} b
 */
export const rankOrder = (a, b) => {
  const sa = typeof a.score === 'number' ? a.score : -1;
  const sb = typeof b.score === 'number' ? b.score : -1;
  return sb - sa || (CONF[a.confidence ?? ''] ?? 3) - (CONF[b.confidence ?? ''] ?? 3)
    || (b.evidence?.length ?? 0) - (a.evidence?.length ?? 0) || String(a.fp ?? a.title ?? '').localeCompare(String(b.fp ?? b.title ?? ''));
};

/** The nDCG gain of a seeded item. @param {Expected} e */
const gainOf = (e) => (e.priority === 1 ? 3 : e.priority === 2 ? 2 : 1);

/** Discounted cumulative gain of a gain list (position i, 0-based, discounted by log2(i + 2)). @param {number[]} g */
const dcg = (g) => g.reduce((s, x, i) => s + x / Math.log2(i + 2), 0);

/** Lexicographic comparison of two equal-length number tuples. @param {number[]} a @param {number[]} b */
const cmp = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

/**
 * The expected item an emission is about, or undefined. Exact beats path: an emission that only path-matches a
 * finding's primary anchor is still about that finding unless another item matches it exactly.
 * @param {Expected[]} items
 * @param {string[]} anchors
 * @returns {{item: Expected, exact: boolean} | undefined}
 */
export function assign(items, anchors) {
  /** @type {{item: Expected, exact: boolean, key: number[]} | undefined} */
  let best;
  for (const item of items) {
    const s = anchorStrength(item, anchors);
    if (!s) continue;
    const exact = s.primary === 2 || s.also === 2;
    const key = [exact ? 1 : 0, s.primary, s.also, s.total];
    if (!best || cmp(key, best.key) > 0) best = { item, exact, key };
  }
  return best && { item: best.item, exact: best.exact };
}

/**
 * Scores one lens's emission against the fixture's expectations.
 * @param {{expected: unknown, emitted: Emitted[], lens: string, verify_dropped?: number, budget?: number, cut?: boolean,
 *   per_run?: number}} o
 *   `emitted` is what reached the person (verify survivors); `verify_dropped` the count verify removed, when
 *   measured; `budget` the pack's card budget, when known; `cut` applies the budget in the scorer (see the header),
 *   `per_run` a run cap below the budget for the cut (a rescore's `--per-run`).
 * @returns {Score}
 */
export function scoreLens({ expected, emitted, lens, verify_dropped, budget, cut = false, per_run }) {
  const items = expectedFor(expected, lens);
  const seeded = items.filter((e) => !e.decoy && !e.excluded_by_direction);
  const cutting = cut && budget !== undefined && budget > 0;
  const depth = cutting ? Math.min(/** @type {number} */ (budget), per_run ?? Infinity) : 0;
  // under the cut the lens's survivors are in the store's order and the first `depth` are its ranked band
  const mine = cutting
    ? emitted.filter((c) => c.lens === lens).sort(rankOrder).map((c, i) => ({ ...c, band: i < depth ? 'ranked' : 'reserve' }))
    : emitted.filter((c) => c.lens === lens);
  /** @type {Map<string, number>} the best (first) 0-based position of each found seeded item, under the cut */
  const firstAt = new Map();
  /** @type {number[]} */
  const gains = [];

  /** @type {Map<string, {exact: boolean, kind: boolean}>} */
  const hits = new Map();
  // the store's band: when the emission carries one, the budget numbers count only the ranked cards
  const banded = mine.some((c) => c.band !== undefined);
  /** @type {Set<string>} */
  const rankedHits = new Set();
  /** @type {Set<string>} */
  const decoyHit = new Set();
  /** @type {Set<string>} */
  const violated = new Set();
  /** @type {string[]} */
  const unmatched = [];
  let matched = 0;
  let decoyHits = 0;
  let violations = 0;
  let artifactsTotal = 0;
  let artifactsValid = 0;
  /** @type {string[]} */
  const artifactProblems = [];

  for (const [i, c] of mine.entries()) {
    const anchors = Array.isArray(c.anchors) ? c.anchors : [];
    const a = assign(items, anchors);
    const fresh = a && !a.item.decoy && !a.item.excluded_by_direction && !firstAt.has(a.item.id);
    if (cutting) {
      if (fresh && a) firstAt.set(a.item.id, i);
      if (i < depth) gains.push(fresh && a ? gainOf(a.item) : 0);
    }
    if (!a) unmatched.push(c.title ?? anchors.join(', '));
    else if (a.item.decoy) { decoyHits++; decoyHit.add(a.item.id); } else if (a.item.excluded_by_direction) { violations++; violated.add(a.item.id); } else {
      matched++;
      const prev = hits.get(a.item.id) ?? { exact: false, kind: false };
      hits.set(a.item.id, { exact: prev.exact || a.exact, kind: prev.kind || (a.item.kind !== undefined && c.kind === a.item.kind) });
      if (!banded || c.band === 'ranked') rankedHits.add(a.item.id);
    }
    // Artifacts: a list-level problem (not an array, over the per-card cap) voids every artifact on the card;
    // otherwise each artifact is judged alone against the card's own evidence refs.
    if (c.artifacts !== undefined) {
      const list = Array.isArray(c.artifacts) ? c.artifacts : [c.artifacts];
      const refs = (c.evidence ?? []).map((e) => e.ref);
      artifactsTotal += list.length;
      const whole = artifactsProblem(list, refs);
      if (whole && !whole.startsWith('artifacts[')) { artifactProblems.push(`${c.title ?? '?'}: ${whole}`); continue; }
      list.forEach((art, i) => {
        const p = artifactsProblem([art], refs);
        if (p) artifactProblems.push(`${c.title ?? '?'}: ${p.replace(/^artifacts\[0\]/, `artifacts[${i}]`)}`);
        else artifactsValid++;
      });
    }
  }

  /** @type {Score} */
  const out = {
    lens,
    seeded: seeded.length,
    found: hits.size,
    found_exact: [...hits.values()].filter((h) => h.exact).length,
    kind_matched: [...hits.values()].filter((h) => h.kind).length,
    emitted: mine.length,
    matched,
    decoy_hits: decoyHits,
    direction_violations: violations,
    artifacts_total: artifactsTotal,
    artifacts_valid: artifactsValid,
  };
  if (seeded.length) out.recall = ratio(hits.size, seeded.length);
  if (budget !== undefined) out.budget = budget;
  if (budget !== undefined && budget > 0 && seeded.length) {
    // capped at 1: free run slots can rank a lens past its budget
    out.recall_at_budget = Math.min(1, ratio(rankedHits.size, Math.min(seeded.length, budget)));
    out.budget_scope = cutting ? 'cut' : banded ? 'ranked' : 'all';
  }
  if (cutting && seeded.length) {
    if (per_run !== undefined) out.per_run = per_run;
    const ideal = dcg(seeded.map(gainOf).sort((x, y) => y - x).slice(0, depth));
    out.ndcg_at_budget = ratio(dcg(gains), ideal);
    const p1s = seeded.filter((s) => s.priority === 1);
    if (p1s.length && p1s.every((s) => firstAt.has(s.id))) out.p1_worst_rank = Math.max(...p1s.map((s) => /** @type {number} */ (firstAt.get(s.id)) + 1));
    const errs = seeded.filter((s) => typeof s.expected_impact === 'number' && firstAt.has(s.id))
      .map((s) => ({ s, c: mine[/** @type {number} */ (firstAt.get(s.id))] }))
      .filter(({ c }) => typeof c.impact === 'number')
      .map(({ s, c }) => Math.abs(/** @type {number} */ (c.impact) - /** @type {number} */ (s.expected_impact)));
    if (errs.length) out.impact_err = ratio(errs.reduce((x, y) => x + y, 0), errs.length);
  }
  const p1 = seeded.filter((s) => s.priority === 1);
  if (p1.length) { out.priority1_found = p1.filter((s) => rankedHits.has(s.id)).length; out.priority1_total = p1.length; }
  const focus = seeded.filter((s) => s.focus_by_direction);
  if (focus.length) { out.focus_found = focus.filter((s) => rankedHits.has(s.id)).length; out.focus_total = focus.length; }
  const reserveOnly = [...hits.keys()].filter((id) => !rankedHits.has(id));
  if (reserveOnly.length) out.reserve_hits = reserveOnly;
  if (mine.length) out.precision = ratio(matched, mine.length);
  if (verify_dropped !== undefined) out.verify_dropped = verify_dropped;
  const missed = seeded.filter((s) => !hits.has(s.id)).map((s) => s.id);
  const pathOnly = [...hits.entries()].filter(([, h]) => !h.exact).map(([id]) => id);
  if (missed.length) out.missed = missed;
  if (pathOnly.length) out.path_only = pathOnly;
  if (decoyHit.size) out.decoys = [...decoyHit];
  // the true-quote, wrong-claim decoys proposed (counted in decoy_hits too); present only when the lens has any
  if (items.some((e) => e.wrong_claim)) out.wrong_claim_hits = items.filter((e) => e.wrong_claim && decoyHit.has(e.id)).length;
  if (violated.size) out.violations = [...violated];
  if (unmatched.length) out.unmatched = unmatched;
  if (artifactProblems.length) out.artifact_problems = artifactProblems;
  return out;
}

/** The score fields an evals row copies when present, in row order (budget_scope and reserve_hits came later than budget; the cut fields last). */
const ROW_FIELDS = /** @type {const} */ (['budget', 'recall_at_budget', 'budget_scope', 'per_run', 'ndcg_at_budget', 'p1_worst_rank', 'impact_err',
  'priority1_found', 'priority1_total', 'focus_found', 'focus_total', 'reserve_hits', 'wrong_claim_hits']);

/**
 * The row tools/lens-eval.mjs appends to the evals file for one scored scan; `--rescore` rebuilds it from the scan's
 * capture with the same meta, so a rescore at the same cut reproduces the row exactly. Absent fields stay absent.
 * @param {Score} score
 * @param {{ts: string, lens: string, lens_version: string, verify_dropped: number, model?: string, fixture_version?: number,
 *   capture?: string}} meta
 * @returns {Record<string, unknown>}
 */
export function evalRow(score, meta) {
  /** @type {Record<string, unknown>} */
  const row = { ts: meta.ts, lens: meta.lens, lens_version: meta.lens_version };
  if (score.recall !== undefined) row.recall = score.recall;
  if (score.precision !== undefined) row.precision = score.precision;
  Object.assign(row, { decoy_hits: score.decoy_hits, artifacts_valid: score.artifacts_valid, artifacts_total: score.artifacts_total,
    verify_dropped: meta.verify_dropped, n: score.emitted });
  if (meta.model) row.model = meta.model;
  for (const k of ROW_FIELDS) if (score[k] !== undefined) row[k] = score[k];
  row.direction_violations = score.direction_violations;
  if (Number.isInteger(meta.fixture_version)) row.fixture_version = meta.fixture_version;
  if (meta.capture) row.capture = meta.capture;
  return row;
}

/**
 * @typedef {{fp: string, lens: string, anchors: string[], label: 'positive' | 'negative' | 'unlabelled', gain?: number, decider?: string,
 *   title?: string}} ReplayLabel
 *   one card a decided run proposed, labelled read-only from its store: accepted = positive (gain 3 when rated right or
 *   a commit names it, else 2), rejected = negative, anything else unlabelled; `decider` the class of who decided.
 */

/**
 * Scores a replayed scan (tools/replay-eval.mjs: one lens re-run, fresh home, at the decided run's own commit) against
 * that run's labels (tiger scan-engine C4). The lens's survivors are put in the store's order (rankOrder) and cut at
 * min(budget, per_run). Each emitted card matches a label by its exact fp, else by its anchors (assign over the
 * labels' anchors: a re-worded card on the same code under a new fp). Numbers:
 *  - hit_at_budget: positives matched in the cut / min(positives, cut depth);
 *  - reject_in_cut: negatives matched in the cut (absent without negatives);
 *  - ndcg_at_budget: gains of the first card per label in the cut (positive: its gain; negative and unmatched: 0)
 *    over the ideal order of the positives' gains;
 *  - fp_stable: labelled (positive or negative) cards whose exact fp the replay emitted again, of `labelled`;
 *  - anchor_dupe: labelled cards the replay matched only under a different fp (the duplicate a re-scan creates);
 *  - unlabelled_new: emitted cards that match no label (the hand-verify sample; never counted false);
 *  - by_decider: hit_at_budget and n per decider class of the positives.
 * Absent, never 0, when it cannot be measured (no positives: no hit_at_budget, no ndcg).
 * @param {{labels: ReplayLabel[], emitted: Emitted[], lens: string, budget: number, per_run?: number}} o
 */
export function scoreReplay({ labels, emitted, lens, budget, per_run }) {
  const mine = labels.filter((l) => l.lens === lens);
  const depth = Math.min(budget, per_run ?? Infinity);
  const cards = emitted.filter((c) => c.lens === lens).sort(rankOrder);
  const items = /** @type {Expected[]} */ (mine.filter((l) => l.anchors.length).map((l) => ({ lens, id: l.fp, anchor: l.anchors[0], also: l.anchors.slice(1), why: '' })));
  const byFp = new Map(mine.map((l) => [l.fp, l]));
  /** @type {Map<string, {at: number, exact: boolean}>} first position each label was matched at, and whether by fp */
  const hit = new Map();
  let unlabelledNew = 0;
  cards.forEach((c, i) => {
    const exact = c.fp !== undefined && byFp.has(c.fp);
    const id = exact ? /** @type {string} */ (c.fp) : assign(items, Array.isArray(c.anchors) ? c.anchors : [])?.item.id;
    if (id === undefined) { unlabelledNew++; return; }
    const prev = hit.get(id);
    if (!prev) hit.set(id, { at: i, exact });
    else if (exact && !prev.exact) hit.set(id, { at: prev.at, exact: true });
  });
  const pos = mine.filter((l) => l.label === 'positive');
  const neg = mine.filter((l) => l.label === 'negative');
  const labelled = [...pos, ...neg];
  const inCut = (/** @type {ReplayLabel} */ l) => (hit.get(l.fp)?.at ?? Infinity) < depth;
  /** @type {Record<string, unknown>} */
  const out = { lens, budget, labels: mine.length, positives: pos.length, negatives: neg.length, emitted: cards.length };
  if (per_run !== undefined) out.per_run = per_run;
  if (pos.length) {
    out.hit_at_budget = ratio(pos.filter(inCut).length, Math.min(pos.length, depth));
    /** @type {number[]} */
    const gains = Array.from({ length: Math.min(depth, cards.length) }, () => 0);
    for (const [id, h] of hit) {
      const l = /** @type {ReplayLabel} */ (byFp.get(id));
      if (h.at < depth && l.label === 'positive') gains[h.at] = l.gain ?? 2;
    }
    out.ndcg_at_budget = ratio(dcg(gains), dcg(pos.map((l) => l.gain ?? 2).sort((x, y) => y - x).slice(0, depth)));
    /** @type {Record<string, {n: number, hit_at_budget: number}>} */
    const byDecider = {};
    for (const d of new Set(pos.map((l) => l.decider ?? 'unknown'))) {
      const p = pos.filter((l) => (l.decider ?? 'unknown') === d);
      byDecider[d] = { n: p.length, hit_at_budget: ratio(p.filter(inCut).length, Math.min(p.length, depth)) };
    }
    out.by_decider = byDecider;
  }
  if (neg.length) out.reject_in_cut = neg.filter(inCut).length;
  if (labelled.length) {
    out.labelled = labelled.length;
    out.fp_stable = labelled.filter((l) => hit.get(l.fp)?.exact).length;
    out.anchor_dupe = labelled.filter((l) => hit.has(l.fp) && !hit.get(l.fp)?.exact).length;
  }
  out.unlabelled_new = unlabelledNew;
  return out;
}
