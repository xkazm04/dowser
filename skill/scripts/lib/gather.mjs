// @ts-check
// Gather steps as declared, tested code (tiger scan-engine S2). Each lens pack's mechanical population steps (the
// UI-error grep, the accessibility grep, the doc inventory, the 120-day churn, the secret and risky-pattern greps)
// live in `lenses/<lens>.gather.json` as a closed list of primitives, and `dowser gather --run --lens` runs them at the
// run's head commit with execFile (an argument array, never a shell: no quoting or escaping bug class). The agent
// reads the ledger, then reads code and runs its own commands as before: the declared steps are a floor.
//
// Primitives (`kind`), every other key refused:
//  - git-grep     {id, kind, pattern, flags?: subset of -i -F -E -w -I, pathspecs?}: `git grep -n <flags> -e <pattern> <rev> -- <pathspecs>`.
//  - git-ls-files {id, kind, pathspecs}: the non-empty files of the head tree matching the pathspecs, `:!` excludes
//    included (`git grep -l -e '' <rev> -- <pathspecs>`: ls-tree takes no pathspec magic).
//  - git-log-files {id, kind, since_days, pathspecs?, diff_filter?}: every file changed in the window before the head
//    commit's date, with its commit count, most changed first (no cut). `diff_filter` passes git's --diff-filter (e.g. D).
// The ledger records per step `ok` (hits), `empty` (none: git grep's exit 1 included) or `error` (any other exit,
// with git's message), the hit count, the distinct files and the first SAMPLE_MAX hits. It is cached on the run as a
// `sources_cache` row of type `gather` (ref `<lens>.<step>`). A step that errors makes the lens `partial` (the output
// says so with the reasons), never "0 hits". Read-only towards the repo.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DowserError, LENSES, isOneOf } from './model.mjs';
import { commitDate, hasCommit } from './git.mjs';
import { now, requireRunning } from './store.mjs';

/** @typedef {import('./store.mjs').Db} Db */
/**
 * @typedef {{id: string, kind: 'git-grep', pattern: string, flags?: string[], pathspecs?: string[]}
 *   | {id: string, kind: 'git-ls-files', pathspecs: string[]}
 *   | {id: string, kind: 'git-log-files', since_days: number, pathspecs?: string[], diff_filter?: string}} Step
 * @typedef {{id: string, status: 'ok' | 'empty' | 'error', hits: number, files: string[], sample: string[], error?: string}} StepResult
 */

const LENS_DIR = fileURLToPath(new URL('../../lenses/', import.meta.url));
const GREP_FLAGS = ['-i', '-F', '-E', '-w', '-I'];
const KEYS = { 'git-grep': ['id', 'kind', 'pattern', 'flags', 'pathspecs'], 'git-ls-files': ['id', 'kind', 'pathspecs'], 'git-log-files': ['id', 'kind', 'since_days', 'pathspecs', 'diff_filter'] };
/** Hits kept per step in the ledger; `hits` and `files` count all of them. */
export const SAMPLE_MAX = 40;
/** The sources_cache type of a ledger row. */
export const GATHER_TYPE = 'gather';

const strs = (/** @type {unknown} */ v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0);

/**
 * Validates a gather file's steps (the closed primitives above); the first problem names the step.
 * @param {unknown} doc
 * @returns {Step[]}
 */
