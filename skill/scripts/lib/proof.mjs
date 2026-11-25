// @ts-check
// Proof-carrying cards (tiger scan-engine L1): the store-side uses of a card's done checks (lib/checks.mjs).
//  - verify: every asserted check must be red at the scanned commit. A count whose `before` does not reproduce, or an
//    agree anchor that is missing or not unique, drops the card with `probe-mismatch:check<i>`; a check already green
//    (or partly) drops it with `check-not-red:check<i>`: its done condition already holds, so it is no gap.
//  - done-replay: for each accepted card with checks and a commit whose message names it (its inbox ref, Jira key or
//    fingerprint), the checks are evaluated at the parent of the first such commit (they should read red) and at the
//    last one (they should read green). `contract_hit` per check kind, with n, is the rate at which a kind's checks
//    went red -> green across the team's own shipped fixes; no model is involved. `--record` stores it, and delivery
//    switches a kind to contract states only once it clears CALIBRATION_BAR.
//  - delivery: each accepted card with checks gets a contract reading (met / partly-met / not-met) at the run head;
//    when every check kind it uses is calibrated, the contract decides the stored delivery state, otherwise it is
//    printed beside the quote state.
//  - claim expiry: a pushed, undecided card whose checks all read green at the run head is flagged
//    `claim_expired` at that commit (someone already did what it asks); the flag is cleared when they stop being so.
// Read-only towards the repo.
import { CALIBRATION_KEY, DELIVERY_OF, contractOf, evalCheck, notRedAtScan, readCalibration, validateChecks } from './checks.mjs';
import { commitsNaming } from './git.mjs';
import { assertedChecks, clean, now } from './store.mjs';

/** @typedef {import('./store.mjs').Db} Db */
/** @typedef {Record<string, any>} Row */
/** @typedef {import('./checks.mjs').DoneCheck} DoneCheck */
/** @typedef {import('./checks.mjs').CheckResult} CheckResult */

/**
 * Evaluates a card's asserted checks at the scanned commit for verify. `note` names the first check that cannot
 * stand (see the header); `done_checks` lists every result. A card with no checks gets `{}`.
 * @param {Db} db @param {string} root @param {string | undefined} rev @param {string} fp
 * @returns {{note?: string, done_checks?: (CheckResult & {idx: number})[], done_checks_skipped?: string}}
 */
export function checksAtScan(db, root, rev, fp) {
  const checks = assertedChecks(db, fp);
  if (!checks.length) return {};
  if (!rev) return { done_checks_skipped: 'no commit git can read' };
  const results = checks.map((c, idx) => ({ idx, ...evalCheck(root, rev, c) }));
  const bad = results.map((r) => ({ r, why: notRedAtScan(r) })).find((x) => x.why);
  return {
    done_checks: results,
    ...(bad ? { note: `${String(bad.why).startsWith('probe-mismatch') ? 'probe-mismatch' : 'check-not-red'}:check${bad.r.idx}` } : {}),
  };
}

/** The calibration recorded by the last `done-replay --record`. @param {Db} db */
export function calibrationOf(db) {
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT value FROM sync_state WHERE key = ?').get(CALIBRATION_KEY));
  return readCalibration(row?.value);
}

/**
 * The contract reading of one card at `rev`, and whether delivery may use it (every kind it uses is calibrated).
 * @param {string} root @param {string} rev @param {DoneCheck[]} checks
 * @param {ReturnType<typeof calibrationOf>} cal
 */
export function contractAt(root, rev, checks, cal) {
  const results = checks.map((c) => evalCheck(root, rev, c));
  const contract = contractOf(results);
  const switched = contract !== undefined && contract !== 'unmeasured' && checks.every((c) => cal.kinds[c.kind]?.calibrated === true);
  return { contract, switched, results };
}

/**
 * Delivery's state for a card from its contract, when the contract may decide it; else undefined.
 * @param {ReturnType<typeof contractAt>} c
 * @returns {'resolved' | 'partly' | 'present' | undefined}
 */
export const contractState = (c) => (c.switched && c.contract && c.contract !== 'unmeasured' ? DELIVERY_OF[c.contract] : undefined);

/**
 * Flags or clears `claim_expired` on pushed, undecided cards with checks, at the run's head (append-only rows on change).
 * @param {Db} db @param {string} root @param {string} runId @param {string} head
 * @returns {{expired: {fp: string, title: string, sha: string}[], restored: {fp: string, title: string}[], checked: number}}
 */
export function claimExpiry(db, root, runId, head) {
  const cards = /** @type {Row[]} */ (db.prepare("SELECT fp, title FROM proposals WHERE status = 'pushed' ORDER BY fp").all());
  const last = db.prepare('SELECT expired, head_sha FROM claim_expiry WHERE fp = ? ORDER BY id DESC LIMIT 1');
  const ins = db.prepare('INSERT INTO claim_expiry (fp, run_id, head_sha, expired, at) VALUES (?, ?, ?, ?, ?)');
  /** @type {{fp: string, title: string, sha: string}[]} */
  const expired = [];
  /** @type {{fp: string, title: string}[]} */
  const restored = [];
  let checked = 0;
  for (const c of cards) {
    const checks = assertedChecks(db, String(c.fp));
    if (!checks.length) continue;
    checked++;
    const met = contractOf(checks.map((k) => evalCheck(root, head, k))) === 'met';
    const prev = /** @type {Row | undefined} */ (last.get(c.fp));
    const was = prev?.expired === 1;
    if (met && !was) { ins.run(c.fp, runId, head, 1, now()); expired.push({ fp: c.fp, title: c.title, sha: head }); }
    else if (!met && was) { ins.run(c.fp, runId, head, 0, now()); restored.push({ fp: c.fp, title: c.title }); }
    else if (met) expired.push({ fp: c.fp, title: c.title, sha: String(prev?.head_sha) });
  }
  return { expired, restored, checked };
}

