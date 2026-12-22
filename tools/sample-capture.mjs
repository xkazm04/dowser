#!/usr/bin/env node
// @ts-check
// sample-capture - builds the Forge app's sample inbox (forge/src/sample/self-scan.json, `dowser-sample/1`) from a
// normal Dowser scan of Dowser's own public repository, so a judge without a local skill can load a real scan
// (forge/src/core/sample.mjs replays it through the app's own push code).
//
//   node tools/sample-capture.mjs --home <DOWSER_HOME> --repo <scanned checkout> [--run <id>]
//                                 --repo-url https://github.com/xkazm04/dowser --out forge/src/sample/self-scan.json
//     --home      the Dowser home the scan wrote to (a dogfood run's temp home, or a --campaign folder)
//     --repo      the checkout that was scanned (the dogfood clone, kept with --keep): its project key finds the
//                 store, and its git history measures the areas
//     --run       the run to capture (default: the newest done run)
//     --repo-url  the public web URL the evidence links point at (forced: a dogfood clone's origin is a local path)
//     --out       where the file goes; never inside --repo
//     --repo-only drop every evidence row that does not live in the repository (keeps code, doc and git; drops
//                 ticket, page, goal and anything else, quote and link with it), in the new run and in --base, and
//                 drop a card left with no evidence, or whose own text still names a removed row's ref (its case
//                 rests on a source the sample no longer shows), with its delivery entry. The sample is public: a
//                 dogfood world's tickets and pages link to a site nobody else can open. A flag, takes no value.
//     --base      an existing sample file (dowser-sample/1 or /2): the captured scan is APPENDED to it as a later run
//                 (`dowser-sample/2` `runs`), for the sample's second act (`sample.next`). The new run carries
//                 `deliveries_json`: the skill's quote re-check (lib/verify.mjs findQuote) of every card of the earlier
//                 runs at the new run's head commit, with the evidence keys of the quotes no longer found (`gone`). It
//                 refuses to write when an earlier card has no quoted code/doc line to re-check, and reports the fp
//                 overlap between the runs.
//
// What it reads, through the skill's own modules (nothing re-implemented, nothing written to the store or the repo):
//  - the cards: every proposal in status verified OR pushed whose last run is the captured run, ranked and reserve,
//    each as the record the outbox sends (lib/sync.mjs `proposalRecord`), quotes included (the sample is public
//    code), store-owned fields dropped and status `verified`. The outbox itself is not reused: it skips a pushed
//    card whose evidence did not grow and records what it sent in sync_state, and the sample needs every card;
//  - the kinds of each lens a card uses, from the lens packs (lib/memory.mjs `loadLensPack`), as lens_kinds_json;
//  - the areas the `areas` command would push (lib/sync.mjs `areas`), at the run's head commit;
//  - the trust `reflect export` would sync (lib/reflect.mjs `exportOffers`), when the store has any.
// Every record and area is then checked as the Forge push checks it (forge/src/core push.mjs `checkRecord`,
// areas.mjs `areaProblem`), so a file this writes loads. Output is deterministic for a given store: fixed key order,
// cards sorted by lens, MVP first, ranked before reserve, score desc, then fp.
//
// Exit codes: 0 written, 2 bad arguments, 3 the store, the run or a card is unusable.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LENSES, STORE_OWNED, isOneOf } from '../skill/scripts/lib/model.mjs';
import { dbPath, isInside, projectKey, repoRoot } from '../skill/scripts/lib/paths.mjs';
import { checkRecord, parseLensKinds, webRepoUrl } from '../forge/src/core/push.mjs';
import { areaProblem } from '../forge/src/core/areas.mjs';

/** @typedef {Record<string, any>} Obj */

