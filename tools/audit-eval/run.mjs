#!/usr/bin/env node
// @ts-check
// audit-eval/run - measures the backlog check on issues whose truth is known (cases.json, README.md).
//
//   node tools/audit-eval/run.mjs --split tune [--limit <n>] [--fresh] [--jobs <1-6>]
//   node tools/audit-eval/run.mjs --split heldout --final [--full]
//     --limit  only the first n cases of the split (a smoke run; it is never recorded as a pass)
//     --fresh  start a new pass although one with the same engine exists (a second pass shows how much answers move)
//     --final  required for held-out: every start and every end of a held-out pass is written to runs.jsonl for good
//     --full   held-out: also the fixed commit of the issues past the first 20
//
// Each case runs the app's own engine (forge/src/core/audit runAudit) on its own empty database, with the one ticket and
// the repository at that commit; the model is claude-haiku-5-5 through the local port (tools/local-forge/audit-ports.mjs).
// One result a line goes to results/<pass>.jsonl as it lands, so a killed pass continues where it was. The pass is named by
// the digest of the engine and of the harness: a changed prompt starts a new one and never mixes with old answers.
// A case the harness could not finish (the plan's limit, a dead process, a download) is a fault, not an answer: it is
// counted apart, never scored, and tried again by the next call.
//
// Exit codes: 0 every case answered, 1 some are missing, 2 bad arguments, 3 the plan's limit was reached.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit } from '../../forge/src/core/audit/index.mjs';
import { insertRun } from '../../forge/src/core/audit/runs.mjs';
import { CHECK_MODEL } from '../../forge/src/core/audit/types.mjs';
import { EFFORT, POOL, localModel, localRepo } from '../local-forge/audit-ports.mjs';
import { openLocalDb } from '../local-forge/ports.mjs';
import { casesOf, report, score } from './score.mjs';

/**
 * @typedef {import('../../forge/src/core/ports.mjs').Deps} Deps
 * @typedef {import('../../forge/src/core/ports.mjs').Model} Model
 * @typedef {import('./score.mjs').Case} Case
 * @typedef {import('./score.mjs').Result} Result
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const ARCHIVES = join(tmpdir(), 'dowser-audit-eval', 'archives');

/** @param {string[]} files */
const digest = (files) => { const h = createHash('sha256'); for (const f of files) h.update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n')); return h.digest('hex').slice(0, 10); };
const engineFiles = () => { const dir = join(ROOT, 'forge', 'src', 'core', 'audit'); return readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().map((f) => join(dir, f)); };

/** codeload, once per commit: a commit's archive never changes. @param {string} url */
export async function cachedFetch(url) {
  const file = join(ARCHIVES, `${createHash('sha256').update(url).digest('hex').slice(0, 24)}.tar.gz`);
  if (!existsSync(file)) {
    const res = await fetch(url);
    if (!res.ok) return res;
    mkdirSync(ARCHIVES, { recursive: true });
    const part = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    writeFileSync(part, Buffer.from(await res.arrayBuffer()));
    renameSync(part, file);
  }
  return new Response(readFileSync(file));
}

/**
 * One case through the real engine. Throws when the run gave no verdict: that is a fault of the run, not an answer.
 * @param {Case} c @param {{model: Model, repo: NonNullable<Deps['repo']>}} ports @returns {Promise<Result>}
 */
export async function runCase(c, ports) {
  const { raw, db } = openLocalDb(':memory:');
  const t0 = Date.now();
  /** Everything the port sent for this case, when it tells. */
  const wire = { input: 0, output: 0, usd: 0 };
  /** @type {Model} */
  const model = { turn: async (r) => {
    const t = /** @type {Awaited<ReturnType<Model['turn']>> & {wire?: typeof wire}} */ (await ports.model.turn(r));
    if (t.wire) { wire.input += t.wire.input; wire.output += t.wire.output; wire.usd += t.wire.usd; }
    return t;
  } };
  try {
    /** @type {Deps} */
    const d = { db, now: () => new Date(), log: () => {}, links: { inboxUrl: async () => '' }, model, checkQueue: { async push() {} },
      // the commit is the case's, whatever the engine asks for: a run that read another tree would score nonsense
      repo: { open: (r) => ports.repo.open({ ...r, ref: c.sha }) } };
    const id = 'bench-1';
    await insertRun(d, { id, source: 'github', repo: c.issue.repo, startedBy: 'bench', ref: c.sha,
      tickets: [{ key: `#${c.issue.issue}`, title: c.issue.title, body: c.issue.body }] });
    await runAudit(d, id);
    const run = (await db.query('SELECT * FROM audit_runs WHERE id = ?', [id]))[0];
    const item = (await db.query('SELECT * FROM audit_items WHERE run_id = ? AND ticket_key = ?', [id, `#${c.issue.issue}`]))[0];
    const events = (await db.query('SELECT type, data_json FROM audit_events WHERE run_id = ? ORDER BY seq', [id])).map((e) => ({ type: e.type, data: JSON.parse(e.data_json) }));
    if (!item?.verdict) throw new Error(`no verdict: ${run?.error_json ?? run?.status}`);
    if (run.head_sha !== c.sha) throw new Error(`the run read ${run.head_sha}, not ${c.sha}`);
    const usage = run.usage_json ? JSON.parse(run.usage_json) : undefined;
    return {
      id: c.id, truth: c.truth, repo: c.issue.repo, sha: c.sha, names_issue: c.issue.names_issue, verdict: item.verdict, confidence: item.confidence, headline: item.headline,
      quotes: item.quotes_json ? JSON.parse(item.quotes_json) : [],
      struck: events.filter((e) => e.type === 'quote.checked' && !e.data.held).map(({ data }) => ({ path: data.path, line: data.line, text: data.text })),
      ...(usage ? { usage } : {}), ...(wire.input ? { wire: { ...wire, usd: Math.round(wire.usd * 1e6) / 1e6 } } : {}), ms: Date.now() - t0, at: new Date().toISOString(),
    };
  } finally { raw.close(); }
}

/** @param {string} f @returns {any[]} a torn last line (a kill mid-write) is dropped */
const readLines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{split?: 'tune' | 'heldout', limit?: number, fresh: boolean, final: boolean, full: boolean, jobs: number}} */
  const o = { fresh: false, final: false, full: false, jobs: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--split') { const v = argv[++i]; if (v !== 'tune' && v !== 'heldout') throw new Error('--split takes tune or heldout'); o.split = v; }
    else if (a === '--limit' || a === '--jobs') { const v = Number(argv[++i]); if (!Number.isInteger(v) || v < 1) throw new Error(`${a} takes a whole number`); if (a === '--limit') o.limit = v; else o.jobs = Math.min(v, POOL); }
    else if (a === '--fresh') o.fresh = true;
    else if (a === '--final') o.final = true;
    else if (a === '--full') o.full = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.split) throw new Error('--split tune or --split heldout is required');
  if (o.split === 'heldout' && !o.final) throw new Error('held-out issues are for the final measurement only. Tune on --split tune; pass --final when the engine is finished: the run is recorded in runs.jsonl for good');
  if (o.split === 'heldout' && o.limit) throw new Error('a held-out pass is whole or not at all: --limit is for tune');
  if (o.split === 'tune' && (o.final || o.full)) throw new Error('--final and --full belong to --split heldout');
  return o;
}

