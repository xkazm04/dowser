#!/usr/bin/env node
// @ts-check
// refute-eval - measures the shadow refuter (tiger scan-engine L2, skill/references/refuter.md) on the seeded fixture.
// It builds the lens fixture as a git repo in the OS temp folder (tools/lens-fixture-repo.mjs) with a fresh
// DOWSER_HOME, ingests the fixture's tickets, pages and goals into one run, proposes the cards of
// skill/scripts/tests/fixtures/lens-fixture/_refute.json (one per true-quote, wrong-claim decoy, expected `refuted`;
// one per priority-1 seeded item, expected `stands`), verifies them, and for each one starts ONE fresh headless
// Claude Code call with no tools and no repository: the reader's instructions from references/refuter.md plus the
// card's `excerpt` output. The answers are recorded through `dowser refute`, exactly as a scan would, and scored:
// how many decoys were refuted (L2's verify: at least 6 of 8) and how many priority-1 cards were (it must be 0).
// Nothing is written into the fixture or this repository.
//
//   node tools/refute-eval.mjs [--model <m>] [--evals <file>] [--only <id,id>] [--keep] [--dry-run]
//     --model   the reader's model (default haiku: the cheapest capable model)
//     --evals   append one row to this file (default: print only)
//     --only    run only these probe ids
//     --dry-run build, propose, verify and print each excerpt, without calling Claude
// Env: CLAUDE_BIN (default `claude`). Exit codes: 0 done, 1 a step failed, 2 bad arguments.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE, buildRepo } from './lens-fixture-repo.mjs';
import { resolveClaude, spawnClaude } from './claude-bin.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(ROOT, 'skill/scripts/dowser.mjs');
const CLAUDE_CMD = resolveClaude(process.env.CLAUDE_BIN ?? 'claude');

/** @param {string} msg @returns {never} */
function usage(msg) {
  console.error(`refute-eval: ${msg}\nusage: node tools/refute-eval.mjs [--model m] [--evals file] [--only id,id] [--keep] [--dry-run]`);
  process.exit(2);
}

/** @type {{model: string, evals?: string, only?: string[], keep: boolean, dryRun: boolean}} */
const o = { model: 'haiku', keep: false, dryRun: false };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--keep') o.keep = true;
  else if (a === '--dry-run') o.dryRun = true;
  else if (['--model', '--evals', '--only'].includes(a) && argv[i + 1] && !argv[i + 1].startsWith('--')) {
    const v = argv[++i];
    if (a === '--model') o.model = v; else if (a === '--evals') o.evals = v; else o.only = v.split(',');
  } else usage(`unknown or valueless flag ${a}`);
}

/** The reader's instructions as the skill ships them: references/refuter.md from "Instructions for the reader" on. */
export function readerInstructions() {
  const text = readFileSync(join(ROOT, 'skill/references/refuter.md'), 'utf8');
  const at = text.indexOf('## Instructions for the reader');
  if (at < 0) throw new Error('references/refuter.md has no "Instructions for the reader" section');
  return text.slice(at).replace(/^## Instructions for the reader\s*/, '').trim();
}

/**
 * The first JSON object in a model's answer (it may wrap it in a code fence).
 * @param {string} text
 * @returns {any}
 */
export function firstJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`no JSON object in the answer: ${text.slice(0, 200)}`);
  const raw = text.slice(start, end + 1);
  try { return JSON.parse(raw); } catch {
    // a reader quoting code may write an escape JSON does not have (\' or \`): keep the character, drop the backslash
    return JSON.parse(raw.replace(/\\(?!["\\/bfnrtu])/g, ''));
  }
}

/**
 * A full candidate from a probe card: the probe's own fields plus the body (its Claim and Falsified if) and neutral
 * card fields the refuter never reads.
 * @param {any} c
 */
function candidateOf(c) {
  const body = ['## Summary', c.title, '## Description', c.claim, '## Flow', '- see the evidence', '## Expected impact', 'see the claim',
    '## Evaluation', `Claim: quality - ${c.claim}`, 'Before: see the evidence', 'After: the claim no longer holds', 'Method: quote - the evidence rows',
    `Falsified if: ${c.falsified_if}`].join('\n');
  return {
    lens: c.lens, kind: c.kind, topic: c.topic, anchors: c.anchors, title: c.title, rationale: c.claim, body, evidence: c.evidence,
    effort: { size: 'S', days_low: 1, days_high: 2, basis: ['refute-eval probe'] }, confidence: 'medium', confidence_why: 'a refute-eval probe card',
    provenance: { lens_version: '0.0.0' }, predicted_verdict: 'defer', predicted_why: 'a refute-eval probe card; no person decides it',
  };
}

const work = mkdtempSync(join(tmpdir(), 'dowser-refute-eval-'));
const w = { repo: join(work, 'repo'), home: join(work, 'home'), empty: join(work, 'empty') };
/** @param {...string} args @returns {any} */
const cli = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args, '--repo', w.repo], { encoding: 'utf8', env: { ...process.env, DOWSER_HOME: w.home } });
  if (r.status !== 0 && r.status !== 1) throw new Error(`dowser ${args.join(' ')} -> ${r.status}\n${r.stderr}${r.stdout}`);
  const t = r.stdout.trim();
  return t.startsWith('{') && !t.includes('\n{') ? JSON.parse(t) : t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
};