export function parseSteps(doc) {
  const steps = doc && typeof doc === 'object' ? /** @type {any} */ (doc).steps : undefined;
  if (!Array.isArray(steps) || steps.length === 0) throw new DowserError('gather file: steps is a non-empty array', 2);
  const ids = new Set();
  steps.forEach((s, i) => {
    const at = `gather step ${i} (${s?.id ?? '?'})`;
    if (!s || typeof s !== 'object' || !Object.hasOwn(KEYS, s.kind)) throw new DowserError(`${at}: kind is one of ${Object.keys(KEYS).join('|')}`, 2);
    const extra = Object.keys(s).find((k) => !(/** @type {Record<string, string[]>} */ (KEYS))[s.kind].includes(k));
    if (extra) throw new DowserError(`${at}: unknown key ${extra}`, 2);
    if (typeof s.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(s.id) || ids.has(s.id)) throw new DowserError(`${at}: id is a unique lowercase slug`, 2);
    ids.add(s.id);
    if (s.pathspecs !== undefined && !strs(s.pathspecs)) throw new DowserError(`${at}: pathspecs is a list of strings`, 2);
    if (s.kind === 'git-grep') {
      if (typeof s.pattern !== 'string' || !s.pattern) throw new DowserError(`${at}: pattern is required`, 2);
      if (s.flags !== undefined && (!strs(s.flags) || s.flags.some((/** @type {string} */ f) => !GREP_FLAGS.includes(f)))) throw new DowserError(`${at}: flags are among ${GREP_FLAGS.join(' ')}`, 2);
    }
    if (s.kind === 'git-ls-files' && !strs(s.pathspecs)) throw new DowserError(`${at}: pathspecs is required`, 2);
    if (s.kind === 'git-log-files') {
      if (!Number.isInteger(s.since_days) || s.since_days < 1) throw new DowserError(`${at}: since_days is a positive integer`, 2);
      if (s.diff_filter !== undefined && !/^[ACDMRTUXB]+$/.test(String(s.diff_filter))) throw new DowserError(`${at}: diff_filter is git's letters (ACDMRT...)`, 2);
    }
  });
  return /** @type {Step[]} */ (steps);
}

/**
 * The declared steps of a lens (`lenses/<lens>.gather.json`), or undefined when the pack declares none.
 * @param {string} lens
 * @param {string} [dir]
 * @returns {Step[] | undefined}
 */
export function stepsOf(lens, dir = LENS_DIR) {
  if (!isOneOf(LENSES, lens)) throw new DowserError(`unknown lens ${JSON.stringify(lens)}`, 2);
  /** @type {string} */
  let text;
  try { text = readFileSync(join(dir, `${lens}.gather.json`), 'utf8'); } catch { return undefined; }
  try { return parseSteps(JSON.parse(text)); } catch (e) {
    throw e instanceof DowserError ? new DowserError(`lenses/${lens}.gather.json: ${e.message}`, 2) : new DowserError(`lenses/${lens}.gather.json is not JSON`, 2);
  }
}

/**
 * Runs git; a non-zero exit is returned, never thrown.
 * @param {string} root @param {string[]} args
 * @returns {{code: number, out: string, err: string}}
 */
function run(root, args) {
  try {
    return { code: 0, out: execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 30000 }), err: '' };
  } catch (e) {
    const x = /** @type {any} */ (e);
    return { code: typeof x.status === 'number' ? x.status : 1, out: String(x.stdout ?? ''), err: String(x.stderr ?? x.message ?? '').trim() };
  }
}

/** @param {string} out */
const lines = (out) => out.split(/\r?\n/).filter(Boolean);

/**
 * Runs one step at `rev` (a commit git can read) in `root`. Pure towards the store.
 * @param {string} root
 * @param {string} rev
 * @param {Step} s
 * @returns {StepResult}
 */
