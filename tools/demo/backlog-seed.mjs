#!/usr/bin/env node
// @ts-check
// backlog-seed - a real backlog for the backlog check: about twenty of Dowser's own proposals as ordinary Jira tickets.
//
//   node tools/demo/backlog-seed.mjs print                        the tickets as JSON on stdout (to create on a dev site)
//   node tools/demo/backlog-seed.mjs local [--db <file>] [--project DWB]   the same tickets in the local Jira (local-forge)
//   node tools/demo/backlog-seed.mjs verify [--ref <commit>]      whether the recorded truth still holds at a commit (default HEAD)
//   node tools/demo/backlog-seed.mjs judge <items.json>           a finished run's items (audit.get) against the truth
//
// The titles and texts are the ones the scans wrote in October and November 2026, from COPIES of the skill stores (the
// stores are never opened, only copied): title, rationale, and the write-up's Summary and Description, word for word. The
// write-up's later sections (flow, impact, evaluation) are left out, as a ticket would not have them. Nothing says what
// became of a ticket.
//
// Which proposals, and what really happened to each, is in .spark/demo/backlog-picks.json, which is gitignored on purpose:
// the check reads this very repository, and a committed list would be its answer sheet. Nothing printed by `print` or stored
// by `local` holds any of it.
//
// Exit codes: 0 done, 1 a ticket or a truth does not hold, 2 bad arguments, 3 a store or the picks file is missing.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { markdownToAdf } from '../../forge/src/core/adf.mjs';
import { DEFAULT_DB } from '../local-forge.mjs';
import { applySeed, localJira, openLocalDb } from '../local-forge/ports.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PICKS = join(ROOT, '.spark', 'demo', 'backlog-picks.json');
/** @type {Record<string, string>} */
const STORES = {
  dowser: join(homedir(), '.dowser', 'projects', 'github-com-xkazm04-dowser', 'dowser.db'),
  temper: join(homedir(), '.temper', 'homes', 'dowser-temper', 'projects', 'dowser-temper', 'dowser.db'),
};

/**
 * @typedef {{path: string, has?: string, lacks?: string}} Fact
 * @typedef {{store: string, title: string, right: string[], commit?: string, what: string, facts: Fact[]}} Pick
 * @typedef {{summary: string, description: string, created_at: string}} Ticket  `description` is Markdown
 */

/** @returns {Pick[]} */
export function readPicks() {
  if (!existsSync(PICKS)) { console.error(`${PICKS} is not on this machine (it is private and never committed)`); process.exit(3); }
  return JSON.parse(readFileSync(PICKS, 'utf8')).tickets;
}

/** @param {string} md @returns {import('../../forge/src/core/ports.mjs').AdfDoc} */
const adf = (md) => ({ type: 'doc', version: 1, content: markdownToAdf(md) });

