// @ts-check
// The fresh-context refuter (tiger scan-engine L2), shadow mode. verify proves a quote exists; it does not prove the
// quote shows the claim. A reader that never saw the agent's argument gets only the card's Claim and Falsified-if
// lines and each evidence row with the lines around it (`excerpt`), labels each row (supports, context, filler,
// contradicts) and returns a verdict (stands, refuted, cannot-tell) with one cited line. `refute` records it in the
// append-only `refutations` table. Nothing here changes a band, a score or a status: `quality` reports the accept
// rate by verdict, so the refuter is judged before it is ever allowed to act.
// An excerpt leaves out the title, rationale and the rest of the body, so the reader is not primed. Code and doc
// rows are read at the card's newest run head (or `--run`'s) with WINDOW lines on each side of where the quote was
// found; ticket, page and goal rows carry their quote and the fetched title. Read-only towards the repo.
import { DowserError, isOneOf } from './model.mjs';
import { fileAt, hasCommit } from './git.mjs';
import { findQuote } from './verify.mjs';
import { clean, getRun, now, requireRunning, tx } from './store.mjs';

/** @typedef {import('./store.mjs').Db} Db */
/** @typedef {Record<string, any>} Row */

export const WINDOW = 6;
export const REFUTER_LABELS = /** @type {const} */ (['supports', 'context', 'filler', 'contradicts']);
export const REFUTER_VERDICTS = /** @type {const} */ (['stands', 'refuted', 'cannot-tell']);
export const CITE_MAX = 300;

/**
 * The Claim and Falsified-if lines of a card's Evaluation section (absent when the card has none).
 * @param {string} body
 * @returns {{claim?: string, falsified_if?: string}}
 */
