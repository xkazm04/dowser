// @ts-check
// Done checks (proof-carrying cards, tiger scan-engine L1). A card may carry at most CHECKS_MAX literal checks that
// say, in a form the store can evaluate with no model, what is true while the gap exists and what becomes true once
// it is closed:
//  - `exists {path, want?}`: the path is in the tree (`want: 'present'`, the default: an absence claim such as "no
//    SECURITY.md" is red while it is missing) or is not (`want: 'absent'`: a file that must go);
//  - `count {text, pathspecs?, before, after: {op, n}}`: the number of lines holding the fixed string `text`
//    (`git grep -F -c` at the commit, summed over files, limited to `pathspecs`). `before` is the count at the scanned
//    commit (a count that does not reproduce is a probe mismatch), `after` the predicate that holds once done;
//  - `agree {doc: {path, anchor}, code: {path, anchor}}`: the value token right after the literal `anchor` in each
//    file must be equal (doc = code). Each anchor must occur exactly once in its file, else the check is
//    unmeasured, never green.
// A check reads `red` (the gap is there), `green` (done) or `unmeasured`; a count strictly between `before` and its
// target reads `partial` (one site of two fixed). Reads go to git's object store at a commit (execFileSync with an
// argument array, never a shell, never the working tree), so a scan never writes the repo.
// The contract of a card: every check green -> `met`; every check red -> `not-met`; otherwise `partly-met`; any check
// unmeasured -> `unmeasured`. It maps onto delivery's states as met -> resolved, partly-met -> partly,
// not-met -> present, once the card's check kinds are calibrated (CALIBRATION_BAR, measured by `dowser done-replay`).
import { execFileSync } from 'node:child_process';
import { fileAt } from './git.mjs';

export const CHECK_KINDS = /** @type {const} */ (['exists', 'count', 'agree']);
export const CHECKS_MAX = 3;
export const COUNT_OPS = /** @type {const} */ (['==', '<=', '>=']);
export const TEXT_MAX = 200;
export const PATHSPECS_MAX = 8;
/** The bar a check kind clears before delivery reads its contract states: at least `n` replayed cards and a hit rate of `rate`. */
export const CALIBRATION_BAR = Object.freeze({ n: 10, rate: 0.8 });
/** The sync_state key the latest done-replay calibration is recorded under (`done-replay --record`). */
export const CALIBRATION_KEY = 'check_calibration';
/** Delivery's state for a contract state. */
export const DELIVERY_OF = Object.freeze({ met: 'resolved', 'partly-met': 'partly', 'not-met': 'present' });

/**
 * @typedef {{kind: 'exists', path: string, want?: 'present' | 'absent'}} ExistsCheck
 * @typedef {{kind: 'count', text: string, pathspecs?: string[], before: number, after: {op: '==' | '<=' | '>=', n: number}}} CountCheck
 * @typedef {{kind: 'agree', doc: {path: string, anchor: string}, code: {path: string, anchor: string}}} AgreeCheck
 * @typedef {ExistsCheck | CountCheck | AgreeCheck} DoneCheck
 * @typedef {{kind: string, state: 'red' | 'green' | 'partial' | 'unmeasured', why?: string, count?: number, mismatch?: true,
 *   doc?: string, code?: string, present?: boolean}} CheckResult
 * @typedef {'met' | 'partly-met' | 'not-met' | 'unmeasured'} Contract
 */

const obj = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (/** @type {unknown} */ v) => typeof v === 'string' && v.trim().length > 0 && v.length <= TEXT_MAX && !v.includes('\n');
/** A repo-relative path: forward slashes, no `..` segment, not absolute, no pathspec magic. */
const repoPath = (/** @type {unknown} */ v) => text(v) && !/^([/\\]|[A-Za-z]:|:)/.test(String(v)) && !String(v).split(/[\\/]/).includes('..');
const keysOnly = (/** @type {Record<string, unknown>} */ o, /** @type {string[]} */ allowed) => Object.keys(o).find((k) => !allowed.includes(k));

/**
 * Validates a card's `checks` list. Returns the list (unchanged) or why it is refused, naming the check.
 * @param {unknown} list
 * @returns {{ok: true, value: DoneCheck[]} | {ok: false, why: string}}
 */
