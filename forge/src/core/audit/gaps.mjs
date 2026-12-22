// @ts-check
// After the tickets: what the code needs that no ticket names. One model call over the code the agents already read; each
// gap needs a quote that holds, and the ones that do are filed as ordinary proposals (dowser-proposal/2) in the
// repository's inbox, through the same push path a scan uses.
import { fingerprint } from '../../shared/fingerprint.mjs';
import { TITLE_MAX } from '../../shared/model.mjs';
import { errTag } from '../util.mjs';
import { getInbox } from '../store.mjs';
import { logLine } from '../observe.mjs';
import { pushProposals } from '../push.mjs';
import { repoUrlOf } from './archive.mjs';
import { checkQuote } from './law.mjs';
import { GAP_KINDS, GAP_SYSTEM, GAP_TOOL, gapMessage } from './prompt.mjs';
import { pathWeight, readFile } from './search.mjs';
import { oneLine } from './text.mjs';
import { CHECK_MODEL, TURN_TOKENS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('./types.mjs').Gap} Gap
 * @typedef {import('./agent.mjs').Read} Read
 * @typedef {Gap & {kind: string, size: string}} Found
 */

export const GAPS_MAX = 3;
const CODE_CHARS = 24_000;

/**
 * The code to show again: what the agents read, product code first, up to CODE_CHARS. @param {import('./search.mjs').RepoIndex} ix @param {Read[]} reads
 */
function codeRead(ix, reads) {
  /** @type {Map<string, Read>} */
  const byPath = new Map();
  for (const r of reads) {
    const old = byPath.get(r.path);
    byPath.set(r.path, old ? { path: r.path, from: Math.min(old.from, r.from), to: Math.max(old.to, r.to) } : { ...r });
  }
  const out = [];
  let left = CODE_CHARS;
  for (const r of [...byPath.values()].sort((a, b) => pathWeight(b.path) - pathWeight(a.path))) {
    const { text } = readFile(ix, { path: r.path, from: r.from, to: Math.min(r.to, r.from + 119) });
    if (text.length > left) continue;
    left -= text.length;
    out.push(text);
  }
  return out.join('\n\n');
}

/**
 * One model call; answers at most GAPS_MAX gaps whose quote was found. @param {import('./agent.mjs').AgentCtx} c
 * @param {{titles: string[], notes: string[], reads: Read[]}} seen @returns {Promise<Found[]>}
 */
export async function findGaps(c, seen) {
  const code = codeRead(c.ix, seen.reads);
  if (!code) return [];
  const r = await c.turn({
    system: GAP_SYSTEM, messages: [{ role: 'user', content: gapMessage({ titles: seen.titles, notes: seen.notes, code }) }],
    tools: [GAP_TOOL], toolChoice: { name: 'submit_gaps' }, maxTokens: TURN_TOKENS,
  });
  const listed = r.toolCalls.find((t) => t.name === 'submit_gaps')?.args.gaps;
  /** @type {Found[]} */
  const out = [];
  for (const g of Array.isArray(listed) ? listed.slice(0, 6) : []) {
    if (!g || typeof g !== 'object' || out.length >= GAPS_MAX) continue;
    const title = oneLine(g.title, TITLE_MAX);
    const why = oneLine(g.why, 400);
    const q = checkQuote(c.ix.snap.files, { path: g.path, line: g.line, text: g.quote }, c.ix.snap.sizes);
    if (!title || !why || !q.held || !Object.hasOwn(GAP_KINDS, g.kind) || out.some((o) => o.path === q.path && o.line === q.line)) continue;
    const [lens, kind] = GAP_KINDS[/** @type {keyof typeof GAP_KINDS} */ (g.kind)];
    out.push({ title, why, path: q.path, line: q.line, quote: q.text, lens, kind, size: ['S', 'M', 'L'].includes(g.size) ? g.size : 'M' });
  }
  return out;
}

/** The inbox key the skill gives this repository (skill/scripts/lib/paths.mjs normalizeRemote). @param {string} repo owner/name */
export const inboxKeyOf = (repo) => `github.com/${repo}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * May a check started by this person file into the repository's inbox? There is no person to ask Jira about here, so only what
 * the start already settled counts: no inbox yet; one they made that follows no Jira project; or one that follows the very
 * project they had to be able to browse to start this run (core/access.mjs canSee).
 * @param {import('../store.mjs').InboxRow | undefined} inbox @param {import('../ports.mjs').Row} run
 */
const mayFile = (inbox, run) => !inbox || (inbox.jira_project_key ? inbox.jira_project_key === run.jira_project : inbox.created_by === run.started_by);

/** @param {Found} g @param {string} model */
function proposalOf(g, model) {
  const ref = `${g.path}:${g.line}`;
  const topic = g.title;
  const anchors = [g.path];
  return {
    fp: fingerprint({ lens: g.lens, kind: g.kind, topic, anchors }, [g.kind]), lens: g.lens, kind: g.kind, topic, anchors, title: g.title, rationale: g.why,
    body: `## Summary\n${g.title}.\n\n## Description\n${g.why}\n\n## Flow\n- Open \`${ref}\`\n- Confirm what the quoted line does\n- Fix it, or reject this card with the reason\n\n## Expected impact\nNot measured. ${g.why}\n\n## Evaluation\nThe quoted line at \`${ref}\` no longer shows the problem.`,
    evidence: [{ type: 'code', ref, quote: g.quote }],
    effort: { size: g.size, basis: ['a rough guess from reading the quoted code once'] },
    confidence: 'low', confidence_why: 'Seen once, by a backlog check. The quoted line was found in the file; the effect was not tried.',
    provenance: { lens_version: 'backlog-check-1', model, harness: 'forge' }, status: 'verified',
  };
}

/**
 * Files the gaps as proposals and gives each its inbox ref. A gap that could not be filed keeps no `ref`; the page then offers
 * to make an issue of it. Never throws.
 * @param {Deps} d @param {import('../ports.mjs').Row} run @param {string} headSha @param {Found[]} found @returns {Promise<Gap[]>}
 */
export async function fileGaps(d, run, headSha, found) {
  const gaps = found.map(({ kind, size, ...g }) => /** @type {Gap} */ (g));
  if (!found.length) return gaps;
  try {
    const key = inboxKeyOf(run.repo);
    if (!mayFile(await getInbox(d.db, key), run)) return gaps;
    const out = await pushProposals(d, {
      project_key: key, run_id: String(run.id), repo_url: repoUrlOf(run.repo), head_sha: headSha,
      proposals_json: JSON.stringify(found.map((g) => proposalOf(g, CHECK_MODEL))),
    }, String(run.started_by).replace(/^forge:/, ''));
    for (const [i, r] of out.results.entries()) {
      if (r.external_ref) gaps[i].ref = r.external_ref;
      else logLine(d, { dowser: 'warn', what: 'gap-not-filed', result: r.result });
    }
  } catch (e) {
    logLine(d, { dowser: 'warn', what: 'gaps-not-filed', error: errTag(e) });
  }
  return gaps;
}
