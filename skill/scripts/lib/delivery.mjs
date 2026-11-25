// @ts-check
// Delivery truth from the code. Jira says when an issue is Done; only the code says whether the problem the card
// quoted is gone. Each run re-checks every accepted card's quoted `code`/`doc` evidence at the scanned commit
// (verify.mjs findQuote, read at the run's head). It also lists the commits since the decision whose message names
// the card's Jira issue or inbox item. A row is appended to `deliveries` only when the state, the must-stay count or
// the commits changed, so the table is the card's delivery history. A card without quoted evidence has nothing to
// check and is left out (never `present` by default). Read-only towards the repo.
//
// Evidence roles (2026-11-25). Each quote has the done role the card's newest propose line asserted
// (proposals.mjs rolesOfCard): `change` (the line that embodies the gap: done = it is gone) or `keep` (the plug-in
// place, or the code truth a doc must match: done = it is still there). A quote with no role keeps the old rule and
// counts as `change`. The state is computed over the change quotes: every one still found -> `present`, some ->
// `partly`, none -> `resolved` (`found` / `total`). The keep quotes are counted apart (`keep_found` / `keep_total`);
// a vanished keep quote is `keep_lost`: the anchor moved and the card needs re-anchoring, not that the work is undone.
// A card whose quotes are all keep has no state (nothing says done yet): it is listed under `keep_only`, never stored.
// Shadow week: the old rule (every quote must vanish) is computed beside it as `legacy_states`, and each card whose
// two readings differ is listed under `disagree`.
//
// Done checks (2026-11-25, lib/proof.mjs). An accepted card with checks also gets a contract reading at the head
// (met / partly-met / not-met, `contracts`). It decides the stored state (met -> resolved, partly-met -> partly,
// not-met -> present; `switched: true`) only when every check kind the card uses is calibrated by done-replay;
// until then it is printed beside the quote state. Pushed, undecided cards with checks are flagged `claim_expired`
// at the head when all their checks read green (proof.mjs claimExpiry).
import { commitsNaming, hasCommit } from './git.mjs';
import { findQuote } from './verify.mjs';
import { assertedChecks, clean, now, requireRunning, rolesOfCard, sql } from './store.mjs';
import { calibrationOf, claimExpiry, contractAt, contractState } from './proof.mjs';

/** @typedef {import('./store.mjs').Db} Db */
/** @typedef {Record<string, any>} Row */
/** @typedef {'present' | 'partly' | 'resolved'} State */
/**
 * @typedef {{fp: string, title: string, issue_ref?: string, external_ref?: string, from?: string, to: string, found: number, total: number,
 *   keep_lost?: number, commits?: {sha: string, at: string}[]}} Change
 */

/** The state of `found` of `total` quotes still in the code. @param {number} found @param {number} total @returns {State} */
export const stateOf = (found, total) => (found === total ? 'present' : found === 0 ? 'resolved' : 'partly');

/**
 * One card's reading from its quotes, each with its role and whether it is still found: the change-quote state and
 * counts, the keep counts (absent with no keep quote), and the old all-quotes state. Pure.
 * @param {{role?: string, found: boolean}[]} quotes
 * @returns {{state?: State, found: number, total: number, keep_found?: number, keep_total?: number, legacy: State}}
 */
export function readingOf(quotes) {
  const change = quotes.filter((q) => q.role !== 'keep');
  const keep = quotes.filter((q) => q.role === 'keep');
  const found = change.filter((q) => q.found).length;
  return /** @type {any} */ (clean({
    state: change.length ? stateOf(found, change.length) : undefined, found, total: change.length,
    keep_found: keep.length ? keep.filter((q) => q.found).length : undefined, keep_total: keep.length || undefined,
    legacy: stateOf(quotes.filter((q) => q.found).length, quotes.length),
  }));
}

/**
 * @param {Db} db
 * @param {string} root
 * @param {string} runId a running run
 * @returns {{run: string, checked: number, states: Record<string, number>, legacy_states: Record<string, number>, changes: Change[],
 *   disagree?: {fp: string, title: string, state: string, legacy: string}[], keep_only?: {fp: string, title: string, keep_lost?: number}[], note?: string,
 *   contracts?: {fp: string, title: string, contract: string, switched: boolean, quote_state?: string, checks: string[]}[],
 *   claim_expired?: {fp: string, title: string, sha: string}[], claim_restored?: {fp: string, title: string}[]}}
 */
