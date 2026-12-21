// @ts-check
// The "docs that lie" demo data (docs/concepts/demo-v2-plan.md section 7): three real projects in the demo stack.
//
//   bash tools/demo/restart-stack.sh && node tools/demo/seed-story.mjs
//
// The cards are the real scans' cards, pushed over the real MCP door from COPIES of their skill stores (the stores
// under ~/.dowser and ~/.temper are never written; the copies live in <tmp>/dowser-demo/stores):
//   - Dowser    ~/.dowser/projects/github-com-xkazm04-dowser   its open cards, then its real decisions replayed
//                                                               (accepted -> Accept in the inbox, snoozed -> Snooze)
//   - Personas  the temper store (personas-temper)              every card; the copy turns pushed back to verified
//                                                               so the outbox sends them to this fresh inbox
//   - Plumbline ~/.dowser/projects/github-com-xkazm04-plumbline its first scan
// Then the demo team's history, which is SIMULATED and labelled so on screen: two Personas doc-drift cards about
// file paths are rejected as not-worth-it. The scene rejects a third on camera and calls `learn()`, which runs the
// skill's real loop on the Personas copy (verdicts pull -> ingest -> rules offer -> dowser_reflect_sync), so the
// Learning tab shows "Dowser suggests a rule" because the rule engine drafted it, not because a script wrote it.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { withMcp } from '../../e2e/lib/mcp.mjs';
import { openStore } from '../../skill/scripts/lib/store.mjs';
import { ingestPush, ingestVerdicts, outbox, verdictsCursor } from '../../skill/scripts/lib/sync.mjs';
import { offerRules } from '../../skill/scripts/lib/memory.mjs';
import { exportOffers } from '../../skill/scripts/lib/reflect.mjs';
import { readStack } from './push-real.mjs';

const H = homedir();
/** @typedef {{key: string, name: string, jira: string, src: string, replay?: boolean, reopen?: boolean}} DemoProject */
/** @type {DemoProject[]} */
export const PROJECTS = [
  { key: 'github-com-xkazm04-dowser', name: 'dowser', jira: 'DOW', src: join(H, '.dowser', 'projects', 'github-com-xkazm04-dowser', 'dowser.db'), replay: true },
  { key: 'github-com-xkazm04-personas', name: 'personas', jira: 'PER', src: join(H, '.temper', 'homes', 'personas-temper', 'projects', 'personas-temper', 'dowser.db'), reopen: true },
  { key: 'github-com-xkazm04-plumbline', name: 'plumbline', jira: 'PLB', src: join(H, '.dowser', 'projects', 'github-com-xkazm04-plumbline', 'dowser.db') },
];
export const PERSONAS = PROJECTS[1].key;
/** The demo team's rejections: doc-drift cards whose only lie is a file path in a contributor guide. */
export const PATH_CARDS = {
  seeded: ['templates-docs-moved-paths', 'schedules-engine-file-paths-docs'],
  onCamera: 'cockpit-doc-kinds-and-paths',
};
/** The demo team accepted this one earlier (simulated); the fix scene builds it (Personas DW-170 upstream). */
export const FIX_CARD = 'observability-failure-bar-day-docs';

const STORES = join(tmpdir(), 'dowser-demo', 'stores');
const storeOf = (/** @type {string} */ key) => join(STORES, `${key}.db`);

/** @param {{forge: string}} stack @param {string} key @param {Record<string, unknown>} payload */
async function invoke(stack, key, payload) {
  const r = await fetch(new URL('invoke', stack.forge), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, payload }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || body?.error) throw new Error(`${key}: ${JSON.stringify(body)}`);
  return body?.result ?? body;
}

/** Copies a store (with its WAL) so nothing touches the original. @param {string} src @param {string} dst */
function copyStore(src, dst) {
  for (const ext of ['', '-wal', '-shm']) {
    rmSync(dst + ext, { force: true });
    if (existsSync(src + ext)) copyFileSync(src + ext, dst + ext);
  }
}

/**
 * Pushes every page of one store copy's outbox and ingests each push result, like the skill does.
 * @param {any} mcp @param {any} db @param {{key: string, name: string}} p @returns {Promise<Map<string, string>>} fp -> external_ref
 */
async function pushAll(mcp, db, p) {
  const run = /** @type {any} */ (db.prepare("SELECT id FROM runs WHERE status = 'done' ORDER BY started_at DESC LIMIT 1").get());
  /** @type {Map<string, string>} */
  const refs = new Map();
  for (let page = 0; page < 10; page++) {
    const o = outbox(db, { projectKey: p.key, runId: String(run.id), repoUrl: `https://github.com/xkazm04/${p.name}` });
    if (JSON.parse(o.proposals_json).length === 0) break;
    const { more, ...args } = /** @type {any} */ (o);
    const res = await mcp.tool('dowser_proposals_push', args);
    ingestPush(db, res);
    for (const r of res.results ?? []) if (r.external_ref) refs.set(r.fp, r.external_ref);
    if (!more) break;
  }
  return refs;
}

