// @ts-check
// The mechanical verification pass (D8): detection and verification are separate. For every `candidate` the
// run touched, each `code`/`doc` evidence quote must be found (whitespace-normalized substring) in the file at
// the ref's path AT THE RUN'S HEAD COMMIT when the run has one git can read (the commit the pushed links point at),
// else in the current working tree. A quote found only in the working tree (an uncommitted edit) fails with
// `why: 'uncommitted'`: the card's links would show a file without it. A ref may carry `:line[:col]` (or `#L12`); the quote counts when
// it is within +-30 lines of that line (`near-line`) or anywhere in the file (`in-file`), and the result says
// which. `line` is the line the quote was FOUND on (the occurrence nearest the hint); `claimed_line` is the hint
// when it differs, and `drift` (the distance) flags a hint more than DRIFT_MAX lines off.
// All found -> `verified`; any missing -> `dropped` with note `verify-failed:<ref>`.
// A card's done checks (lib/checks.mjs) must all read red at the same commit (lib/proof.mjs checksAtScan): a count
// whose `before` does not reproduce, or an agree anchor that is missing or not unique, drops it with
// `probe-mismatch:check<i>`; a check already green drops it with `check-not-red:check<i>`.
// A `ticket`, `page`, `goal` or `dep` ref must have been fetched THIS run: it is looked up in the run's
// sources_cache (same type and ref, written by `ingest-sources` / `deps`); one that is not there drops the card
// with note `ref-not-ingested:<type>:<ref>` - an unconnected run never ingested any, so such a card was never
// valid. A `ticket`, `page` or `goal` row that carries a `quote` must also hold those words: the quote, whitespace-
// squashed, is a literal substring of the fetched title or body (store.sourceQuote), else the card drops with note
// `verify-failed:<type>:<ref>`; propose checks it first, so a wrong first quote never takes the evidence key (a bare
// ref keeps the identity check alone). `git` and `sarif` evidence is passed through unchecked and reported as such - the agent judges it - but a
// card whose evidence is ONLY git/sarif has nothing verify could check and drops with note `no-checkable-evidence`.
// When several refs fail, the first in evidence order names the note.
// A `verified` or `pushed` card the run grew (a re-propose with new evidence) is not moved: only its unchecked rows
// are checked, those found are recorded (store.markRechecked) and sent by the next outbox, a failed one is held back
// (store.checkedEvidence), so no unverified quote reaches the inbox.
// Only the evidence the fingerprint's newest propose line carried is checked (store.assertedEvidence): a quote an
// earlier line carried and the agent no longer emits is stale and never re-checked.
// The bus factor (card 0abc6bdd204b318b) is measured here, not guessed by the agent: the distinct author e-mails of
// the non-merge commits that touched the card's anchor paths in the CHURN_DAYS (90) before the run's head commit -
// the same window and the same one `git log` pass as the areas map (sync.mjs areas). A measured value is written
// into `delivery_risk.bus_factor` and wins over the card's own (the result says what the card claimed); when no
// commit in the window touched the anchors, or git cannot answer, the card's value stays (`source: 'card'`). A card
// without `delivery_risk` is left without one: no blast radius is invented.
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { QUOTED_TYPES, isOneOf } from './model.mjs';
import { parseRef, squash } from './fingerprint.mjs';
import { QUOTED_SOURCE_TYPES, assertedEvidence, candidatesOfRun, checkedEvidence, grownOfRun, markRechecked, move, requireRunning, sourceQuote } from './store.mjs';
import { allocateRun } from './budget.mjs';
import { loadLensPack } from './memory.mjs';
import { commitDate, commitsSince, fileAt, hasCommit } from './git.mjs';
import { CHURN_DAYS } from './sync.mjs';
import { checksAtScan } from './proof.mjs';

/** A lens pack's `budget`, or undefined when the pack cannot be read (the allocation then uses its default). */
const packBudget = (/** @type {string} */ lens) => { try { return loadLensPack(lens).budget; } catch { return undefined; } };

export const LINE_WINDOW = 30;
/** A line hint further than this from where the quote was found is flagged as `drift`. */
export const DRIFT_MAX = 3;
export const VERIFY_DECIDER = 'skill:dowser-verify';
/** The evidence types whose ref must be in the run's sources_cache. */
export const INGESTED_TYPES = /** @type {const} */ (['ticket', 'page', 'goal', 'dep']);