let failed = false;
try {
  buildRepo(w.repo);
  mkdirSync(w.home, { recursive: true });
  mkdirSync(w.empty, { recursive: true });
  cli('init');
  const { run_id: run } = cli('run', 'start', '--mode', 'full', '--harness', 'refute-eval');
  const sources = JSON.parse(readFileSync(join(FIXTURE, '_sources.json'), 'utf8'));
  for (const [type, items] of [['ticket', sources.tickets], ['page', sources.pages], ['goal', sources.goals]]) {
    const f = join(work, `${type}s.json`);
    writeFileSync(f, JSON.stringify({ items }));
    cli('ingest-sources', '--run', run, '--type', type, '--file', f);
  }
  const probes = JSON.parse(readFileSync(join(FIXTURE, '_refute.json'), 'utf8')).probes
    .filter((/** @type {any} */ p) => !o.only || o.only.includes(p.id));
  const jsonl = join(work, 'probes.jsonl');
  writeFileSync(jsonl, probes.map((/** @type {any} */ p) => JSON.stringify(candidateOf(p.card))).join('\n') + '\n');
  const proposed = /** @type {any[]} */ (cli('propose', '--run', run, '--file', jsonl));
  const fps = probes.map((/** @type {any} */ p, /** @type {number} */ i) => {
    const line = proposed[i];
    if (!line?.fp) throw new Error(`probe ${p.id} was not proposed: ${JSON.stringify(line)}`);
    return line.fp;
  });
  const verified = cli('verify', '--run', run);
  const dropped = verified.results.filter((/** @type {any} */ r) => r.result === 'dropped');
  if (dropped.length) throw new Error(`verify dropped probe cards: ${JSON.stringify(dropped.map((/** @type {any} */ r) => [r.fp, r.note]))}`);
  const instructions = readerInstructions();
  /** @type {any[]} */
  const answers = [];
  /** @type {any[]} */
  const perProbe = [];
  let cost = 0;
  for (const [i, p] of probes.entries()) {
    const excerpt = cli('excerpt', '--fp', fps[i], '--run', run);
    if (o.dryRun) { perProbe.push({ id: p.id, expect: p.expect, excerpt }); continue; }
    const prompt = `${instructions}\n\nThe excerpt:\n\n${JSON.stringify(excerpt, null, 2)}`;
    const args = ['-p', prompt, '--model', o.model, '--tools', '', '--strict-mcp-config', '--setting-sources', 'project,local', '--no-session-persistence',
      '--output-format', 'json', '--system-prompt', 'You check one proposal against its own evidence and answer with JSON only.'];
    const r = spawnClaude(args, { cwd: w.empty, env: process.env, encoding: 'utf8', timeout: 5 * 60000, maxBuffer: 16 * 1024 * 1024 }, CLAUDE_CMD);
    /** @type {any} */
    let out = {};
    try { out = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (typeof out.total_cost_usd === 'number') cost += out.total_cost_usd;
    if (r.status !== 0 || out.is_error || typeof out.result !== 'string') {
      perProbe.push({ id: p.id, expect: p.expect, error: `claude exit ${r.status}: ${String(r.stderr || r.stdout).slice(0, 300)}` });
      continue;
    }
    /** @type {any} */
    let a;
    try { a = firstJson(out.result); } catch (e) { perProbe.push({ id: p.id, expect: p.expect, error: String(e) }); continue; }
    const answer = { fp: fps[i], verdict: a.verdict, rows: a.rows, ...(typeof a.cite === 'string' ? { cite: a.cite.slice(0, 300) } : {}), model: o.model };
    answers.push(answer);
    perProbe.push({ id: p.id, expect: p.expect, verdict: a.verdict, rows: (a.rows ?? []).map((/** @type {any} */ x) => `${x.n}:${x.label}`).join(' '), cite: answer.cite });
  }
  if (o.dryRun) {
    console.log(JSON.stringify({ dry_run: true, work, run, probes: perProbe }, null, 2));
  } else {
    const file = join(work, 'answers.json');
    writeFileSync(file, JSON.stringify(answers));
    const recorded = cli('refute', '--run', run, '--file', file, '--by', 'tool:refute-eval');
    const decoys = perProbe.filter((x) => x.expect === 'refuted');
    const seeds = perProbe.filter((x) => x.expect === 'stands');
    const row = {
      ts: new Date().toISOString(), tool: 'refute-eval', model: o.model, fixture_version: JSON.parse(readFileSync(join(FIXTURE, '_expected.json'), 'utf8')).fixture_version,
      decoys_refuted: decoys.filter((x) => x.verdict === 'refuted').length, decoys_total: decoys.length,
      p1_refuted: seeds.filter((x) => x.verdict === 'refuted').length, p1_stands: seeds.filter((x) => x.verdict === 'stands').length, p1_total: seeds.length,
      errors: perProbe.filter((x) => x.error).length, recorded: recorded.recorded, cost_usd: Math.round(cost * 10000) / 10000,
    };
    if (o.evals) appendFileSync(o.evals, JSON.stringify({ ...row, probes: perProbe }) + '\n');
    console.log(JSON.stringify({ row, probes: perProbe, refused: recorded.refused }, null, 2));
  }
} catch (e) {
  failed = true;
  console.error(`refute-eval: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  if (o.keep || failed) console.error(`refute-eval: work folder kept at ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