export function runStep(root, rev, s) {
  /** @type {string[]} */
  let hits = [];
  /** @type {string[]} */
  let files = [];
  if (s.kind === 'git-grep') {
    const r = run(root, ['grep', '-n', ...(s.flags ?? []), '-e', s.pattern, rev, '--', ...(s.pathspecs ?? [])]);
    if (r.code === 1 && !r.err) return { id: s.id, status: 'empty', hits: 0, files: [], sample: [] };
    if (r.code !== 0) return { id: s.id, status: 'error', hits: 0, files: [], sample: [], error: `git grep exited ${r.code}: ${r.err.split('\n')[0]}` };
    // `<rev>:<path>:<line>:<text>` -> `<path>:<line>:<text>`
    hits = lines(r.out).map((l) => (l.startsWith(`${rev}:`) ? l.slice(rev.length + 1) : l));
    files = [...new Set(hits.map((h) => h.slice(0, h.indexOf(':'))))];
  } else if (s.kind === 'git-ls-files') {
    // ls-tree takes no pathspec magic (`:!` excludes); git grep -l with an empty pattern lists every non-empty file
    const r = run(root, ['grep', '-l', '-e', '', rev, '--', ...s.pathspecs]);
    if (r.code === 1 && !r.err) return { id: s.id, status: 'empty', hits: 0, files: [], sample: [] };
    if (r.code !== 0) return { id: s.id, status: 'error', hits: 0, files: [], sample: [], error: `git grep -l exited ${r.code}: ${r.err.split(String.fromCharCode(10))[0]}` };
    hits = lines(r.out).map((l) => (l.startsWith(`${rev}:`) ? l.slice(rev.length + 1) : l));
    files = hits;
  } else {
    const at = commitDate(root, rev);
    if (!at) return { id: s.id, status: 'error', hits: 0, files: [], sample: [], error: `no commit date for ${rev}` };
    const since = new Date(Date.parse(at) - s.since_days * 86400000).toISOString();
    const r = run(root, ['log', `--since=${since}`, '--name-only', '--format=', ...(s.diff_filter ? [`--diff-filter=${s.diff_filter}`] : []), rev, '--', ...(s.pathspecs ?? [])]);
    if (r.code !== 0) return { id: s.id, status: 'error', hits: 0, files: [], sample: [], error: `git log exited ${r.code}: ${r.err.split('\n')[0]}` };
    /** @type {Map<string, number>} */
    const n = new Map();
    for (const f of lines(r.out)) n.set(f, (n.get(f) ?? 0) + 1);
    const ranked = [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    hits = ranked.map(([f, c]) => `${c} ${f}`);
    files = ranked.map(([f]) => f);
  }
  return { id: s.id, status: hits.length ? 'ok' : 'empty', hits: hits.length, files, sample: hits.slice(0, SAMPLE_MAX) };
}

/**
 * `dowser gather --run --lens`: runs the lens's declared steps at the run's head commit, caches each step's ledger
 * row on the run (replacing an earlier gather of the same lens in this run) and returns the ledger.
 * @param {Db} db
 * @param {string} root
 * @param {string} runId
 * @param {string} lens
 * @param {{dir?: string}} [o]
 * @returns {{run: string, lens: string, rev?: string, state: 'ran' | 'partial' | 'skipped', reason?: string, steps: StepResult[]}}
 */
export function gather(db, root, runId, lens, o = {}) {
  const r = requireRunning(db, runId);
  const steps = stepsOf(lens, o.dir);
  if (!steps) return { run: runId, lens, state: 'skipped', reason: `lenses/${lens}.gather.json declares no steps`, steps: [] };
  const rev = typeof r.head_sha === 'string' && hasCommit(root, r.head_sha) ? r.head_sha : undefined;
  if (!rev) return { run: runId, lens, state: 'skipped', reason: 'the run has no head commit git can read: the declared steps run at the scanned commit only', steps: [] };
  const results = steps.map((s) => runStep(root, rev, s));
  const at = now();
  db.prepare('DELETE FROM sources_cache WHERE run_id = ? AND type = ? AND ref LIKE ?').run(runId, GATHER_TYPE, `${lens}.%`);
  const ins = db.prepare('INSERT INTO sources_cache (run_id, type, ref, title, body, fetched_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const x of results) ins.run(runId, GATHER_TYPE, `${lens}.${x.id}`, x.status, JSON.stringify(x), at);
  const errors = results.filter((x) => x.status === 'error');
  return {
    run: runId, lens, rev,
    state: errors.length ? 'partial' : 'ran',
    ...(errors.length ? { reason: errors.map((x) => `${x.id}: ${x.error}`).join('; ') } : {}),
    steps: results,
  };
}