/**
 * @typedef {{found: 'near-line' | 'in-file' | false, why?: string, line?: number, claimed_line?: number, drift?: number}} Found
 * @typedef {{type: string, ref: string} & Found} Check
 * @typedef {{type: string, ref: string, ingested: boolean, quote?: 'found' | 'not-found'}} SourceCheck
 *   `quote`: a ticket/page/goal row's quote checked against the text this run fetched (absent for a bare ref).
 * @typedef {{type: string, ref: string, checked: false}} Unchecked
 * @typedef {{value: number, source: 'git-90d' | 'card', claimed?: number}} BusFactor
 * @typedef {{fp: string, result: 'verified' | 'dropped', note?: string, checks: Check[], sources: SourceCheck[], unchecked: Unchecked[], bus_factor?: BusFactor,
 *   done_checks?: Record<string, unknown>[], done_checks_skipped?: string}} FpResult
 *   `done_checks`: the card's done checks evaluated at the scanned commit (lib/proof.mjs checksAtScan); each must read red
 * @typedef {{fp: string, result: 'checked' | 'held', note?: string, checks: Check[], sources: SourceCheck[], unchecked: Unchecked[]}} RecheckResult
 */

export { squash, parseRef };

/**
 * Looks for `quote` in the file at `ref` under `root`. With `opts.rev` (a commit git can read) the file is read
 * at that commit; a quote that is missing there but present in the working tree fails with `why: 'uncommitted'`.
 * @param {string} root
 * @param {string} ref
 * @param {string} quote
 * @param {{rev?: string}} [opts]
 * @returns {Found}
 */
export function findQuote(root, ref, quote, opts = {}) {
  const { path, line } = parseRef(ref);
  const abs = resolve(root, path);
  const rel = relative(root, abs);
  if (!path || rel.startsWith('..') || isAbsolute(rel)) return { found: false, why: 'path-outside-repo' };
  if (!squash(quote)) return { found: false, why: 'empty-quote' };
  /** @returns {Found} */
  const inWorkingTree = () => {
    try {
      if (!statSync(abs).isFile()) return { found: false, why: 'not-a-file' };
      return locate(readFileSync(abs, 'utf8'), quote, line);
    } catch {
      return { found: false, why: 'file-missing' };
    }
  };
  if (!opts.rev) return inWorkingTree();
  const committed = fileAt(root, opts.rev, `./${rel.split(/[\\/]/).join('/')}`);
  const f = committed === undefined ? { found: /** @type {false} */ (false), why: 'file-missing' } : locate(committed, quote, line);
  if (f.found) return f;
  return inWorkingTree().found ? { found: false, why: 'uncommitted' } : f;
}

/**
 * The search half of findQuote: the occurrence of `quote` in `text` nearest the `line` hint.
 * @param {string} text
 * @param {string} quote
 * @param {number | undefined} line
 * @returns {Found}
 */
function locate(text, quote, line) {
  const q = squash(quote);
  // the squashed file with the offset each line starts at: squash(text) is exactly the non-empty squashed lines
  // joined by one space, so an offset in it maps back to the line it falls on
  /** @type {number[]} */
  const starts = [];
  /** @type {number[]} */
  const lineNo = [];
  let flat = '';
  text.split(/\r?\n/).forEach((l, i) => {
    const t = squash(l);
    if (!t) return;
    if (flat) flat += ' ';
    starts.push(flat.length);
    lineNo.push(i + 1);
    flat += t;
  });
  const lineAt = (/** @type {number} */ off) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return lineNo[lo];
  };
  /** @type {number | undefined} */
  let at;
  for (let off = flat.indexOf(q); off >= 0; off = flat.indexOf(q, off + 1)) {
    const l = lineAt(off);
    if (at === undefined || (line !== undefined && Math.abs(l - line) < Math.abs(at - line))) at = l;
    if (line === undefined || l === line) break;
  }
  if (at === undefined) return { found: false, why: 'quote-not-found' };
  if (line === undefined) return { found: 'in-file', line: at };
  const off = Math.abs(at - line);
  return {
    found: off <= LINE_WINDOW ? 'near-line' : 'in-file', line: at,
    ...(off ? { claimed_line: line } : {}), ...(off > DRIFT_MAX ? { drift: off } : {}),
  };
}

/**
 * The anchor-path authors of the window, from one `git log` pass: `(paths) => count | undefined` (undefined when no
 * commit in the window touched them, or git cannot walk the history). The window is the CHURN_DAYS before the head
 * commit's own date, as in the areas map.
 * @param {string} root
 * @param {string | undefined} head
 * @returns {(paths: string[]) => number | undefined}
 */