/** @param {string[]} argv @returns {Promise<number>} */
async function main(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let o;
  try { o = parseArgs(argv); } catch (e) { console.error(/** @type {Error} */ (e).message); return 2; }
  const split = /** @type {'tune' | 'heldout'} */ (o.split);
  const data = JSON.parse(readFileSync(join(HERE, 'cases.json'), 'utf8'));
  const cases = casesOf(data.issues, split, o.full).slice(0, o.limit);
  const engine = digest(engineFiles());
  const harness = digest([join(HERE, 'run.mjs'), join(HERE, 'cases.json'), join(ROOT, 'tools', 'local-forge', 'audit-ports.mjs')]);
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--', 'forge/src/core/audit') ? '+changes' : '');

  const dir = join(HERE, 'results');
  mkdirSync(dir, { recursive: true });
  const stem = `${split}-${engine}-${harness}`;
  const passes = readdirSync(dir).filter((f) => f.startsWith(`${stem}-`) && f.endsWith('.jsonl')).length;
  const pass = `${stem}-${Math.max(1, passes + (o.fresh ? 1 : 0))}`;
  const file = join(dir, `${pass}.jsonl`);
  const log = join(HERE, 'runs.jsonl');
  const meta = { pass, split, model: CHECK_MODEL, effort: EFFORT, engine, harness, commit };
  if (!existsSync(file)) {
    writeFileSync(file, `${JSON.stringify({ meta: { ...meta, started_at: new Date().toISOString() } })}\n`);
    if (split === 'heldout') appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), event: 'started', ...meta })}\n`);
  }
  const ids = new Set(cases.map((c) => c.id));
  /** @type {() => Result[]} */
  const results = () => readLines(file).filter((l) => l.verdict && ids.has(l.id));
  const done = new Set(results().map((r) => r.id));
  const todo = cases.filter((c) => !done.has(c.id));
  console.log(`${pass}: ${cases.length} cases, ${done.size} already answered, engine ${engine} at ${commit}, ${CHECK_MODEL}`);

  const model = localModel({ pool: o.jobs });
  const repo = localRepo(cachedFetch);
  let quota = false;
  let faults = 0;
  const stop = () => { model.close(); process.exit(130); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await Promise.all(Array.from({ length: o.jobs }, async () => {
    for (let c = todo.shift(); c && !quota; c = todo.shift()) {
      try {
        const r = await runCase(c, { model, repo });
        appendFileSync(file, `${JSON.stringify(r)}\n`);
        console.log(`${r.verdict === r.truth ? 'ok   ' : r.truth === 'real' && r.verdict === 'built' ? 'FALSE' : 'miss '} ${c.id}: truth ${r.truth}, said ${r.verdict} (${r.confidence}) ${r.headline}`);
      } catch (e) {
        const message = /** @type {Error} */ (e).message;
        faults++;
        if (/"quota"/.test(message)) quota = true;
        appendFileSync(file, `${JSON.stringify({ fault: c.id, message: message.slice(0, 500), at: new Date().toISOString() })}\n`);
        console.log(`fault ${c.id}: ${message}`);
      }
    }
  }));
  model.close();

  const rs = results();
  const s = score(rs, cases.length);
  const whole = rs.length === cases.length && !o.limit;
  console.log(`\n${report(rs, s, split)}\nfaults this call ${faults}; model turns ${model.stats.turns}, retried ${model.stats.retries}, cut at the token limit ${model.stats.cut}`);
  if (whole && !readLines(log).some((l) => l.pass === pass && l.event === 'finished' && l.score?.asked === cases.length)) {
    appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), event: 'finished', ...meta, faults, turns: model.stats, score: s })}\n`);
  }
  return quota ? 3 : rs.length === cases.length ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
