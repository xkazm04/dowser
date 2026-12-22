// @ts-check
// One queued check, from claim to end, inside the queue consumer (no person in this context). Every way out writes an end:
// `run.finished`, also when only part of the backlog was checked (the run then carries `error` with the reason), or
// `run.failed` when nothing was. A consumer that dies is ended by the next reader (runs.mjs buryIfDead).
import { AppError, errTag } from '../util.mjs';
import { logLine } from '../observe.mjs';
import { ModelQuotaError, checkError, codeOf } from './errors.mjs';
import { checkTicket } from './agent.mjs';
import { fileGaps, findGaps } from './gaps.mjs';
import { RunLog, countsOf, itemRows, noCounts, usageOf } from './runs.mjs';
import { pathWeight, repoIndex } from './search.mjs';
import { CHECK_MODEL, LIMITS, TICKET_USD } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../ports.mjs').Row} Row
 * @typedef {'budget' | 'time' | 'quota' | 'unavailable'} Stop
 */

/** Kept free for the gap pass. */
const GAPS_USD = 0.01;
/** Before the time limit: no new ticket, then no further look. One model call may take a minute. */
const LAST_START_MS = 100_000;
const LAST_LOOK_MS = 70_000;
/** Tickets the model failed on before the run stops trying. */
const FAILURES_MAX = 4;

/** @param {number} n @param {number} total */
const checkedOf = (n, total) => `${n} of ${total} tickets were checked`;

/** Why a run that has verdicts did not check everything. @param {Stop} stop @param {number} done @param {number} total */
function partly(stop, done, total) {
  const why = {
    budget: 'the check reached the most it may spend',
    time: 'the check ran out of time',
    quota: 'this hour’s model budget is used up; it is back at the next full hour',
    unavailable: 'the model did not answer for the rest',
  }[stop];
  return done === total ? `Every ticket was checked, but the search for what is missing did not run: ${why}.` : `${checkedOf(done, total)}: ${why}.`;
}

/** @param {Stop | undefined} stop */
const nothing = (stop) => (stop === 'quota' ? checkError('quota', 'The live check has used this hour’s model budget; it is back at the next full hour')
  : stop === 'time' ? checkError('time', 'The check ran out of time before the first verdict; try a smaller backlog')
    : checkError('unavailable', 'The model did not answer; try again in a few minutes'));

/**
 * The files the map draws: every file when they fit, else the ones worth reading first, the larger first; in path order.
 * @param {import('../ports.mjs').RepoSnapshot} snap @returns {[string, number][]}
 */