export function validateChecks(list) {
  const no = (/** @type {string} */ why) => /** @type {{ok: false, why: string}} */ ({ ok: false, why });
  if (!Array.isArray(list) || list.length === 0) return no('checks:must be a non-empty array (omit the key for none)');
  if (list.length > CHECKS_MAX) return no(`checks:at most ${CHECKS_MAX} per card`);
  for (const [i, c] of list.entries()) {
    const at = `checks[${i}]`;
    if (!obj(c)) return no(`${at}:must be an object`);
    const o = /** @type {Record<string, unknown>} */ (c);
    if (!CHECK_KINDS.includes(/** @type {any} */ (o.kind))) return no(`${at}.kind:must be one of ${CHECK_KINDS.join('|')}`);
    if (o.kind === 'exists') {
      const extra = keysOnly(o, ['kind', 'path', 'want']);
      if (extra) return no(`${at}:unknown key ${extra}`);
      if (!repoPath(o.path)) return no(`${at}.path:a repo-relative path`);
      if (o.want !== undefined && o.want !== 'present' && o.want !== 'absent') return no(`${at}.want:present|absent`);
    } else if (o.kind === 'count') {
      const extra = keysOnly(o, ['kind', 'text', 'pathspecs', 'before', 'after']);
      if (extra) return no(`${at}:unknown key ${extra}`);
      if (!text(o.text)) return no(`${at}.text:a one-line literal of at most ${TEXT_MAX} chars`);
      if (o.pathspecs !== undefined && (!Array.isArray(o.pathspecs) || o.pathspecs.length > PATHSPECS_MAX || !o.pathspecs.every(repoPath))) {
        return no(`${at}.pathspecs:at most ${PATHSPECS_MAX} repo-relative paths`);
      }
      if (!Number.isInteger(o.before) || /** @type {number} */ (o.before) < 0) return no(`${at}.before:a count (integer >= 0)`);
      const a = /** @type {Record<string, unknown>} */ (o.after);
      if (!obj(a) || keysOnly(a, ['op', 'n']) || !COUNT_OPS.includes(/** @type {any} */ (a.op)) || !Number.isInteger(a.n) || /** @type {number} */ (a.n) < 0) {
        return no(`${at}.after:{op: ${COUNT_OPS.join('|')}, n: integer >= 0}`);
      }
      if (holds(/** @type {any} */ (a), /** @type {number} */ (o.before))) return no(`${at}.after:already holds for before ${o.before}, so the check could never be red`);
    } else {
      const extra = keysOnly(o, ['kind', 'doc', 'code']);
      if (extra) return no(`${at}:unknown key ${extra}`);
      for (const side of ['doc', 'code']) {
        const s = /** @type {Record<string, unknown>} */ (o[side]);
        if (!obj(s) || keysOnly(s, ['path', 'anchor']) || !repoPath(s.path) || !text(s.anchor)) return no(`${at}.${side}:{path, anchor} (a literal the value follows)`);
      }
    }
  }
  return { ok: true, value: /** @type {DoneCheck[]} */ (list) };
}

/** Whether `count` satisfies the `after` predicate. @param {{op: string, n: number}} after @param {number} count */
export const holds = (after, count) => (after.op === '==' ? count === after.n : after.op === '<=' ? count <= after.n : count >= after.n);

/**
 * The lines holding `needle` (fixed string) at `rev`, summed over files, limited to `pathspecs`; undefined when git
 * cannot answer. `git grep` exits 1 for no match, which is a count of 0.
 * @param {string} root @param {string} rev @param {string} needle @param {string[]} [pathspecs]
 * @returns {number | undefined}
 */
export function grepCount(root, rev, needle, pathspecs = []) {
  try {
    const out = execFileSync('git', ['-C', root, 'grep', '-F', '-c', '-e', needle, rev, '--', ...pathspecs], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 10000,
    });
    return out.split('\n').filter(Boolean).reduce((n, l) => n + (Number(l.slice(l.lastIndexOf(':') + 1)) || 0), 0);
  } catch (e) {
    return /** @type {{status?: number}} */ (e).status === 1 ? 0 : undefined;
  }
}

/**
 * The value token right after the one occurrence of `anchor` in `body`: the first run of letters, digits, `.`, `_`
 * or `-` after optional spaces and quotes. Undefined when the anchor is missing, occurs more than once, or no token
 * follows it.
 * @param {string} body @param {string} anchor
 * @returns {{value?: string, why?: string}}
 */
