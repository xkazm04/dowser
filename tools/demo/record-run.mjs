#!/usr/bin/env node
// @ts-check
// record-run - one real backlog check over all the demo tickets, saved as it happened.
//
//   node tools/demo/record-run.mjs record              runs it (local Forge core, Claude Haiku through the CLI, the public repository)
//   node tools/demo/record-run.mjs judge <n | file>    attempt n, or a recording made elsewhere (a run on Forge), against the
//                                                      private truth (backlog-seed.mjs), on stdout only. Matched by title.
//   node tools/demo/record-run.mjs use <n>             copies attempt n to forge/static/app/src/replay/recorded-run.json
//   node tools/demo/record-run.mjs list                every attempt and how it ended
//
// The file: {recorded_at, attempt, attempts, repo, run, items, gaps, events}. `run`, `items` and `gaps` are what audit.get
// answered and `events` what audit.events answered, in that order, with nothing changed, dropped or moved. `attempt` is
// which try this is and `attempts` how many were started before it was chosen, so a recording picked from several says so.
// An attempt is counted before it starts: one that failed or was stopped counts too. The number has no reset.
//
// Attempts stay in .spark/demo/recordings/ (gitignored). The truth never enters a recording: `judge` only prints.
//
// Exit codes: 0 done, 1 the run failed, left tickets unchecked, or the judge found a false "built" or a stale truth,
// 2 bad arguments, 3 something needed is missing.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localForge } from '../local-forge.mjs';
import { judge, readPicks, seedLocal, staleTruths, tickets } from './backlog-seed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOME = join(ROOT, '.spark', 'demo', 'recordings');
const SLOT = join(ROOT, 'forge', 'static', 'app', 'src', 'replay', 'recorded-run.json');
const REPO_URL = 'https://github.com/xkazm04/dowser';
const PROJECT = 'DWB';

/**
 * @typedef {{attempt: number, event: 'started' | 'ended', at: string, status?: string, checked?: number, tickets?: number, why?: string}} LogLine
 * @typedef {{recorded_at: string, attempt: number, attempts: number, repo: string, run: Record<string, any>, items: any[], gaps: any[], events: any[]}} Recording
 * @typedef {(key: string, payload: object) => Promise<any>} Call
 */