export const SAMPLE_SCHEMA = 'dowser-sample/1';
export const SAMPLE_SCHEMA_2 = 'dowser-sample/2';

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo-only') { o['repo-only'] = 'yes'; continue; }
    if (!['--home', '--repo', '--run', '--repo-url', '--out', '--base'].includes(a)) throw new Error(`unknown argument ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    o[a.slice(2)] = v;
    i++;
  }
  for (const k of ['home', 'repo', 'repo-url', 'out']) if (!o[k]) throw new Error(`--${k} is required`);
  if (/\/\/[^/]*@/.test(o['repo-url']) || !webRepoUrl(o['repo-url'])) throw new Error('--repo-url must be an https:// (or http://) web URL without credentials');
  return { home: resolve(o.home), repo: resolve(o.repo), run: o.run, repoUrl: o['repo-url'], out: resolve(o.out), ...(o.base ? { base: resolve(o.base) } : {}),
    ...(o['repo-only'] ? { repoOnly: true } : {}) };
}

/** @param {unknown} lens @returns {number} */
const lensIdx = (lens) => /** @type {readonly unknown[]} */ (LENSES).indexOf(lens);

/** Sort rank of a card: lens order, MVP first, ranked before reserve, score desc, fp. @param {Obj} a @param {Obj} b */
const byRank = (a, b) => lensIdx(a.lens) - lensIdx(b.lens)
  || (b.mvp === true ? 1 : 0) - (a.mvp === true ? 1 : 0)
  || (a.band === 'reserve' ? 1 : 0) - (b.band === 'reserve' ? 1 : 0)
  || (typeof b.score === 'number' ? b.score : -Infinity) - (typeof a.score === 'number' ? a.score : -Infinity)
  || (a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0);

/**
 * Builds the `dowser-sample/1` document from the scan's store. Read-only.
 * @param {{home: string, repo: string, run?: string, repoUrl: string}} o
 * @returns {Promise<Obj>}
 */
export async function capture(o) {
  process.env.DOWSER_HOME = o.home;
  const store = await import('../skill/scripts/lib/store.mjs');
  const syncLib = await import('../skill/scripts/lib/sync.mjs');
  const reflectLib = await import('../skill/scripts/lib/reflect.mjs');
  const { loadLensPack } = await import('../skill/scripts/lib/memory.mjs');
  const root = repoRoot(o.repo);
  const file = dbPath(root);
  if (!existsSync(file)) throw Object.assign(new Error(`no Dowser store at ${file} (check --home and --repo)`), { exit: 3 });
  const db = store.openStore(file);
  try {
    const runId = o.run ?? store.lastDoneRun(db)?.id;
    const run = runId ? store.getRun(db, String(runId)) : undefined;
    if (!run) throw Object.assign(new Error(o.run ? `run ${o.run} does not exist` : 'the store has no done run'), { exit: 3 });
    if (run.status !== 'done') throw Object.assign(new Error(`run ${run.id} is ${run.status}, not done`), { exit: 3 });
    if (typeof run.head_sha !== 'string') throw Object.assign(new Error(`run ${run.id} has no head commit`), { exit: 3 });
    const pk = projectKey(root);

    const fps = /** @type {Obj[]} */ (db.prepare("SELECT fp FROM proposals WHERE status IN ('verified', 'pushed') AND last_run_id = ?").all(run.id)).map((r) => String(r.fp));
    if (fps.length === 0) throw Object.assign(new Error(`run ${run.id} kept no verified or pushed card`), { exit: 3 });
    const proposals = fps.map((fp) => {
      const rec = syncLib.proposalRecord(db, fp);
      /** @type {Obj} */
      const out = {};
      for (const [k, v] of Object.entries(rec)) if (!STORE_OWNED.includes(k)) out[k] = v;
      out.status = 'verified';
      return out;
    }).sort(byRank);

    const lenses = [...new Set(proposals.map((p) => String(p.lens)))].filter((l) => isOneOf(LENSES, l)).sort((a, b) => lensIdx(a) - lensIdx(b));
    const lensKindsJson = JSON.stringify(Object.fromEntries(lenses.map((l) => [l, loadLensPack(l).kinds])));
    const areas = JSON.parse(syncLib.areas(db, { root, projectKey: pk, runId: String(run.id) }).areas_json);
    const trustJson = reflectLib.exportOffers(db, pk).trust_json;

    const kinds = /** @type {Record<string, string[]>} */ (parseLensKinds({ lens_kinds_json: lensKindsJson }));
    for (const p of proposals) {
      const c = checkRecord(p, kinds);
      if (!c.ok) throw Object.assign(new Error(`card ${p.fp} would be refused by Forge: ${c.why}`), { exit: 3 });
    }
    for (const a of areas) {
      const why = areaProblem(a);
      if (why) throw Object.assign(new Error(`area ${a?.path} would be refused by Forge: ${why}`), { exit: 3 });
    }
    /** @type {Obj} */
    const source = { repo_url: o.repoUrl, head_sha: run.head_sha, scanned_at: String(run.finished_at ?? run.started_at), run_id: String(run.id) };
    if (typeof run.harness === 'string') source.harness = run.harness;
    if (typeof run.model === 'string') source.model = run.model;
    return {
      schema: SAMPLE_SCHEMA, source, lens_kinds_json: lensKindsJson, proposals, areas,
      ...(typeof trustJson === 'string' ? { trust_json: trustJson } : {}),
    };
  } finally {
    db.close();
  }
}

/**
 * Appends a captured run to a base sample as its next later run (dowser-sample/2): the run's cards and areas, and the
 * quote re-check of every earlier card at the run's head (`findQuote` against the scanned checkout at that commit).
 * @param {Obj} base  a dowser-sample/1 or /2 document
 * @param {Obj} doc  a capture() result (dowser-sample/1 shape) of the later run
 * @param {string} root  the scanned checkout (it must hold the run's head commit)
 * @returns {Promise<{doc: Obj, overlap: string[], states: Record<string, number>}>}
 */
export async function appendRun(base, doc, root) {
  if (base?.schema !== SAMPLE_SCHEMA && base?.schema !== SAMPLE_SCHEMA_2) throw Object.assign(new Error('--base is not a dowser-sample/1 or /2 file'), { exit: 2 });
  const { findQuote } = await import('../skill/scripts/lib/verify.mjs');
  const { evidenceKey } = await import('../forge/src/shared/fingerprint.mjs');
  const runs = Array.isArray(base.runs) ? base.runs : [];
  if ([base.source.run_id, ...runs.map((/** @type {Obj} */ r) => r.source.run_id)].includes(doc.source.run_id)) {
    throw Object.assign(new Error(`run ${doc.source.run_id} is already in --base`), { exit: 3 });
  }
  /** @type {Map<string, Obj>} the newest record of every earlier card */
  const earlier = new Map();
  for (const p of [...base.proposals, ...runs.flatMap((/** @type {Obj} */ r) => r.proposals)]) earlier.set(String(p.fp), p);
  /** @type {Record<string, number>} */
  const states = { present: 0, partly: 0, resolved: 0 };
  const deliveries = [...earlier.values()].map((p) => {
    const quoted = (p.evidence ?? []).filter((/** @type {Obj} */ e) => (e.type === 'code' || e.type === 'doc') && typeof e.quote === 'string' && e.quote.trim());
    if (!quoted.length) throw Object.assign(new Error(`earlier card ${p.fp} has no quoted code or doc line to re-check; the second act needs every one`), { exit: 3 });
    const gone = quoted.filter((/** @type {Obj} */ e) => !findQuote(root, e.ref, e.quote, { rev: doc.source.head_sha }).found).map((/** @type {Obj} */ e) => evidenceKey(/** @type {any} */ (e)).key);
    const found = quoted.length - gone.length;
    const state = found === quoted.length ? 'present' : found === 0 ? 'resolved' : 'partly';
    states[state]++;
    return { fp: String(p.fp), state, found, total: quoted.length, checked_at: doc.source.scanned_at, head_sha: doc.source.head_sha, ...(gone.length ? { gone } : {}) };
  });
  const overlap = doc.proposals.map((/** @type {Obj} */ p) => String(p.fp)).filter((/** @type {string} */ fp) => earlier.has(fp));
  const next = { source: doc.source, lens_kinds_json: doc.lens_kinds_json, proposals: doc.proposals, areas: doc.areas, deliveries_json: JSON.stringify(deliveries) };
  return { doc: { ...base, schema: SAMPLE_SCHEMA_2, runs: [...runs, next] }, overlap, states };
}

/** Evidence types that live in the scanned repository: the only ones a public sample keeps under --repo-only. */
export const REPO_EVIDENCE = Object.freeze(['code', 'doc', 'git']);

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The refs of removed evidence rows that a card's own words still name (title, rationale, body, the *_why lines,
 * doc_impact: every field but the evidence list), matched as whole tokens. A card that names one argues from a
 * source the public sample no longer shows. @param {Obj} card @param {string[]} refs @returns {string[]}
 */
export function namedRefs(card, refs) {
  const { evidence: _evidence, ...words } = card;
  const text = JSON.stringify(words);
  return [...new Set(refs)].filter((ref) => ref && new RegExp(`(^|[^A-Za-z0-9_-])${escapeRe(ref)}(?![A-Za-z0-9_-])`).test(text));
}

/**
 * Strips every non-repo evidence row (ticket, page, goal, ...) from a sample document's cards, the base run and every
 * later run, and drops a card left with none, or whose text still names a removed row's ref (its case rests on a
 * source the public sample no longer shows), with its entry in any run's deliveries_json. A run that loses cards
 * keeps lens_kinds_json only for the lenses its cards still use. Pure: returns a new document.
 * @param {Obj} doc  a dowser-sample/1 or /2 document
 * @returns {{doc: Obj, removed: {fp: string, type: string, ref: string}[], dropped: string[], named: Record<string, string[]>}}
 */
export function repoOnly(doc) {
  /** @type {{fp: string, type: string, ref: string}[]} */
  const removed = [];
  /** @type {string[]} */
  const dropped = [];
  /** @type {Record<string, string[]>} fp -> the removed refs its text still names */
  const named = {};
  const strip = (/** @type {Obj[]} */ cards) => cards.flatMap((p) => {
    /** @type {string[]} */
    const gone = [];
    const evidence = (p.evidence ?? []).filter((/** @type {Obj} */ e) => {
      const keep = REPO_EVIDENCE.includes(e.type);
      if (!keep) { removed.push({ fp: String(p.fp), type: String(e.type), ref: String(e.ref) }); gone.push(String(e.ref)); }
      return keep;
    });
    const names = namedRefs(p, gone);
    if (names.length) named[String(p.fp)] = names;
    if (!evidence.length || names.length) { dropped.push(String(p.fp)); return []; }
    return [{ ...p, evidence }];
  });
  /** @param {Obj} run @param {Obj[]} kept */
  const kinds = (run, kept) => {
    if (typeof run.lens_kinds_json !== 'string' || kept.length === (run.proposals ?? []).length) return {};
    const used = new Set(kept.map((p) => String(p.lens)));
    return { lens_kinds_json: JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(run.lens_kinds_json)).filter(([l]) => used.has(l)))) };
  };
  const proposals = strip(doc.proposals ?? []);
  /** @type {Obj[] | undefined} */
  const runs = Array.isArray(doc.runs) ? doc.runs.map((/** @type {Obj} */ r) => {
    const kept = strip(r.proposals ?? []);
    return { ...r, ...kinds(r, kept), proposals: kept };
  }) : undefined;
  if (runs && dropped.length) {
    for (const r of runs) {
      if (typeof r.deliveries_json !== 'string') continue;
      r.deliveries_json = JSON.stringify(JSON.parse(r.deliveries_json).filter((/** @type {Obj} */ d) => !dropped.includes(String(d.fp))));
    }
  }
  return { doc: { ...doc, ...kinds(doc, proposals), proposals, ...(runs ? { runs } : {}) }, removed, dropped, named };
}

/** @param {string[]} argv */
async function main(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let o;
  try { o = parseArgs(argv); } catch (e) {
    console.error(`sample-capture: ${/** @type {Error} */ (e).message}`);
    console.error('usage: sample-capture.mjs --home <DOWSER_HOME> --repo <scanned checkout> [--run <id>] --repo-url <https or http url> --out <file> [--base <sample file>] [--repo-only]');
    process.exit(2);
  }
  if (isInside(o.repo, o.out)) { console.error(`sample-capture: --out ${o.out} is inside the scanned checkout ${o.repo}; write it elsewhere`); process.exit(2); }
  try {
    let doc = await capture(o);
    if (o.base) {
      const added = await appendRun(JSON.parse(readFileSync(o.base, 'utf8')), doc, repoRoot(o.repo));
      console.error(`sample-capture: later run ${doc.source.run_id}: ${doc.proposals.length} cards, ${added.overlap.length} re-found from earlier runs (${added.overlap.join(', ') || 'none'}); `
        + `earlier cards at ${doc.source.head_sha.slice(0, 7)}: ${JSON.stringify(added.states)}`);
      doc = added.doc;
    }
    if (o.repoOnly) {
      const r = repoOnly(doc);
      const named = Object.entries(r.named).map(([fp, refs]) => `${fp} names ${refs.join(' ')}`);
      console.error(`sample-capture: --repo-only removed ${r.removed.length} non-repo evidence row(s)${r.dropped.length ? `, dropped ${r.dropped.length} card(s) (${r.dropped.join(', ')})` : ''}`
        + `${named.length ? `; text still naming a removed source: ${named.join('; ')}` : ''}`);
      doc = r.doc;
    }
    mkdirSync(dirname(o.out), { recursive: true });
    writeFileSync(o.out, `${JSON.stringify(doc, null, 2)}\n`);
    console.error(`sample-capture: ${doc.proposals.length} cards, ${doc.areas.length} areas${doc.trust_json ? ', trust' : ''} from run ${doc.source.run_id} at ${doc.source.head_sha}${doc.runs ? ` + ${doc.runs.length} later run(s)` : ''} -> ${o.out}`);
  } catch (e) {
    const err = /** @type {any} */ (e);
    console.error(`sample-capture: ${err?.message ?? err}`);
    process.exit(err?.exit === 2 ? 2 : 3);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
