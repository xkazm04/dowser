// @ts-check
// The check's rows: runs, their tickets and their event stream. No transactions exist (ports.mjs), so:
//  - one live run per site rests on the PRIMARY KEY of audit_runs: ids are consecutive, and of two starts that both saw
//    "nothing is running" only one can insert the next id;
//  - every status move is a compare-and-set on the status it leaves;
//  - an event's (run_id, seq) is its key, and one writer per run numbers them, so the stream has no gaps.
import { DuplicateKey, isObj, num, omitAbsent, sqlv } from '../util.mjs';
import { insertMany } from '../store.mjs';
import { logLine } from '../observe.mjs';
import { checkError } from './errors.mjs';
import { repoUrlOf } from './archive.mjs';
import { BODY_SHOWN } from './prompt.mjs';
import { claimOf } from './text.mjs';
import { LIMITS, PRICE, VERDICTS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 * @typedef {import('./types.mjs').Run} Run
 * @typedef {import('./types.mjs').Item} Item
 * @typedef {import('./types.mjs').Gap} Gap
 * @typedef {import('./types.mjs').Counts} Counts
 * @typedef {import('./types.mjs').Ticket} Ticket
 * @typedef {import('./types.mjs').EventData} EventData
 * @typedef {import('./types.mjs').AuditEvent} AuditEvent
 */

/** A live run that has not stamped `beat_at` for this long is dead: its consumer is gone. */
export const STALL_MS = 2 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const ID_PREFIX = 'check-';
/** Rows of audit_items from this `ord` on are not tickets: they hold the claim on a gap a person made an issue of (apply.mjs). */
export const GAP_ORD = 1000;

/** @param {unknown} s @returns {any} */
const parsed = (s) => { if (typeof s !== 'string' || !s) return undefined; try { return JSON.parse(s); } catch { return undefined; } };

/** @param {number} input @param {number} output @returns {import('./types.mjs').CheckUsage} */
export const usageOf = (input, output) => ({ input, output, cost_usd: Math.round(input * PRICE.input + output * PRICE.output) / 1e6 });

/** @returns {Counts} */
export const noCounts = () => ({ built: 0, contradicted: 0, real: 0, unclear: 0 });

/** @param {Row} r @returns {Run} */
export function toRun(r) {
  const end = r.finished_at ? Date.parse(r.finished_at) - Date.parse(r.started_at) : undefined;
  const error = parsed(r.error_json);
  return omitAbsent({
    id: String(r.id), source: r.source, jira_project: r.jira_project, repo: r.repo, repo_url: repoUrlOf(r.repo), head_sha: r.head_sha, status: r.status,
    started_at: r.started_at, finished_at: r.finished_at, tickets: Number(r.tickets), counts: parsed(r.counts_json), usage: parsed(r.usage_json),
    ms: end !== undefined && end >= 0 ? end : undefined, error: isObj(error) ? { code: String(error.code), message: String(error.message) } : undefined,
  });
}

/** @param {Row} r @returns {Item} */
export function toItem(r) {
  const quotes = parsed(r.quotes_json);
  const applied = r.applied_at && r.applied_as && r.applied_as !== 'posting' ? omitAbsent({ as: r.applied_as, at: r.applied_at, issue_key: r.applied_issue }) : undefined;
  return omitAbsent({
    key: r.ticket_key, title: r.title, body: r.body ? (r.body.length > BODY_SHOWN ? `${r.body.slice(0, BODY_SHOWN)}…` : r.body) : undefined, url: r.url, verdict: r.verdict, confidence: r.confidence, headline: claimOf(r.verdict, r.headline),
    quotes: Array.isArray(quotes) && quotes.length ? quotes : undefined, struck: num(r.struck), applied,
  });
}

/** @param {Row} r @returns {Gap[]} */
export const gapsOf = (r) => { const g = parsed(r.gaps_json); return Array.isArray(g) ? g : []; };

// ------------------------------------------------------------------------------------------------- reading

/** @param {Deps} d @param {string} id @returns {Promise<Row | undefined>} */
export async function runRow(d, id) {
  const row = (await d.db.query('SELECT * FROM audit_runs WHERE id = ?', [id]))[0];
  if (!row) return undefined;
  return (await buryIfDead(d, row)) ? (await d.db.query('SELECT * FROM audit_runs WHERE id = ?', [id]))[0] : row;
}

/** The site's live run, once dead ones are marked failed. @param {Deps} d @returns {Promise<Row | undefined>} */
export async function liveRow(d) {
  for (const row of await d.db.query("SELECT * FROM audit_runs WHERE status IN ('queued', 'running') ORDER BY started_at DESC LIMIT 20")) {
    if (!(await buryIfDead(d, row))) return row;
  }
  return undefined;
}

/** @param {Deps} d @param {string} runId @returns {Promise<Row[]>} */
export const itemRows = (d, runId) => d.db.query('SELECT * FROM audit_items WHERE run_id = ? AND ord < ? ORDER BY ord', [runId, GAP_ORD]);

/**
 * Marks a live run whose beat stopped as failed (`stalled`), and closes its stream with `run.failed` so a page that polls it stops.
 * @param {Deps} d @param {Row} row @returns {Promise<boolean>} true when the run is over (by this call or another)
 */
async function buryIfDead(d, row) {
  if (row.status !== 'queued' && row.status !== 'running') return false;
  const seen = row.beat_at ?? row.started_at;
  if (d.now().getTime() - Date.parse(seen) <= STALL_MS) return false;
  return failRun(d, row, 'stalled', 'The check stopped answering and was ended. Start it again');
}

/**
 * Ends a live run as failed, from outside its consumer. @param {Deps} d @param {Row} row as read
 * @param {import('./errors.mjs').CheckCode} code @param {string} message @returns {Promise<boolean>} false when the run moved on meanwhile
 */
export async function failRun(d, row, code, message) {
  const at = d.now().toISOString();
  const r = await d.db.exec(
    `UPDATE audit_runs SET status = 'failed', finished_at = ?, error_json = ? WHERE id = ? AND status = ? AND ${row.beat_at ? 'beat_at = ?' : 'beat_at IS NULL'}`,
    [at, JSON.stringify({ code, message }), row.id, row.status, ...(row.beat_at ? [row.beat_at] : [])],
  );
  if (r.affectedRows !== 1) return false;
  for (let i = 0; i < 5; i++) {
    const seq = Number((await d.db.query('SELECT MAX(seq) AS n FROM audit_events WHERE run_id = ?', [row.id]))[0]?.n ?? 0) + 1;
    try {
      await d.db.exec('INSERT INTO audit_events (run_id, seq, at_ms, type, data_json) VALUES (?, ?, ?, ?, ?)',
        [row.id, seq, Math.max(0, Date.parse(at) - Date.parse(row.started_at)), 'run.failed', JSON.stringify({ code, message })]);
      break;
    } catch (e) { if (!(e instanceof DuplicateKey)) throw e; } // the dying consumer wrote once more: take the next number
  }
  return true;
}

/** What a run that never reached the model counts: it held the site's one place and cost a download. */
const NO_MODEL_RUN = 1 / 5;

/**
 * The hour's allowance. A full run counts as one, a one-ticket check as 1/LIMITS.tickets of one, which is what it costs, and a
 * run that never reached the model as NO_MODEL_RUN, so no start is free.
 * @param {Deps} d @returns {Promise<string | undefined>} when the next run fits again, or undefined when one fits now
 */
export async function siteLimit(d) {
  const now = d.now().getTime();
  const rows = await d.db.query('SELECT started_at, tickets, usage_json FROM audit_runs WHERE started_at > ? ORDER BY started_at DESC LIMIT 500', [new Date(now - HOUR).toISOString()]);
  let used = 0;
  for (const r of rows) {
    used += !r.usage_json ? NO_MODEL_RUN : Number(r.tickets) > 1 ? 1 : 1 / LIMITS.tickets;
    // newest first: once this one leaves the window, less than the limit is left
    if (used >= LIMITS.runsPerHour - 1e-9) return new Date(Date.parse(r.started_at) + HOUR).toISOString();
  }
  return undefined;
}

/** One person's starts in the last hour. @param {Deps} d @param {string} startedBy @returns {Promise<string | undefined>} when they may start again, or undefined when they may now */
export async function personLimit(d, startedBy) {
  const rows = await d.db.query(`SELECT started_at FROM audit_runs WHERE started_by = ? AND started_at > ? ORDER BY started_at DESC LIMIT ${LIMITS.startsPerPerson}`, [startedBy, new Date(d.now().getTime() - HOUR).toISOString()]);
  return rows.length < LIMITS.startsPerPerson ? undefined : new Date(Date.parse(rows[rows.length - 1].started_at) + HOUR).toISOString();
}

/** The next full UTC hour. @param {Date} now */
export const nextHour = (now) => new Date((Math.floor(now.getTime() / HOUR) + 1) * HOUR).toISOString();

/** Whether the model's hourly quota ended a run in this UTC hour. @param {Deps} d @returns {Promise<boolean>} */
export async function quotaSpent(d) {
  const from = new Date(Math.floor(d.now().getTime() / HOUR) * HOUR).toISOString();
  const rows = await d.db.query('SELECT error_json FROM audit_runs WHERE finished_at >= ? AND error_json IS NOT NULL LIMIT 100', [from]);
  return rows.some((r) => parsed(r.error_json)?.code === 'quota');
}

// ------------------------------------------------------------------------------------------------- starting

/**
 * Inserts a queued run and its tickets. `id` and `ref` are for callers that keep their own books (the bench): `ref` pins the
 * commit the run reads. `trusted`: the run may speak to other people (readers.mjs). `gapsTo`: the inbox its gaps go to. A
 * taken id throws DuplicateKey.
 * @param {Deps} d
 * @param {{id: string, source: 'jira' | 'github', repo: string, startedBy: string, tickets: Ticket[], jiraProject?: string, ref?: string, trusted?: boolean, gapsTo?: string}} r
 */
export async function insertRun(d, r) {
  const at = d.now().toISOString();
  await d.db.exec('INSERT INTO audit_runs (id, source, jira_project, repo, head_sha, status, started_by, started_at, tickets, trusted, gaps_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [r.id, r.source, sqlv(r.jiraProject), r.repo, sqlv(r.ref), 'queued', r.startedBy, at, r.tickets.length, r.trusted ? 1 : null, sqlv(r.gapsTo)]);
  try {
    await insertMany(d.db, 'audit_items', ['run_id', 'ticket_key', 'ord', 'title', 'body', 'url'], r.tickets.map((t, i) => [r.id, t.key, i, t.title, sqlv(t.body), sqlv(t.url)]));
  } catch (e) {
    await failRun(d, { id: r.id, status: 'queued', started_at: at }, 'unavailable', 'The tickets could not be stored; start the check again');
    throw e;
  }
}

/**
 * Starts a run under the site's limits and hands it to the queue.
 * @param {Deps} d @param {{source: 'jira' | 'github', repo: string, startedBy: string, tickets: Ticket[], jiraProject?: string, ref?: string, trusted?: boolean, gapsTo?: string}} r
 * @returns {Promise<string>} the run id
 */
export async function startRun(d, r) {
  if (!d.checkQueue || !d.model || !d.repo) throw checkError('unavailable', 'The backlog check cannot run here');
  // The last id is read BEFORE the live check: a start that slips in between then takes the id this one would insert.
  const last = (await d.db.query(`SELECT MAX(id) AS id FROM audit_runs WHERE id LIKE '${ID_PREFIX}%'`))[0]?.id;
  if (await liveRow(d)) throw checkError('busy', 'Another check is running on this site; wait until it is done');
  if (await quotaSpent(d)) throw checkError('quota', 'The live check has used this hour’s model budget; it is back at the next full hour');
  if (await siteLimit(d)) throw checkError('site-limit', 'This site has used its checks for this hour; try again later');
  if (await personLimit(d, r.startedBy)) throw checkError('site-limit', `You have started ${LIMITS.startsPerPerson} checks in the last hour, the most one person may; try again later`);
  const id = `${ID_PREFIX}${String(Number(String(last ?? '').slice(ID_PREFIX.length) || 0) + 1).padStart(8, '0')}`;
  try { await insertRun(d, { id, ...r }); } catch (e) {
    if (e instanceof DuplicateKey) throw checkError('busy', 'Another check just started on this site; wait until it is done');
    throw e;
  }
  try { await d.checkQueue.push({ runId: id }); } catch (e) {
    logLine(d, { dowser: 'warn', what: 'check-not-queued', error: String(/** @type {any} */ (e)?.name ?? typeof e) });
    await failRun(d, { id, status: 'queued', started_at: d.now().toISOString() }, 'unavailable', 'The check could not be started; try again');
    throw checkError('unavailable', 'The check could not be started; try again');
  }
  await prune(d);
  return id;
}

/** Old runs removed by one start: each start adds one, so a few are enough to keep up. */
const PRUNED_PER_START = 5;

/**
 * Removes the oldest runs past LIMITS.runsKept: events first, then tickets, then the run, so one that stops halfway is found
 * again. The run that set a project's repository stays: otherwise enough small checks could make a project forget it.
 * Never fails a start.
 * @param {Deps} d
 */
async function prune(d) {
  try {
    const old = await d.db.query(`SELECT id, status FROM audit_runs ORDER BY started_at DESC, id DESC LIMIT 100 OFFSET ${LIMITS.runsKept}`);
    if (!old.length) return;
    const keep = new Set((await d.db.query("SELECT MAX(id) AS id FROM audit_runs WHERE trusted = 1 AND head_sha IS NOT NULL GROUP BY jira_project")).map((r) => String(r.id)));
    const gone = old.filter((r) => (r.status === 'done' || r.status === 'failed') && !keep.has(String(r.id))).slice(-PRUNED_PER_START);
    for (const { id } of gone) {
      await d.db.exec('DELETE FROM audit_events WHERE run_id = ?', [id]);
      await d.db.exec('DELETE FROM audit_items WHERE run_id = ?', [id]);
      await d.db.exec('DELETE FROM audit_runs WHERE id = ?', [id]);
    }
  } catch (e) { logLine(d, { dowser: 'warn', what: 'check-runs-not-pruned', error: String(/** @type {any} */ (e)?.name ?? typeof e) }); }
}

// ------------------------------------------------------------------------------------------------- the stream

const FLUSH_MS = 400;
const BEAT_MS = 10_000;
const BATCH_BYTES = 400 * 1024;

/**
 * The one writer of a run's events. `emit` never waits; rows go out in batches at most every FLUSH_MS, each with a new beat
 * and the usage so far. When the run was ended from outside (stalled), `lost` turns true and nothing more is written.
 */
export class RunLog {
  /** @param {Deps} d @param {Row} row the claimed run @param {() => import('./types.mjs').CheckUsage | undefined} usage */
  constructor(d, row, usage) {
    this.d = d;
    this.id = String(row.id);
    this.t0 = Date.parse(row.started_at);
    this.usage = usage;
    this.seq = 0;
    this.at = 0;
    this.lost = false;
    this.failures = 0;
    this.beatAt = 0;
    /** @type {{seq: number, at: number, type: string, json: string}[]} */
    this.queue = [];
    /** @type {Promise<void>} */
    this.tail = Promise.resolve();
    this.timer = setInterval(() => { if (this.queue.length || Date.now() - this.beatAt > BEAT_MS) void this.flush(); }, FLUSH_MS);
  }

  /** @template {keyof EventData} K @param {K} type @param {EventData[K]} data */
  emit(type, data) {
    this.at = Math.max(this.at, this.d.now().getTime() - this.t0, 0);
    this.queue.push({ seq: ++this.seq, at: this.at, type, json: JSON.stringify(data) });
  }

  /** Writes what is queued. @returns {Promise<void>} */
  flush() {
    this.tail = this.tail.then(() => this.write());
    return this.tail;
  }

  async write() {
    do {
      if (this.lost) { this.queue.length = 0; return; }
      const batch = [];
      for (let bytes = 0; this.queue.length && batch.length < 200 && (!batch.length || bytes + this.queue[0].json.length < BATCH_BYTES);) {
        const e = /** @type {typeof this.queue[number]} */ (this.queue.shift());
        bytes += e.json.length;
        batch.push(e);
      }
      try {
        if (batch.length) await this.insert(batch);
        await this.beat();
        this.failures = 0;
      } catch (e) {
        this.queue.unshift(...batch);
        if (++this.failures >= 5) { this.lost = true; logLine(this.d, { dowser: 'warn', what: 'check-events-not-stored', error: String(/** @type {any} */ (e)?.name ?? typeof e) }); }
        return; // the next tick tries again
      }
    } while (this.queue.length);
  }

  /** @param {{seq: number, at: number, type: string, json: string}[]} batch */
  async insert(batch) {
    const rows = batch.map((e) => [this.id, e.seq, e.at, e.type, e.json]);
    const sql = 'INSERT INTO audit_events (run_id, seq, at_ms, type, data_json) VALUES ';
    try { await this.d.db.exec(sql + rows.map(() => '(?, ?, ?, ?, ?)').join(', '), rows.flat()); } catch (e) {
      if (!(e instanceof DuplicateKey)) throw e;
      // Either an earlier try landed although its answer was lost, or the run was ended from outside.
      if (!(await this.mine())) return;
      for (const r of rows) try { await this.d.db.exec(`${sql}(?, ?, ?, ?, ?)`, r); } catch (x) { if (!(x instanceof DuplicateKey)) throw x; }
    }
  }

  async mine() {
    const s = (await this.d.db.query('SELECT status FROM audit_runs WHERE id = ?', [this.id]))[0]?.status;
    if (s !== 'running') this.lost = true;
    return !this.lost;
  }

  async beat() {
    this.beatAt = Date.now();
    const u = this.usage();
    const r = await this.d.db.exec("UPDATE audit_runs SET beat_at = ?, usage_json = ? WHERE id = ? AND status = 'running'", [this.d.now().toISOString(), u ? JSON.stringify(u) : null, this.id]);
    if (r.affectedRows !== 1) await this.mine();
  }

  /**
   * Writes the rest and ends the run. The stream is whole before the status moves, so a reader that sees the end can have every event.
   * @param {'done' | 'failed'} status @param {{counts?: Counts, gaps?: Gap[], error?: {code: string, message: string}}} o
   */
  async end(status, o) {
    clearInterval(this.timer);
    for (let i = 0; i < 5; i++) {
      await this.flush();
      if (!this.queue.length || this.lost) break;
      await new Promise((r) => setTimeout(r, FLUSH_MS));
    }
    if (this.lost) return;
    const u = this.usage();
    await this.d.db.exec("UPDATE audit_runs SET status = ?, finished_at = ?, counts_json = ?, usage_json = ?, gaps_json = ?, error_json = ? WHERE id = ? AND status = 'running'",
      [status, this.d.now().toISOString(), o.counts ? JSON.stringify(o.counts) : null, u ? JSON.stringify(u) : null, o.gaps ? JSON.stringify(o.gaps) : null, o.error ? JSON.stringify(o.error) : null, this.id]);
  }

  /** Stops without a word (the run is someone else's now). */
  stop() { clearInterval(this.timer); this.lost = true; }
}

/** @param {Row[]} rows items @returns {Counts | undefined} undefined before the first verdict */
export function countsOf(rows) {
  const c = noCounts();
  let n = 0;
  for (const r of rows) if (VERDICTS.includes(r.verdict)) { c[/** @type {keyof Counts} */ (r.verdict)]++; n++; }
  return n ? c : undefined;
}