/** @param {string} home @returns {LogLine[]} */
const readLog = (home) => (existsSync(join(home, 'attempts.jsonl')) ? readFileSync(join(home, 'attempts.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** @param {string} home */
export const attemptsOf = (home) => readLog(home).filter((l) => l.event === 'started').length;
/** @param {string} home @param {LogLine} l */
const note = (home, l) => { mkdirSync(home, { recursive: true }); appendFileSync(join(home, 'attempts.jsonl'), `${JSON.stringify(l)}\n`); };
/** @param {string} home @param {number} n */
const fileOf = (home, n) => join(home, `attempt-${n}.json`);

/**
 * Starts one check and follows it to its end, as the page does. Counts the attempt first.
 * @param {Call} call @param {{home: string, limit: number, pollMs?: number, say?: (s: string) => void}} o
 * @returns {Promise<Recording>}
 */
export async function record(call, { home, limit, pollMs = 500, say = () => {} }) {
  const attempt = attemptsOf(home) + 1;
  note(home, { attempt, event: 'started', at: new Date().toISOString() });
  try {
    const ok = (/** @type {any} */ r) => { if (r?.error) throw new Error(`${r.error}: ${r.message}`); return r; };
    const { run_id } = ok(await call('audit.start', { source: 'jira', jira_project: PROJECT, repo_url: REPO_URL, limit }));
    /** @type {any[]} */
    const events = [];
    for (let after = 0; ;) {
      const page = ok(await call('audit.events', { run_id, after }));
      events.push(...page.events);
      for (const e of page.events) if (e.type === 'ticket.verdict') say(`${e.data.key} ${e.data.verdict}: ${e.data.headline}`);
      after = page.next;
      if (page.status === 'done' || page.status === 'failed') break;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    const { run, items, gaps } = ok(await call('audit.get', { run_id }));
    /** @type {Recording} */
    const rec = { recorded_at: run.started_at, attempt, attempts: attempt, repo: run.repo, run, items, gaps, events };
    writeFileSync(fileOf(home, attempt), `${JSON.stringify(rec, null, 1)}\n`);
    note(home, { attempt, event: 'ended', at: new Date().toISOString(), status: run.status, checked: items.filter((/** @type {any} */ i) => i.verdict).length, tickets: items.length, ...(run.error ? { why: run.error.message } : {}) });
    return rec;
  } catch (e) {
    note(home, { attempt, event: 'ended', at: new Date().toISOString(), status: 'broken', why: /** @type {Error} */ (e).message });
    throw e;
  }
}

/** Puts one attempt in the page's slot, with how many there were. @param {string} home @param {number} n @param {string} slot */
export function use(home, n, slot) {
  const rec = /** @type {Recording} */ (JSON.parse(readFileSync(fileOf(home, n), 'utf8')));
  if (rec.run.status !== 'done') throw new Error(`attempt ${n} ended as ${rec.run.status}`);
  const text = `${JSON.stringify({ ...rec, attempts: attemptsOf(home) }, null, 1)}\n`;
  writeFileSync(slot, text);
  return rec;
}

/** A title as Jira may hand it back: spaces only. @param {string} t */
const sameTitle = (t) => t.replace(/\s+/g, ' ').trim();

/** @param {Recording} rec @returns {number} the exit code */
function judged(rec) {
  const picks = readPicks();
  const stale = rec.run.head_sha ? staleTruths(picks, rec.run.head_sha) : ['the run names no commit'];
  const j = judge(picks, rec.items.map((i) => ({ ...i, title: sameTitle(i.title) })));
  const known = new Set(picks.map((p) => p.title));
  const missing = picks.filter((p) => !rec.items.some((i) => sameTitle(i.title) === p.title)).map((p) => p.title);
  console.log(JSON.stringify({ ...(rec.attempt === undefined ? { attempt_not_stated: true } : { attempt: rec.attempt, attempts: rec.attempts }), commit: rec.run.head_sha, tickets: rec.items.length,
    struck: rec.events.filter((e) => e.type === 'quote.checked' && !e.data.held).length, unchecked: rec.items.filter((i) => !i.verdict).map((i) => i.title),
    not_demo_tickets: rec.items.filter((i) => !known.has(sameTitle(i.title))).map((i) => i.title), missing, ...j, stale_truth: stale }, null, 2));
  return j.false_built.length || stale.length || missing.length ? 1 : 0;
}

/** @param {string[]} argv */
async function main([cmd, arg]) {
  const n = Number(arg);
  if (cmd === 'record' && arg === undefined) {
    const list = tickets(readPicks());
    const dir = mkdtempSync(join(tmpdir(), 'dowser-record-'));
    const db = join(dir, 'forge.db');
    await seedLocal(db, PROJECT, list);
    const forge = localForge({ db });
    try {
      const rec = await record((key, payload) => forge.resolver(key, payload, 'inbox'), { home: HOME, limit: list.length, say: (s) => console.error(s) });
      const unchecked = rec.items.filter((i) => !i.verdict).length;
      console.error(`attempt ${rec.attempt}: ${rec.run.status}, ${rec.items.length - unchecked} of ${list.length} tickets checked${rec.run.error ? ` (${rec.run.error.message})` : ''}; ${fileOf(HOME, rec.attempt)}`);
      return judged(rec) || (rec.run.status !== 'done' || unchecked || rec.items.length !== list.length ? 1 : 0);
    } finally { await forge.idle(); forge.close(); rmSync(dir, { recursive: true, force: true }); }
  }
  if (cmd === 'list') { for (const l of readLog(HOME)) console.log(JSON.stringify(l)); return 0; }
  if (cmd === 'judge' && arg && !/^\d+$/.test(arg)) {
    if (!existsSync(arg)) { console.error(`no file ${arg}`); return 3; }
    return judged(JSON.parse(readFileSync(arg, 'utf8')));
  }
  if ((cmd === 'judge' || cmd === 'use') && Number.isInteger(n) && n > 0) {
    if (!existsSync(fileOf(HOME, n))) { console.error(`no recording of attempt ${n}`); return 3; }
    if (cmd === 'judge') return judged(JSON.parse(readFileSync(fileOf(HOME, n), 'utf8')));
    use(HOME, n, SLOT);
    console.log(`${SLOT}: attempt ${n} of ${attemptsOf(HOME)}`);
    return 0;
  }
  console.error('usage: record-run.mjs record | judge <n | file> | use <n> | list');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch((e) => { console.error(`record-run: ${e.message}`); return 1; });
}