/** One `## name` section of a write-up. @param {string} body @param {string} name */
const section = (body, name) => new RegExp(`^## ${name}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(body)?.[1].trim() ?? '';

/** The words a ticket must not carry: they would tell what became of it. */
const HINT_RE = /\b(DW-\d+|accepted by|status: (accepted|pushed|verified|snoozed)|fixed in|already (built|done|fixed) in)\b/i;

/** The tickets, in an order that says nothing (by the hash of the title). @param {Pick[]} picks @returns {Ticket[]} */
export function tickets(picks) {
  const dir = mkdtempSync(join(tmpdir(), 'dowser-backlog-'));
  /** @type {Record<string, DatabaseSync>} */
  const dbs = {};
  try {
    for (const [name, src] of Object.entries(STORES)) {
      if (!existsSync(src)) { console.error(`no skill store at ${src}`); process.exit(3); }
      for (const ext of ['', '-wal']) if (existsSync(src + ext)) copyFileSync(src + ext, join(dir, `${name}.db${ext}`));
      dbs[name] = new DatabaseSync(join(dir, `${name}.db`));
    }
    const h = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');
    return picks.map((p) => {
      const rows = /** @type {any[]} */ (dbs[p.store].prepare('SELECT title, rationale, body, created_at FROM proposals WHERE title = ?').all(p.title));
      if (rows.length !== 1) throw new Error(`${rows.length} proposals titled "${p.title}" in the ${p.store} store`);
      const r = rows[0];
      const description = [r.rationale.trim(), section(r.body, 'Summary'), section(r.body, 'Description')].filter(Boolean).join('\n\n');
      const hint = HINT_RE.exec(`${r.title}\n${description}`);
      if (hint) throw new Error(`"${p.title}" names its fate ("${hint[0]}")`);
      return { summary: String(r.title), description, created_at: String(r.created_at) };
    }).sort((a, b) => (h(a.summary) < h(b.summary) ? -1 : 1));
  } finally {
    for (const d of Object.values(dbs)) d.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Puts the tickets into the local Jira; one already there (same project and title) is left alone. @param {string} file @param {string} project @param {Ticket[]} ts */
export async function seedLocal(file, project, ts) {
  mkdirSync(dirname(file), { recursive: true });
  const { raw } = openLocalDb(file);
  try {
    applySeed(raw, { projects: [{ key: project, name: 'Dowser backlog', issue_types: [{ id: '10002', name: 'Task' }] }] });
    /** @type {{key: string, summary: string}[]} */
    const out = [];
    for (const t of ts) {
      const had = /** @type {any} */ (raw.prepare('SELECT key FROM local_jira_issues WHERE project_key = ? AND summary = ?').get(project, t.summary));
      const jira = localJira(raw, () => 'http://127.0.0.1:4710/browse/', () => new Date(t.created_at));
      const key = had ? String(had.key) : (await jira.createIssue({ projectKey: project, issueTypeId: '10002', summary: t.summary, description: adf(t.description) })).key;
      out.push({ key, summary: t.summary });
    }
    return out;
  } finally { raw.close(); }
}

/** The recorded facts against a commit's files. @param {Pick[]} picks @param {string} ref @returns {string[]} what no longer holds */
export function staleTruths(picks, ref) {
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
  /** @type {string[]} */
  const out = [];
  for (const p of picks) {
    if (p.commit) try { git('merge-base', '--is-ancestor', p.commit, ref); } catch { out.push(`${p.title}: ${p.commit} is not in ${ref}`); }
    for (const f of p.facts) {
      let text;
      try { text = git('show', `${ref}:${f.path}`); } catch { out.push(`${p.title}: no ${f.path} at ${ref}`); continue; }
      if (f.has && !new RegExp(f.has).test(text)) out.push(`${p.title}: ${f.path} no longer has /${f.has}/`);
      if (f.lacks && new RegExp(f.lacks).test(text)) out.push(`${p.title}: ${f.path} now has /${f.lacks}/, the ticket may be built`);
    }
  }
  return out;
}

/**
 * A run's items against the truth, for the film's assertions. `false_built` is the one that must be empty.
 * @param {Pick[]} picks @param {{title: string, verdict?: string}[]} items
 */
export function judge(picks, items) {
  const rows = items.flatMap((i) => { const p = picks.find((x) => x.title === i.title); return p && i.verdict ? [{ title: i.title, said: i.verdict, right: p.right, ok: p.right.includes(i.verdict) }] : []; });
  return { judged: rows.length, right: rows.filter((r) => r.ok).length, false_built: rows.filter((r) => r.said === 'built' && !r.ok).map((r) => r.title), wrong: rows.filter((r) => !r.ok) };
}

/** @param {string[]} argv */
async function main(argv) {
  const [cmd, ...rest] = argv;
  const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => { const i = rest.indexOf(name); return i < 0 ? fallback : rest[i + 1]; };
  if (cmd === 'print') {
    console.log(JSON.stringify({ issue_type: 'Task', issues: tickets(readPicks()).map((t) => ({ summary: t.summary, description: t.description, description_adf: adf(t.description) })) }, null, 2));
    return 0;
  }
  if (cmd === 'local') {
    const made = await seedLocal(resolve(opt('--db', DEFAULT_DB)), opt('--project', 'DWB'), tickets(readPicks()));
    for (const m of made) console.log(`${m.key}  ${m.summary}`);
    return 0;
  }
  if (cmd === 'verify') {
    const picks = readPicks();
    const stale = staleTruths(picks, opt('--ref', 'HEAD'));
    for (const s of stale) console.log(`STALE ${s}`);
    console.log(`${picks.length} tickets, ${stale.length} facts no longer hold`);
    return stale.length ? 1 : 0;
  }
  if (cmd === 'judge' && rest[0]) {
    const items = JSON.parse(readFileSync(rest[0], 'utf8'));
    const j = judge(readPicks(), Array.isArray(items) ? items : items.items);
    console.log(JSON.stringify(j, null, 2));
    return j.false_built.length ? 1 : 0;
  }
  console.error('usage: backlog-seed.mjs print | local [--db <file>] [--project <KEY>] | verify [--ref <commit>] | judge <items.json>');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