/**
 * The claim-expired flag of a card, when set: the commit at which its checks all read green.
 * @param {Db} db @param {string} fp
 * @returns {{sha: string, at: string} | undefined}
 */
export function claimExpiredOf(db, fp) {
  const r = /** @type {Row | undefined} */ (db.prepare('SELECT expired, head_sha, at FROM claim_expiry WHERE fp = ? ORDER BY id DESC LIMIT 1').get(fp));
  return r?.expired === 1 ? { sha: String(r.head_sha), at: String(r.at) } : undefined;
}

/**
 * done-replay: evaluates accepted cards' checks at the parent of the first commit naming the card and at the last
 * one, and reports `contract_hit` per check kind with n (see the header). `labels` maps an fp to checks used instead
 * of the stored ones (a hand-labelled replay of cards scanned before checks existed; nothing is written for them).
 * With `record`, the per-kind tally is stored as the calibration delivery reads.
 * @param {Db} db
 * @param {string} root
 * @param {{head: string, fp?: string, labels?: Record<string, unknown>, record?: boolean}} o
 */
export function doneReplay(db, root, { head, fp, labels = {}, record = false }) {
  const cards = /** @type {Row[]} */ (db.prepare(
    `SELECT p.fp, p.lens, p.title, p.external_ref, p.issue_ref, p.created_at,
       (SELECT o.rating FROM outcomes o WHERE o.fp = p.fp ORDER BY o.recorded_at DESC, o.id DESC LIMIT 1) AS rating
     FROM proposals p WHERE p.status = 'accepted' ${fp ? 'AND p.fp = ?' : ''} ORDER BY p.fp`,
  ).all(...(fp ? [fp] : [])));
  /** @type {Record<string, {n: number, hits: number}>} */
  const kinds = {};
  /** @type {Record<string, {n: number, hits: number}>} */
  const byRating = {};
  /** @type {Row[]} */
  const replayed = [];
  /** @type {Row[]} */
  const skipped = [];
  for (const c of cards) {
    const label = labels[c.fp];
    /** @type {DoneCheck[]} */
    let checks;
    if (label !== undefined) {
      const v = validateChecks(label);
      if (!v.ok) { skipped.push({ fp: c.fp, why: `label ${v.why}` }); continue; }
      checks = v.value;
    } else checks = assertedChecks(db, String(c.fp));
    if (!checks.length) continue;
    const needles = [c.external_ref, c.issue_ref, c.fp].filter((x) => typeof x === 'string');
    const commits = commitsNaming(root, head, String(c.created_at), needles);
    if (!commits?.length) { skipped.push({ fp: c.fp, why: commits ? 'no commit names it' : 'git cannot walk the history' }); continue; }
    const first = commits[commits.length - 1];
    const lastC = commits[0];
    const before = checks.map((k) => evalCheck(root, `${first.sha}^`, k));
    const after = checks.map((k) => evalCheck(root, lastC.sha, k));
    const hits = checks.map((_, i) => before[i].state === 'red' && after[i].state === 'green');
    checks.forEach((k, i) => { const t = (kinds[k.kind] ??= { n: 0, hits: 0 }); t.n++; if (hits[i]) t.hits++; });
    const hit = hits.every(Boolean);
    const rating = typeof c.rating === 'string' ? c.rating : 'unrated';
    const r = (byRating[rating] ??= { n: 0, hits: 0 });
    r.n++;
    if (hit) r.hits++;
    replayed.push(/** @type {Row} */ (clean({
      fp: c.fp, ref: c.external_ref ?? undefined, lens: c.lens, title: c.title, source: label !== undefined ? 'label' : 'store',
      parent: `${first.sha.slice(0, 7)}^`, fix: lastC.sha.slice(0, 7), contract_hit: hit,
      before: before.map(show), after: after.map(show), contract_before: contractOf(before), contract_after: contractOf(after),
    })));
  }
  const rate = (/** @type {{n: number, hits: number}} */ t) => ({ ...t, rate: t.n ? Math.round((t.hits / t.n) * 1000) / 1000 : undefined });
  const contractHit = Object.fromEntries(Object.entries(kinds).map(([k, t]) => [k, clean(rate(t))]));
  if (record) {
    db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(CALIBRATION_KEY, JSON.stringify({ at: now(), head, kinds }));
  }
  const cal = readCalibration(JSON.stringify({ kinds }));
  return /** @type {Row} */ (clean({
    head, replayed: replayed.length, contract_hit: contractHit,
    calibrated: Object.fromEntries(Object.entries(cal.kinds).map(([k, v]) => [k, v.calibrated])),
    by_rating: Object.fromEntries(Object.entries(byRating).map(([k, t]) => [k, clean(rate(t))])),
    cards: replayed, skipped: skipped.length ? skipped : undefined, recorded: record || undefined,
  }));
}

/** A check result in one short line for a report. @param {CheckResult} r */
const show = (r) => [r.kind, r.state, r.count !== undefined ? `count ${r.count}` : '', r.doc !== undefined ? `${r.doc} vs ${r.code}` : '', r.why ?? '']
  .filter(Boolean).join(' ');
