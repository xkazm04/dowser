#!/usr/bin/env node
// @ts-check
// replay-eval - a real-repository eval (tiger scan-engine C4). It replays one lens of a decided scan at that scan's own
// commit and scores the replay against the decisions the store already holds (score.mjs scoreReplay). Labels are read
// read-only from the store that ran the scan: the cards run <id> proposed or re-proposed (evidence or transitions of
// the run) in that lens; accepted = positive (gain 3 when rated right or a commit names its issue, else 2), rejected =
// negative, anything else unlabelled; each with the class of who decided (`human`, `forge`, `delegate`, ...). The
// scene: a clone of --source at the run's head_sha in the OS temp folder, this checkout's skill installed there, a
// fresh DOWSER_HOME (no memory, no suppression, so the scan runs `full`), no Forge connection, one headless Claude Code
// scan of the lens. Nothing is written into the source repository or the store that holds the labels.
//
//   node tools/replay-eval.mjs --db <dowser.db> --run <id> --lens <id> --source <repo> [--model m] [--budget-usd n]
//                              [--evals file] [--keep] [--dry-run]
//   node tools/replay-eval.mjs --rescore <capture> [--per-run n] [--evals file]
//
// --db is the store file of the project that ran the scan (<DOWSER_HOME>/projects/<key>/dowser.db). Every scored replay
// saves its labels and `show` outputs as a capture beside the evals file (replay-captures/<ts>-<lens>.json) and appends
// one row; --rescore re-scores a capture at $0 (`matches_row` when it equals the row it was saved with).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LENSES, isOneOf } from '../skill/scripts/lib/model.mjs';
import { dowserHome } from '../skill/scripts/lib/paths.mjs';
import { emittedOf, scoreReplay } from '../skill/scripts/lib/score.mjs';
import { cloneRepo, dowserCli, installSkill, removeWork, runScan, scanArgs } from './scan-workspace.mjs';

/** @param {string} msg @returns {never} */
function usage(msg) {
  console.error(`replay-eval: ${msg}\nusage: node tools/replay-eval.mjs --db <dowser.db> --run <id> --lens ${LENSES.join('|')} --source <repo> [--model m] [--budget-usd n] [--evals file] [--keep] [--dry-run]\n       node tools/replay-eval.mjs --rescore <capture> [--per-run n] [--evals file]`);
  process.exit(2);
}

/** @type {Record<string, string | true>} */
const f = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const k = argv[i].replace(/^--/, '');
  if (!argv[i].startsWith('--')) usage(`unexpected argument ${argv[i]}`);
  if (['keep', 'dry-run'].includes(k)) f[k] = true;
  else if (['db', 'run', 'lens', 'source', 'model', 'budget-usd', 'evals', 'rescore', 'per-run'].includes(k) && argv[i + 1] && !argv[i + 1].startsWith('--')) f[k] = argv[++i];
  else usage(`unknown or valueless flag ${argv[i]}`);
}
const evals = typeof f.evals === 'string' ? f.evals : join(dowserHome(), 'replay-evals.jsonl');
const perRun = typeof f['per-run'] === 'string' ? Number(f['per-run']) : undefined;
if (perRun !== undefined && !(Number.isInteger(perRun) && perRun >= 1)) usage('--per-run is a positive integer');

/** The pack budget of a lens. @param {string} lens */
const budgetOf = (lens) => Number((readFileSync(new URL(`../skill/lenses/${lens}.md`, import.meta.url), 'utf8').match(/^budget:\s*(\d+)/m) ?? [])[1] ?? 4);
/** @param {string} lens */
const versionOf = (lens) => (readFileSync(new URL(`../skill/lenses/${lens}.md`, import.meta.url), 'utf8').match(/^version:\s*(\S+)/m) ?? [])[1] ?? 'unknown';

/**
 * The labels of run `runId` in `lens`, read-only. @param {string} db @param {string} runId @param {string} lens
 * @returns {{head: string, labels: import('../skill/scripts/lib/score.mjs').ReplayLabel[]}}
 */
export function labelsOf(db, runId, lens) {
  const d = new DatabaseSync(db, { readOnly: true });
  try {
    const run = /** @type {any} */ (d.prepare('SELECT head_sha FROM runs WHERE id = ?').get(runId));
    if (!run || typeof run.head_sha !== 'string') throw new Error(`run ${runId} has no head_sha in ${db}`);
    const rows = /** @type {any[]} */ (d.prepare(`SELECT p.fp, p.lens, p.title, p.anchors_json, p.status, p.issue_ref, p.external_ref FROM proposals p
      WHERE p.lens = ? AND p.fp IN (SELECT fp FROM evidence WHERE run_id = ? UNION SELECT fp FROM transitions WHERE run_id = ?) ORDER BY p.fp`).all(lens, runId, runId));
    const decided = d.prepare("SELECT by FROM transitions WHERE fp = ? AND to_status IN ('accepted', 'rejected') ORDER BY id DESC LIMIT 1");
    const rated = d.prepare("SELECT rating FROM outcomes WHERE fp = ? ORDER BY id DESC LIMIT 1");
    const named = d.prepare("SELECT commits_json FROM deliveries WHERE fp = ? AND commits_json IS NOT NULL ORDER BY id DESC LIMIT 1");
    const labels = rows.map((r) => {
      const label = r.status === 'accepted' ? 'positive' : r.status === 'rejected' ? 'negative' : 'unlabelled';
      const by = String(/** @type {any} */ (decided.get(r.fp))?.by ?? '');
      const right = /** @type {any} */ (rated.get(r.fp))?.rating === 'right' || named.get(r.fp) !== undefined;
      return /** @type {import('../skill/scripts/lib/score.mjs').ReplayLabel} */ ({
        fp: String(r.fp), lens: String(r.lens), title: String(r.title), anchors: JSON.parse(String(r.anchors_json)), label,
        ...(label === 'positive' ? { gain: right ? 3 : 2 } : {}), ...(by ? { decider: by.split(':')[0] } : {}),
      });
    });
    return { head: run.head_sha, labels };
  } finally { d.close(); }
}