export function evaluationOf(body) {
  const ev = String(body).split(/^## Evaluation\s*$/m)[1] ?? '';
  const line = (/** @type {string} */ k) => ev.match(new RegExp(`^\\s*${k}:\\s*(.+)$`, 'mi'))?.[1].trim();
  return /** @type {any} */ (clean({ claim: line('Claim'), falsified_if: line('Falsified if') }));
}

/**
 * The excerpt one refuter reads for a card (see the header). Rows are numbered from 1 in evidence order (the newest
 * propose line's asserted rows).
 * @param {Db} db
 * @param {string} root
 * @param {string} fp
 * @param {{runId?: string, window?: number}} [o]
 */
export function excerptOf(db, root, fp, { runId, window = WINDOW } = {}) {
  const p = /** @type {Row | undefined} */ (db.prepare('SELECT fp, lens, kind, body, asserted_json, last_run_id FROM proposals WHERE fp = ?').get(fp));
  if (!p) throw new DowserError(`proposal ${fp} does not exist`, 2, { error: 'not-found', fp });
  const run = getRun(db, runId ?? String(p.last_run_id));
  const head = typeof run?.head_sha === 'string' && hasCommit(root, run.head_sha) ? run.head_sha : undefined;
  const asserted = /** @type {Row[]} */ (JSON.parse(String(p.asserted_json)));
  const byKey = db.prepare('SELECT type, ref, quote FROM evidence WHERE fp = ? AND type = ? AND key = ? ORDER BY id LIMIT 1');
  const cached = db.prepare('SELECT title FROM sources_cache WHERE type = ? AND ref = ? ORDER BY fetched_at DESC LIMIT 1');
  /** @type {Row[]} */
  const rows = [];
  for (const a of asserted) {
    const e = /** @type {Row | undefined} */ (byKey.get(fp, a.type, a.key));
    const n = rows.length + 1;
    if (!e) { rows.push({ n, type: a.type, ref: a.ref, missing: true }); continue; }
    if (e.type === 'code' || e.type === 'doc') {
      const f = findQuote(root, String(e.ref), String(e.quote ?? ''), { rev: head });
      const path = String(e.ref).replace(/[:#].*$/, '');
      const text = head ? fileAt(root, head, `./${path}`) : undefined;
      if (!f.found || f.line === undefined || text === undefined) { rows.push({ n, type: e.type, ref: e.ref, quote: e.quote, missing: true }); continue; }
      const all = text.split(/\r?\n/);
      const from = Math.max(1, f.line - window);
      const to = Math.min(all.length, f.line + window);
      const width = String(to).length;
      const lines = [];
      for (let i = from; i <= to; i++) lines.push(`${i === f.line ? '>' : ' '}${String(i).padStart(width)}| ${all[i - 1]}`);
      rows.push({ n, type: e.type, ref: `${path}:${f.line}`, lines: lines.join('\n') });
    } else {
      const title = /** @type {Row | undefined} */ (cached.get(e.type, String(e.ref).trim()))?.title;
      rows.push(/** @type {Row} */ (clean({ n, type: e.type, ref: e.ref, title: title ?? undefined, quote: e.quote ?? undefined })));
    }
  }
  return /** @type {Row} */ (clean({ fp, lens: p.lens, kind: p.kind, ...evaluationOf(String(p.body)), head: head ?? undefined, rows }));
}

/**
 * Validates one refuter answer: `{fp, verdict, rows: [{n, label}], cite?, model?}`; with `rowCount`, every row of the
 * excerpt must be labelled exactly once.
 * @param {unknown} v
 * @param {number} [rowCount]
 * @returns {{ok: true, value: {fp: string, verdict: string, rows: {n: number, label: string}[], cite?: string, model?: string}} | {ok: false, why: string}}
 */
export function validateRefutation(v, rowCount) {
  const no = (/** @type {string} */ why) => /** @type {{ok: false, why: string}} */ ({ ok: false, why });
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return no('not an object');
  const o = /** @type {Record<string, unknown>} */ (v);
  const extra = Object.keys(o).find((k) => !['fp', 'verdict', 'rows', 'cite', 'model'].includes(k));
  if (extra) return no(`unknown key ${extra}`);
  if (typeof o.fp !== 'string' || !/^[0-9a-f]{16}$/.test(o.fp)) return no('fp: 16 lowercase hex');
  if (!isOneOf(REFUTER_VERDICTS, o.verdict)) return no(`verdict: one of ${REFUTER_VERDICTS.join('|')}`);
  if (!Array.isArray(o.rows) || !o.rows.length) return no('rows: a non-empty array of {n, label}');
  const seen = new Set();
  for (const r of o.rows) {
    if (typeof r !== 'object' || r === null || !Number.isInteger(r.n) || r.n < 1 || !isOneOf(REFUTER_LABELS, r.label)) return no(`rows: each {n >= 1, label: ${REFUTER_LABELS.join('|')}}`);
    if (seen.has(r.n)) return no(`rows: row ${r.n} labelled twice`);
    seen.add(r.n);
  }
  if (rowCount !== undefined && (seen.size !== rowCount || [...seen].some((n) => n > rowCount))) return no(`rows: label each of the ${rowCount} excerpt rows once`);
  if (o.cite !== undefined && (typeof o.cite !== 'string' || o.cite.length > CITE_MAX)) return no(`cite: at most ${CITE_MAX} chars`);
  if (o.model !== undefined && (typeof o.model !== 'string' || !o.model.trim())) return no('model: a model id');
  return { ok: true, value: /** @type {any} */ ({ ...o, rows: /** @type {any[]} */ (o.rows).map((r) => ({ n: r.n, label: r.label })) }) };
}

/**
 * Records refuter answers for cards of a running run (append-only). Each answer is checked against the card's
 * current excerpt row count; a refused one is reported, the rest are written. Moves nothing.
 * @param {Db} db
 * @param {string} root
 * @param {string} runId
 * @param {unknown[]} answers
 * @param {string} by who ran the refuter (`skill:dowser-refuter`, a tool name)
 */
export function recordRefutations(db, root, runId, answers, by) {
  requireRunning(db, runId);
  /** @type {Row[]} */
  const recorded = [];
  /** @type {Row[]} */
  const refused = [];
  tx(db, () => {
    const ins = db.prepare('INSERT INTO refutations (fp, run_id, verdict, rows_json, cite, by, model, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    answers.forEach((a, i) => {
      const fp = typeof a === 'object' && a !== null ? /** @type {Row} */ (a).fp : undefined;
      const exists = typeof fp === 'string' && db.prepare('SELECT 1 FROM proposals WHERE fp = ?').get(fp) !== undefined;
      if (!exists) { refused.push({ index: i, why: `no proposal ${String(fp)}` }); return; }
      const v = validateRefutation(a, excerptOf(db, root, String(fp), { runId }).rows.length);
      if (!v.ok) { refused.push({ index: i, fp, why: v.why }); return; }
      ins.run(v.value.fp, runId, v.value.verdict, JSON.stringify(v.value.rows), v.value.cite ?? null, by, v.value.model ?? null, now());
      recorded.push({ fp: v.value.fp, verdict: v.value.verdict });
    });
  });
  return /** @type {Row} */ (clean({ run: runId, recorded: recorded.length, verdicts: recorded, refused: refused.length ? refused : undefined }));
}

/**
 * The newest refuter verdict of a card, when one was recorded.
 * @param {Db} db @param {string} fp
 * @returns {{verdict: string, rows: {n: number, label: string}[], cite?: string, by: string, model?: string, at: string} | undefined}
 */
export function refutationOf(db, fp) {
  const r = /** @type {Row | undefined} */ (db.prepare('SELECT verdict, rows_json, cite, by, model, at FROM refutations WHERE fp = ? ORDER BY id DESC LIMIT 1').get(fp));
  return r ? /** @type {any} */ (clean({ verdict: r.verdict, rows: JSON.parse(String(r.rows_json)), cite: r.cite, by: r.by, model: r.model, at: r.at })) : undefined;
}