export function authorCounter(root, head) {
  /** @type {{email: string, paths: string[]}[] | undefined} */
  let commits;
  let read = false;
  return (paths) => {
    if (!read) {
      read = true;
      const at = head ? commitDate(root, head) : undefined;
      if (head && at) commits = commitsSince(root, head, new Date(Date.parse(at) - CHURN_DAYS * 86400000).toISOString());
    }
    if (!commits || !paths.length) return undefined;
    const hit = (/** @type {string} */ p) => paths.some((a) => p === a || p.startsWith(`${a.replace(/\/+$/, '')}/`));
    const emails = new Set(commits.filter((c) => c.paths.some(hit)).map((c) => c.email));
    return emails.size || undefined;
  };
}

/**
 * Measures a verified card's bus factor and writes it into `delivery_risk.bus_factor` (see the header). Returns
 * what the result reports, or undefined for a card without `delivery_risk` or without any value.
 * @param {import('./store.mjs').Db} db
 * @param {string} fp
 * @param {(paths: string[]) => number | undefined} count
 * @returns {BusFactor | undefined}
 */
function measureBusFactor(db, fp, count) {
  const row = /** @type {Record<string, any> | undefined} */ (db.prepare('SELECT anchors_json, delivery_risk_json FROM proposals WHERE fp = ?').get(fp));
  if (!row?.delivery_risk_json) return undefined;
  const dr = JSON.parse(String(row.delivery_risk_json));
  const paths = [...new Set(/** @type {string[]} */ (JSON.parse(String(row.anchors_json))).map((a) => a.split('#')[0]).filter(Boolean))];
  const n = count(paths);
  if (n === undefined) return dr.bus_factor === undefined ? undefined : { value: dr.bus_factor, source: 'card' };
  if (dr.bus_factor !== n) db.prepare('UPDATE proposals SET delivery_risk_json = ? WHERE fp = ?').run(JSON.stringify({ ...dr, bus_factor: n }), fp);
  return { value: n, source: 'git-90d', ...(dr.bus_factor !== undefined && dr.bus_factor !== n ? { claimed: dr.bus_factor } : {}) };
}

/**
 * Verifies every `candidate` the run touched and moves each to `verified` or `dropped`, then allocates the run's
 * verified cards to ranked and reserve slots (budget.mjs allocateRun; `perLens` / `perRun` override the packs'
 * budget and the run cap of 16). `allocation` is that result. A verified card's bus factor is measured before its
 * move (see the header). `per_lens` counts per lens the candidates this call checked (`emitted`) and how many
 * verified and dropped; a lens this call checked nothing for is absent. A `verified` or `pushed` card the run
 * re-proposed with new evidence keeps its status; that evidence alone is checked, and `rechecked` (omitted when
 * none) lists each such card as `checked` (the rows go out with the next outbox) or `held` (a row failed: it never
 * reaches the inbox; the note names it as for a drop).
 * @param {import('./store.mjs').Db} db
 * @param {string} root the repo root (read at the run's head commit when git has it, else its working tree)
 * @param {string} runId a running run
 * @param {{perLens?: number, perRun?: number}} [budget]
 * @returns {{run: string, verified: number, dropped: number, per_lens: Record<string, {emitted: number, verified: number, dropped: number}>, results: FpResult[], rechecked?: RecheckResult[], allocation: Record<string, any>}}
 */