export function valueAfter(body, anchor) {
  const at = body.indexOf(anchor);
  if (at < 0) return { why: 'anchor-not-found' };
  if (body.indexOf(anchor, at + 1) >= 0) return { why: 'anchor-not-unique' };
  const m = body.slice(at + anchor.length).match(/^[\s'"`]*([A-Za-z0-9._-]+)/);
  return m ? { value: m[1] } : { why: 'no-value' };
}

/**
 * Evaluates one check at commit `rev`.
 * @param {string} root @param {string} rev @param {DoneCheck} c
 * @returns {CheckResult}
 */
export function evalCheck(root, rev, c) {
  if (c.kind === 'exists') {
    const present = fileAt(root, rev, `./${c.path}`) !== undefined;
    const done = (c.want ?? 'present') === 'present' ? present : !present;
    return { kind: c.kind, state: done ? 'green' : 'red', present };
  }
  if (c.kind === 'count') {
    const count = grepCount(root, rev, c.text, c.pathspecs);
    if (count === undefined) return { kind: c.kind, state: 'unmeasured', why: 'git-grep-failed' };
    const toward = c.after.op === '>=' ? count > c.before : count < c.before;
    const state = holds(c.after, count) ? 'green' : count !== c.before && toward ? 'partial' : 'red';
    return /** @type {CheckResult} */ ({ kind: c.kind, state, count, ...(count !== c.before ? { mismatch: true } : {}) });
  }
  const doc = fileAt(root, rev, `./${c.doc.path}`);
  const code = fileAt(root, rev, `./${c.code.path}`);
  if (doc === undefined || code === undefined) return { kind: c.kind, state: 'unmeasured', why: doc === undefined ? 'doc-missing' : 'code-missing' };
  const d = valueAfter(doc, c.doc.anchor);
  const k = valueAfter(code, c.code.anchor);
  if (d.value === undefined || k.value === undefined) return { kind: c.kind, state: 'unmeasured', why: `${d.value === undefined ? 'doc' : 'code'}:${d.why ?? k.why}` };
  return { kind: c.kind, state: d.value === k.value ? 'green' : 'red', doc: d.value, code: k.value };
}

/**
 * A card's contract state from its check results.
 * @param {CheckResult[]} results
 * @returns {Contract | undefined} undefined for a card with no checks
 */
export function contractOf(results) {
  if (!results.length) return undefined;
  if (results.some((r) => r.state === 'unmeasured')) return 'unmeasured';
  if (results.every((r) => r.state === 'green')) return 'met';
  if (results.every((r) => r.state === 'red')) return 'not-met';
  return 'partly-met';
}

/**
 * Why a check cannot stand at the scan, or undefined when it is a valid red check: a count whose `before` does not
 * reproduce (`probe-mismatch`), an unmeasured check (`probe-mismatch`, with the reason), or one already green or
 * partial at the scanned commit (`check-not-red`: the card's own done condition already holds).
 * @param {CheckResult} r
 * @returns {string | undefined}
 */
export function notRedAtScan(r) {
  if (r.state === 'unmeasured') return `probe-mismatch (${r.why})`;
  if (r.mismatch) return `probe-mismatch (count ${r.count})`;
  if (r.state !== 'red') return 'check-not-red';
  return undefined;
}

/**
 * The calibration read back from its sync_state record: per check kind {n, hits, rate?} and whether it clears the bar.
 * @param {string | undefined} raw the stored JSON
 * @returns {{at?: string, head?: string, kinds: Record<string, {n: number, hits: number, rate?: number, calibrated: boolean}>}}
 */
export function readCalibration(raw) {
  /** @type {any} */
  let doc = {};
  try { doc = raw ? JSON.parse(raw) : {}; } catch { doc = {}; }
  /** @type {Record<string, {n: number, hits: number, rate?: number, calibrated: boolean}>} */
  const kinds = {};
  for (const k of CHECK_KINDS) {
    const v = doc?.kinds?.[k];
    if (!v || !Number.isInteger(v.n)) continue;
    const rate = v.n > 0 ? Math.round((v.hits / v.n) * 1000) / 1000 : undefined;
    kinds[k] = { n: v.n, hits: v.hits, ...(rate !== undefined ? { rate } : {}), calibrated: v.n >= CALIBRATION_BAR.n && (rate ?? 0) >= CALIBRATION_BAR.rate };
  }
  return { ...(typeof doc?.at === 'string' ? { at: doc.at } : {}), ...(typeof doc?.head === 'string' ? { head: doc.head } : {}), kinds };
}