export function checkDeliveries(db, root, runId) {
  const run = requireRunning(db, runId);
  const head = typeof run.head_sha === 'string' && hasCommit(root, run.head_sha) ? run.head_sha : undefined;
  const cards = /** @type {Row[]} */ (db.prepare(
    "SELECT fp, title, issue_ref, external_ref, decided_at FROM proposals WHERE status = 'accepted' ORDER BY decided_at, fp",
  ).all());
  const quoted = db.prepare("SELECT type, ref, key, quote FROM evidence WHERE fp = ? AND type IN ('code', 'doc') AND quote IS NOT NULL ORDER BY id");
  const last = db.prepare('SELECT state, keep_found, keep_total, commits_json FROM deliveries WHERE fp = ? ORDER BY id DESC LIMIT 1');
  const ins = db.prepare('INSERT INTO deliveries (fp, run_id, head_sha, state, found, total, keep_found, keep_total, commits_json, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  /** @type {Change[]} */
  const changes = [];
  /** @type {Record<string, number>} */
  const states = {};
  /** @type {Record<string, number>} */
  const legacyStates = {};
  /** @type {{fp: string, title: string, state: string, legacy: string}[]} */
  const disagree = [];
  /** @type {{fp: string, title: string, keep_lost?: number}[]} */
  const keepOnly = [];
  let checked = 0;
  const cal = calibrationOf(db);
  /** @type {{fp: string, title: string, contract: string, switched: boolean, quote_state?: string, checks: string[]}[]} */
  const contracts = [];
  for (const c of cards) {
    const rows = /** @type {Row[]} */ (quoted.all(c.fp));
    const doneChecks = head ? assertedChecks(db, String(c.fp)) : [];
    const ct = doneChecks.length && head ? contractAt(root, head, doneChecks, cal) : undefined;
    const byContract = ct ? contractState(ct) : undefined;
    if (!rows.length && !byContract) {
      if (ct?.contract) contracts.push({ fp: c.fp, title: c.title, contract: ct.contract, switched: false, checks: ct.results.map((x) => `${x.kind} ${x.state}`) });
      continue;
    }
    const roles = rolesOfCard(db, String(c.fp));
    const r = readingOf(rows.map((q) => ({
      role: roles.get(`${q.type}\u0000${q.key}`),
      found: findQuote(root, String(q.ref), String(q.quote), { rev: head }).found !== false,
    })));
    if (rows.length) legacyStates[r.legacy] = (legacyStates[r.legacy] ?? 0) + 1;
    const keepLost = r.keep_total !== undefined ? r.keep_total - /** @type {number} */ (r.keep_found) : undefined;
    if (ct?.contract) contracts.push(/** @type {any} */ (clean({ fp: c.fp, title: c.title, contract: ct.contract, switched: byContract !== undefined, quote_state: r.state, checks: ct.results.map((x) => `${x.kind} ${x.state}`) })));
    if (r.state === undefined && !byContract) {
      keepOnly.push(/** @type {any} */ (clean({ fp: c.fp, title: c.title, keep_lost: keepLost || undefined })));
      continue;
    }
    checked++;
    const state = byContract ?? /** @type {State} */ (r.state);
    states[state] = (states[state] ?? 0) + 1;
    if (keepLost) states['keep-lost'] = (states['keep-lost'] ?? 0) + 1;
    if (state !== r.legacy && rows.length) disagree.push({ fp: c.fp, title: c.title, state, legacy: r.legacy });
    const needles = [c.issue_ref, c.external_ref].filter((x) => typeof x === 'string');
    const commits = head && typeof c.decided_at === 'string' ? commitsNaming(root, head, c.decided_at, needles) : undefined;
    const commitsJson = commits?.length ? JSON.stringify(commits) : null;
    const prev = /** @type {Row | undefined} */ (last.get(c.fp));
    if (prev && prev.state === state && (prev.commits_json ?? null) === commitsJson
      && (prev.keep_found ?? null) === (r.keep_found ?? null) && (prev.keep_total ?? null) === (r.keep_total ?? null)) continue;
    ins.run(c.fp, runId, sql(head), state, r.found, r.total, sql(r.keep_found), sql(r.keep_total), commitsJson, now());
    changes.push(/** @type {Change} */ (clean({
      fp: c.fp, title: c.title, issue_ref: c.issue_ref ?? undefined, external_ref: c.external_ref ?? undefined,
      from: prev ? String(prev.state) : undefined, to: state, found: r.found, total: r.total, keep_lost: keepLost || undefined,
      commits: commits?.length ? commits : undefined,
    })));
  }
  const expiry = head ? claimExpiry(db, root, runId, head) : undefined;
  return /** @type {any} */ (clean({
    run: runId, checked, states, legacy_states: legacyStates, changes,
    disagree: disagree.length ? disagree : undefined, keep_only: keepOnly.length ? keepOnly : undefined,
    contracts: contracts.length ? contracts : undefined,
    claim_expired: expiry?.expired.length ? expiry.expired : undefined, claim_restored: expiry?.restored.length ? expiry.restored : undefined,
    note: head ? undefined : 'the run has no head commit git can read: quotes were read from the working tree and no commits were searched',
  }));
}