export function mapFiles(snap) {
  let all = [...snap.sizes];
  if (all.length > LIMITS.mapFiles) {
    const worth = (/** @type {string} */ p) => (snap.files.has(p) ? 1 + pathWeight(p) : 0);
    all = all.map((f) => ({ f, w: worth(f[0]) })).sort((a, b) => b.w - a.w || b.f[1] - a.f[1]).slice(0, LIMITS.mapFiles).map((x) => x.f);
  }
  return all.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/**
 * Runs one queued check to its end. Never throws: a failure is the run's `run.failed` event.
 * A second delivery of the same message finds the run already claimed and does nothing.
 * @param {Deps} d @param {string} runId @returns {Promise<void>}
 */
export async function runAudit(d, runId) {
  const claimed = await d.db.exec("UPDATE audit_runs SET status = 'running', beat_at = ? WHERE id = ? AND status = 'queued'", [d.now().toISOString(), runId]);
  if (claimed.affectedRows !== 1) return;
  const run = (await d.db.query('SELECT * FROM audit_runs WHERE id = ?', [runId]))[0];
  const spent = { input: 0, output: 0, calls: 0 };
  const usage = () => (spent.calls ? usageOf(spent.input, spent.output) : undefined);
  const log = new RunLog(d, run, usage);
  try {
    await work(d, run, log, spent);
  } catch (e) {
    const known = e instanceof AppError;
    if (!known) logLine(d, { dowser: 'warn', what: 'check-failed', error: errTag(e) });
    const error = { code: known ? /** @type {string} */ (codeOf(e)) : 'unavailable', message: known ? e.message : 'The check hit an unexpected error; try again' };
    try {
      log.emit('run.failed', error);
      await log.end('failed', { error });
    } catch (x) {
      logLine(d, { dowser: 'warn', what: 'check-end-not-stored', error: errTag(x) }); // the next reader ends it as stalled
    }
  } finally {
    log.stop();
  }
}

/** @param {Deps} d @param {Row} run @param {RunLog} log @param {{input: number, output: number, calls: number}} spent */
async function work(d, run, log, spent) {
  const { model, repo } = d;
  if (!model || !repo) throw checkError('unavailable', 'The backlog check cannot run here');
  const began = d.now().getTime();
  const left = () => LIMITS.runMs - (d.now().getTime() - began);
  const items = await itemRows(d, run.id);
  log.emit('run.started', { repo: run.repo, ref: run.head_sha ?? 'HEAD', tickets: items.map((i) => ({ key: i.ticket_key, title: i.title })) });
  void log.flush();

  const snap = await repo.open({ repo: run.repo, ...(run.head_sha ? { ref: run.head_sha } : {}) });
  if (!snap.files.size) throw checkError('unavailable', `${run.repo} holds no code that can be read`);
  await d.db.exec('UPDATE audit_runs SET head_sha = ? WHERE id = ?', [snap.headSha, run.id]);
  log.emit('repo.mapped', { files: mapFiles(snap), total_files: snap.totalFiles });
  void log.flush();
  const ix = repoIndex(snap);

  /** @type {Stop | undefined} */
  let stop;
  const usd = () => usageOf(spent.input, spent.output).cost_usd;
  // false once the run is ending: an agent left behind by the time limit then writes and says nothing more
  let open = true;
  /** @type {import('./agent.mjs').AgentCtx} */
  const ctx = {
    ix,
    emit: (type, data) => { if (open && !log.lost) log.emit(type, data); },
    turn: async (r) => {
      const out = await model.turn({ model: CHECK_MODEL, ...r });
      // metered before anything looks at the answer: a useless answer is paid for too
      spent.calls++;
      spent.input += out.usage.input;
      spent.output += out.usage.output;
      return out;
    },
    mustFinish: () => usd() >= LIMITS.usdPerRun || left() < LAST_LOOK_MS,
  };

  let next = 0;
  let active = 0;
  let done = 0;
  let failures = 0;
  /** @type {import('./gaps.mjs').Settled[]} */
  const settled = [];
  /** @type {string[]} */
  const notes = [];
  /** A new ticket may start: every ticket under way, and this one, still fits the budget. */
  const mayStart = () => {
    if (stop || log.lost) return false;
    if (left() < LAST_START_MS) stop = 'time';
    else if (usd() + (active + 1) * (done >= 3 ? (1.2 * usd()) / (done + active / 2) : TICKET_USD) > LIMITS.usdPerRun) stop = 'budget';
    return !stop;
  };
  /** @param {number} agent */
  const worker = async (agent) => {
    while (next < items.length && mayStart()) {
      const it = items[next++];
      active++;
      try {
        ctx.emit('ticket.assigned', { agent, key: it.ticket_key });
        const v = await checkTicket(ctx, agent, { key: it.ticket_key, title: it.title, ...(it.body ? { body: it.body } : {}) }, async (o) => {
          if (!open || log.lost) return;
          await d.db.exec('UPDATE audit_items SET verdict = ?, confidence = ?, headline = ?, quotes_json = ?, struck = ?, checked_at = ? WHERE run_id = ? AND ticket_key = ?',
            [o.verdict, o.confidence, o.headline, JSON.stringify(o.quotes), o.struck, d.now().toISOString(), run.id, it.ticket_key]);
        });
        done++;
        settled.push({ key: it.ticket_key, title: it.title, quotes: v.quotes, reads: v.reads });
        if (v.noticed) notes.push(v.noticed);
      } catch (e) {
        // the ticket keeps no verdict: that the model did not answer says nothing about it
        if (e instanceof ModelQuotaError) stop = 'quota';
        else {
          logLine(d, { dowser: 'warn', what: 'ticket-not-checked', error: errTag(e) });
          if (++failures >= FAILURES_MAX) stop ??= 'unavailable';
        }
      } finally { active--; }
    }
  };
  /** @type {NodeJS.Timeout | undefined} */
  let alarm;
  // The hard limit, counted from the consumer's start, the download included: whatever still hangs is left behind, and the run ends with what it has.
  await Promise.race([
    Promise.all(Array.from({ length: Math.min(LIMITS.agents, items.length) }, (_, i) => worker(i + 1))),
    new Promise((r) => { alarm = setTimeout(() => { stop = 'time'; r(undefined); }, Math.max(0, left())); }),
  ]);
  clearTimeout(alarm);
  if (log.lost) return;
  if (!done) throw nothing(items.length ? stop : undefined);

  /** @type {import('./types.mjs').Gap[]} */
  let gaps = [];
  if (!stop && items.length > 1 && usd() + GAPS_USD <= LIMITS.usdPerRun && left() > LAST_START_MS) {
    try {
      gaps = await fileGaps(d, run, snap.headSha, await findGaps(ctx, { tickets: items.map((i) => ({ key: i.ticket_key, title: i.title })), settled, notes }));
      for (const g of gaps) ctx.emit('gap.found', g);
    } catch (e) {
      if (e instanceof ModelQuotaError) stop = 'quota';
      else logLine(d, { dowser: 'warn', what: 'gaps-not-searched', error: errTag(e) });
    }
  }
  open = false;
  const counts = countsOf(await itemRows(d, run.id)) ?? noCounts();
  const unchecked = items.length - done;
  const why = stop ?? (unchecked > 0 ? 'unavailable' : undefined);
  log.emit('run.finished', { counts, gaps: gaps.length, usage: usageOf(spent.input, spent.output), ms: Math.max(0, d.now().getTime() - Date.parse(run.started_at)) });
  await log.end('done', { counts, gaps, ...(why ? { error: { code: why, message: partly(why, done, items.length) } } : {}) });
}
