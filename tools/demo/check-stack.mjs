#!/usr/bin/env node
// @ts-check
// check-stack - the local Forge core holding the demo backlog and one recorded backlog check, for filming (film/check).
//
//   node tools/demo/check-stack.mjs <recording.json>    serves it until Ctrl+C and prints the address
//
// The database is new, in the OS temp folder, and gone when the stack stops. The tickets are the real demo tickets
// (backlog-seed.mjs), the run is the recorded one row for row, and a recording whose tickets are not these is refused.
// The model port answers nothing: a filming day can never start a paid check by accident.
//
// Exit codes: 0 stopped, 1 the recording does not fit the tickets, 2 bad arguments.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deciderOf } from '../../forge/src/core/verdicts.mjs';
import { localForge, serveHttp } from '../local-forge.mjs';
import { DEFAULT_ACCOUNT } from '../local-forge/ports.mjs';
import { readPicks, seedLocal, tickets } from './backlog-seed.mjs';

/** @typedef {import('./record-run.mjs').Recording} Recording */

/** The recorded run as the rows the core reads: started by the local person, who administers the project. @param {import('node:sqlite').DatabaseSync} raw @param {Recording} rec */
export function importRun(raw, { run, items, gaps, events }) {
  /** @param {string} table @param {Record<string, unknown>} row an absent value is left out, so its column stays NULL */
  const put = (table, row) => {
    const set = Object.entries(row).filter(([, v]) => v !== undefined);
    raw.prepare(`INSERT INTO ${table} (${set.map(([k]) => k).join(', ')}) VALUES (${set.map(() => '?').join(', ')})`).run(.../** @type {any[]} */ (set.map(([, v]) => v)));
  };
  const text = (/** @type {unknown} */ v) => (v === undefined ? undefined : JSON.stringify(v));
  put('audit_runs', { id: run.id, source: run.source, jira_project: run.jira_project, repo: run.repo, head_sha: run.head_sha, status: run.status, started_by: deciderOf(DEFAULT_ACCOUNT), trusted: 1,
    started_at: run.started_at, finished_at: run.finished_at, tickets: run.tickets, counts_json: text(run.counts), usage_json: text(run.usage), gaps_json: text(gaps) });
  items.forEach((i, ord) => put('audit_items', { run_id: run.id, ticket_key: i.key, ord, title: i.title, body: i.body, url: i.url, verdict: i.verdict, confidence: i.confidence,
    headline: i.headline, quotes_json: text(i.quotes), struck: i.struck, checked_at: run.finished_at }));
  for (const e of events) put('audit_events', { run_id: run.id, seq: e.seq, at_ms: e.at_ms, type: e.type, data_json: JSON.stringify(e.data) });
}

/** @param {Recording} rec @returns {Promise<{url: string, port: number, stop: () => void}>} */
export async function startCheckStack(rec) {
  const dir = mkdtempSync(join(tmpdir(), 'dowser-check-stack-')), file = join(dir, 'forge.db');
  const clean = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  try {
    const seeded = new Map((await seedLocal(file, String(rec.run.jira_project), tickets(readPicks()))).map((t) => [t.key, t.summary]));
    const strange = rec.items.filter((i) => seeded.get(i.key) !== i.title);
    if (strange.length) throw new Error(`the recording holds tickets the demo backlog does not: ${strange.map((i) => i.key).join(', ')}`);
    const refuse = async () => { throw new Error('the filming stack has no model: nothing here may start a check'); };
    const forge = localForge({ db: file, ports: { model: /** @type {any} */ (new Proxy({}, { get: (_, k) => (k === 'then' || k === 'close' ? undefined : refuse), has: () => false })) } });
    importRun(forge.raw, rec);
    const server = await serveHttp({ forge, port: 0 });
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    forge.site.browseBase = `http://127.0.0.1:${port}/browse/`;
    return { url: `http://127.0.0.1:${port}`, port, stop: () => { server.closeAllConnections(); server.close(); forge.close(); clean(); } };
  } catch (e) { try { clean(); } catch { /* the first failure is the one to tell */ } throw e; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node tools/demo/check-stack.mjs <recording.json>'); process.exit(2); }
  try {
    const stack = await startCheckStack(JSON.parse(readFileSync(resolve(file), 'utf8')));
    console.log(`the demo backlog and its recorded check: ${stack.url} (Ctrl+C stops it)`);
    process.once('SIGINT', () => { stack.stop(); process.exit(0); });
  } catch (e) { console.error(`check-stack: ${/** @type {Error} */ (e).message}`); process.exit(1); }
}