export function verifyRun(db, root, runId, budget = {}) {
  const run = requireRunning(db, runId);
  const cached = db.prepare('SELECT 1 FROM sources_cache WHERE run_id = ? AND type = ? AND ref = ?');
  const lensOf = db.prepare('SELECT lens FROM proposals WHERE fp = ?');
  const head = typeof run.head_sha === 'string' ? run.head_sha : undefined;
  const count = authorCounter(root, head);
  // quotes are read at the scanned commit when git can read it (a non-git root or a lost sha: the working tree)
  const rev = head && hasCommit(root, head) ? head : undefined;
  /** @type {FpResult[]} */
  const results = [];
  /** @type {Record<string, {emitted: number, verified: number, dropped: number}>} */
  const perLens = {};
  /**
   * Checks evidence rows: quotes at the run's head, ingested refs in the run's cache, git/sarif passed through.
   * `failed` is the note of the first failure in evidence order; `found` the ids of the rows that passed.
   * @param {Record<string, any>[]} rows
   */
  const checkRows = (rows) => {
    /** @type {Check[]} */
    const checks = [];
    /** @type {SourceCheck[]} */
    const sources = [];
    /** @type {Unchecked[]} */
    const unchecked = [];
    /** @type {number[]} */
    const found = [];
    /** @type {string | undefined} */
    let note;
    for (const e of rows) {
      const ref = String(e.ref);
      let ok = true;
      if (isOneOf(QUOTED_TYPES, e.type)) {
        const f = findQuote(root, ref, String(e.quote ?? ''), { rev });
        checks.push({ type: e.type, ref, ...f });
        if (f.found === false) { ok = false; note ??= `verify-failed:${ref}`; }
      } else if (isOneOf(INGESTED_TYPES, e.type)) {
        const ingested = cached.get(runId, e.type, ref.trim()) !== undefined;
        // a quoted ticket/page/goal row: the words must be in the text this run fetched (propose already refused a
        // quote that was not, `quote_failed`); a bare ref keeps the identity check alone
        const quoted = isOneOf(QUOTED_SOURCE_TYPES, e.type) && (e.quote_failed === true || typeof e.quote === 'string');
        const q = !quoted || !ingested ? undefined
          : e.quote_failed === true || sourceQuote(db, runId, e.type, ref, String(e.quote)) !== 'found' ? 'not-found' : 'found';
        sources.push({ type: e.type, ref, ingested, ...(q ? { quote: q } : {}) });
        if (!ingested) { ok = false; note ??= `ref-not-ingested:${e.type}:${ref}`; } else if (q === 'not-found') { ok = false; note ??= `verify-failed:${e.type}:${ref}`; }
      } else {
        unchecked.push({ type: e.type, ref, checked: false });
      }
      if (ok) found.push(Number(e.id));
    }
    return { checks, sources, unchecked, found, note };
  };
  for (const fp of candidatesOfRun(db, runId)) {
    const checked = checkRows(assertedEvidence(db, fp));
    const { checks, sources, unchecked } = checked;
    let { note } = checked;
    if (!note && checks.length === 0 && sources.length === 0) note = 'no-checkable-evidence';
    // done checks must be red at the scan: a count that does not reproduce or a check already green drops the card
    const done = note ? {} : checksAtScan(db, root, rev, fp);
    if (done.note) note = done.note;
    const doneOut = { ...(done.done_checks ? { done_checks: done.done_checks } : {}), ...(done.done_checks_skipped ? { done_checks_skipped: done.done_checks_skipped } : {}) };
    const bus = note ? undefined : measureBusFactor(db, fp, count);
    /** @type {FpResult} */
    const res = note
      ? { fp, result: 'dropped', note, checks, sources, unchecked, ...doneOut }
      : { fp, result: 'verified', checks, sources, unchecked, ...(bus ? { bus_factor: bus } : {}), ...doneOut };
    move(db, fp, res.result, { from: 'candidate', by: VERIFY_DECIDER, note: res.note, runId });
    results.push(res);
    const lens = String(/** @type {Record<string, any>} */ (lensOf.get(fp)).lens);
    const pl = (perLens[lens] ??= { emitted: 0, verified: 0, dropped: 0 });
    pl.emitted++;
    pl[res.result]++;
  }
  // a verified or pushed card the run grew: only its new, unchecked evidence is checked. The status stays (a person
  // may already have seen the card); a row that passes is sent by the next outbox, one that fails is held back.
  /** @type {RecheckResult[]} */
  const rechecked = [];
  for (const fp of grownOfRun(db, runId)) {
    const { through, ids } = checkedEvidence(db, fp);
    const fresh = assertedEvidence(db, fp).filter((e) => Number(e.id) > through && !ids.has(Number(e.id)));
    if (!fresh.length) continue;
    const { checks, sources, unchecked, found, note } = checkRows(fresh);
    markRechecked(db, fp, found);
    rechecked.push(note
      ? { fp, result: 'held', note, checks, sources, unchecked }
      : { fp, result: 'checked', checks, sources, unchecked });
  }
  return {
    run: runId,
    verified: results.filter((r) => r.result === 'verified').length,
    dropped: results.filter((r) => r.result === 'dropped').length,
    per_lens: perLens,
    results,
    ...(rechecked.length ? { rechecked } : {}),
    allocation: allocateRun(db, runId, { capOf: packBudget, ...budget }),
  };
}