/** The inbox ref of the card with this topic. @param {any} db @param {Map<string, string>} refs @param {string} topic */
function refOfTopic(db, refs, topic) {
  const row = /** @type {any} */ (db.prepare('SELECT fp FROM proposals WHERE topic = ?').get(topic));
  const ref = row && refs.get(String(row.fp));
  if (!ref) throw new Error(`card ${topic} was not pushed`);
  return ref;
}

/** Seeds the stack. @param {{db: string, forge: string}} stack */
export async function seed(stack) {
  mkdirSync(STORES, { recursive: true });
  /** @type {Record<string, any>} */
  const report = {};
  for (const p of PROJECTS) {
    const file = storeOf(p.key);
    copyStore(p.src, file);
    const db = openStore(file);
    /** @type {{fp: string, status: string}[]} */
    let decided = [];
    try {
      if (p.reopen) db.prepare("UPDATE proposals SET status = 'verified' WHERE status = 'pushed'").run();
      if (p.replay) {
        decided = /** @type {any[]} */ (db.prepare("SELECT fp, status FROM proposals WHERE status IN ('accepted', 'snoozed')").all());
        // sent as open cards first; the inbox then records the same decision the store holds
        db.prepare("UPDATE proposals SET status = 'verified' WHERE status IN ('accepted', 'snoozed')").run();
      }
      db.prepare("DELETE FROM sync_state WHERE key = 'verdicts_cursor'").run();
      const refs = await withMcp(stack.db, (mcp) => pushAll(mcp, db, p));
      await invoke(stack, 'settings.set', { project_key: p.key, jira_project_key: p.jira, issue_type_id: '10001' });
      let accepted = 0;
      let snoozed = 0;
      for (const d of decided) {
        const ref = refs.get(d.fp);
        if (!ref) continue;
        if (d.status === 'accepted') { await invoke(stack, 'verdict.accept', { ref }); accepted++; }
        else { await invoke(stack, 'verdict.snooze', { refs: [ref], note: 'Later: not this quarter' }); snoozed++; }
      }
      /** @type {string[]} */
      const rejected = [];
      if (p.key === PERSONAS) {
        for (const topic of PATH_CARDS.seeded) {
          const ref = refOfTopic(db, refs, topic);
          await invoke(stack, 'verdict.reject', { refs: [ref], reason: 'not-worth-it', note: 'File paths in contributor docs: we fix those when we touch the code' });
          rejected.push(ref);
        }
      }
      /** @type {string | undefined} */
      let fix;
      if (p.key === PERSONAS) {
        fix = refOfTopic(db, refs, FIX_CARD);
        await invoke(stack, 'verdict.accept', { ref: fix, note: 'Support keeps getting this one: people read the unfiltered list as that day' });
      }
      report[p.key] = { pushed: refs.size, accepted, snoozed, rejected, fix };
    } finally { db.close(); }
  }
  return report;
}

/**
 * The skill's learning loop on one store copy, against the stack: pull the team's verdicts, ingest them, draft rule
 * offers from the rejection clusters, and sync the offers to the inbox (dowser_reflect_sync).
 * @param {{db: string}} stack @param {string} [key] @returns {Promise<{verdicts: any[], offers: any[]}>}
 */
export async function learn(stack, key = PERSONAS) {
  const db = openStore(storeOf(key));
  try {
    return await withMcp(stack.db, async (mcp) => {
      const cursor = verdictsCursor(db);
      const pulled = await mcp.tool('dowser_verdicts_pull', cursor ? { project_key: key, cursor } : { project_key: key });
      ingestVerdicts(db, pulled);
      const { offers } = offerRules(db);
      const args = /** @type {any} */ (exportOffers(db, key));
      const { more, ...sync } = args;
      await mcp.tool('dowser_reflect_sync', sync);
      return { verdicts: pulled.verdicts ?? [], offers };
    });
  } finally { db.close(); }
}

if (process.argv[1]?.endsWith('seed-story.mjs')) {
  const stack = readStack();
  if (process.argv.includes('--learn')) process.stdout.write(`${JSON.stringify(await learn(stack), null, 2)}\n`);
  else process.stdout.write(`${JSON.stringify(await seed(stack), null, 2)}\n`);
}