/** @param {any} score @param {Record<string, unknown>} meta */
const rowOf = (score, meta) => ({ ...meta, ...score });

if (typeof f.rescore === 'string') {
  const file = existsSync(f.rescore) ? f.rescore : join(dirname(evals), f.rescore);
  const cap = JSON.parse(readFileSync(file, 'utf8'));
  if (cap.format !== 'replay-capture/1') usage(`${f.rescore} is not a replay capture`);
  const { emitted } = emittedOf(cap.shown);
  const row = rowOf(scoreReplay({ labels: cap.labels, emitted, lens: cap.lens, budget: cap.budget, ...(perRun !== undefined ? { per_run: perRun } : {}) }), cap.meta);
  const saved = existsSync(evals) ? readFileSync(evals, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.capture === cap.meta.capture) : undefined;
  console.log(JSON.stringify({ row, ...(saved ? { matches_row: JSON.stringify(saved) === JSON.stringify(row) } : {}) }, null, 2));
  process.exit(0);
}

if (!isOneOf(LENSES, f.lens)) usage('--lens is required');
for (const k of ['db', 'run', 'source']) if (typeof f[k] !== 'string') usage(`--${k} is required`);
const lens = /** @type {string} */ (f.lens);
const { head, labels } = labelsOf(/** @type {string} */ (f.db), /** @type {string} */ (f.run), lens);
const budget = budgetOf(lens);
const work = mkdtempSync(join(tmpdir(), `dowser-replay-${lens}-`));
const w = { repo: join(work, 'repo'), home: join(work, 'home') };
let failed = false;
try {
  const clone = cloneRepo(/** @type {string} */ (f.source), w.repo, [], { ref: head });
  mkdirSync(w.home, { recursive: true });
  installSkill(w.repo);
  dowserCli(w, 'init');
  dowserCli(w, 'prefs', 'set', 'mode=dev');
  const mcpConfig = join(work, 'mcp.json');
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers: {} }));
  const prompt = [
    'Use the dowser skill to scan this repository. This is an unattended replay evaluation: no person is present, so never ask a question and never wait for an answer.',
    '- Mode: dev (already stored in prefs). No Dowser MCP server is connected: run unconnected.',
    `- Start the run with \`run start --mode full\`. Run only the ${lens} lens; report every other lens as {"state":"skipped","reason":"not in this replay"}.`,
    '- Section 7 (pre-triage): record no moves and keep every card. Do not accept or decline rule offers. Skip section 8 (push).',
    '- Finish the run (section 9) and print the summary.',
  ].join('\n');
  const args = scanArgs({ prompt, mcpConfig, addDir: tmpdir(), model: typeof f.model === 'string' ? f.model : undefined, budget: typeof f['budget-usd'] === 'string' ? f['budget-usd'] : undefined });
  const positives = labels.filter((l) => l.label === 'positive').length;
  if (f['dry-run']) {
    console.log(JSON.stringify({ dry_run: true, run: f.run, head, clone: clone.sha, lens, lens_version: versionOf(lens), budget, labels: labels.length, positives,
      negatives: labels.filter((l) => l.label === 'negative').length, work }, null, 2));
  } else {
    console.error(`replay-eval: scanning ${lens} ${versionOf(lens)} at ${head.slice(0, 7)} (${labels.length} labels, ${positives} positive; this calls Claude and costs tokens)`);
    const r = runScan(args, { work, w, timeoutMs: 45 * 60000 });
    if (!r.ok) { failed = true; console.error(`replay-eval: the scan failed (exit ${r.status}); see ${work}`); } else {
      const { proposals } = dowserCli(w, 'list', '--lens', lens);
      const shown = proposals.map((/** @type {{fp: string}} */ p) => dowserCli(w, 'show', p.fp));
      const { emitted } = emittedOf(shown);
      const ts = new Date().toISOString();
      const capture = `replay-captures/${ts.replace(/[:.]/g, '-')}-${lens}.json`;
      const meta = { ts, run: f.run, head: head.slice(0, 12), lens, lens_version: versionOf(lens), ...(typeof f.model === 'string' ? { model: f.model } : {}), capture };
      const row = rowOf(scoreReplay({ labels, emitted, lens, budget }), meta);
      mkdirSync(join(dirname(evals), 'replay-captures'), { recursive: true });
      writeFileSync(join(dirname(evals), capture), JSON.stringify({ format: 'replay-capture/1', lens, budget, meta, labels, shown,
        ...(typeof r.result.total_cost_usd === 'number' ? { cost_usd: r.result.total_cost_usd } : {}) }, null, 2));
      appendFileSync(evals, JSON.stringify(row) + '\n');
      console.log(JSON.stringify({ row, cost_usd: r.result.total_cost_usd, minutes: r.minutes, capture: join(dirname(evals), capture) }, null, 2));
    }
  }
} catch (e) {
  failed = true;
  console.error(`replay-eval: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  if (f.keep || failed) console.error(`replay-eval: work folder kept at ${work}`); else removeWork(work, w.repo);
}
process.exit(failed ? 1 : 0);
