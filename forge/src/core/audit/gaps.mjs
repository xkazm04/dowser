// @ts-check
// After the tickets: what the code needs that no ticket names. One model call over the code the agents already read; each
// gap needs a quote that holds. The ones that do are filed as ordinary proposals (dowser-proposal/2) through the push path a
// scan uses, when the repository has an inbox the starter may open; otherwise the page offers to make a Jira issue of them.
import { fingerprint } from '../../shared/fingerprint.mjs';
import { TITLE_MAX } from '../../shared/model.mjs';
import { errTag } from '../util.mjs';
import { getInbox } from '../store.mjs';
import { logLine } from '../observe.mjs';
import { pushProposals } from '../push.mjs';
import { repoUrlOf } from './archive.mjs';
import { checkQuote } from './law.mjs';
import { GAP_KINDS, GAP_SYSTEM, GAP_TOOL, gapMessage } from './prompt.mjs';
import { keyTerms, pathWeight, readFile } from './search.mjs';
import { oneLine, sentences } from './text.mjs';
import { CHECK_MODEL, TURN_TOKENS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('./types.mjs').Gap} Gap
 * @typedef {import('./agent.mjs').Read} Read
 * @typedef {Gap & {kind: string, size: string}} Found
 * @typedef {{key: string, title: string, quotes: import('./types.mjs').Quote[], reads: Read[]}} Settled  a ticket of this run that has a verdict
 */

export const GAPS_MAX = 3;
const CODE_CHARS = 24_000;
/** A gap this close to a line that settled a ticket is about that ticket. */
const SAME_PLACE = 5;

/** Added to the gap pass's prompt (prompt.mjs, kept as it was measured). */
const RULES = `More rules
- For each entry first decide covered_by: the key of a ticket in the list that is about the same problem, also when that ticket looks finished, else none. An entry with a key is dropped.
- The title names the problem as a person meets it, not a task: "Merge failure hides that the comment was posted", never "Show the comment after a failed merge" or "Stop ...".
- title and why are read by people who see neither this list nor these rules. Never write about the tickets, this list, or an entry you drop or replace. Leave a weak entry out instead of explaining it.`;

const ITEM = GAP_TOOL.parameters.properties.gaps.items;
/** @type {import('../ports.mjs').ModelTool} */
const TOOL = {
  ...GAP_TOOL,
  parameters: { ...GAP_TOOL.parameters, properties: { gaps: { type: 'array', items: { ...ITEM,
    properties: { covered_by: { type: 'string', description: 'The key of the ticket that is about the same problem, or none.' }, ...ITEM.properties },
    required: ['covered_by', ...ITEM.required] } } } },
};

/** Words about the list the model was given instead of about the product. */
const ABOUT_THE_TASK = /\b(drop(ped|ping)? (it|this|that|the (entry|gap|item))|replac(ed?|ing) (it |this |that )?(below|above)|(see|listed|named|shown) (above|below)|(covered|named|tracked|handled|filed) (already )?(by|in|as|under) (an?|another|the|this|that|one|some|no)( \w+)? tickets?|tickets? (above|below|already|in the list)|no (other )?ticket|this (gap|entry|list)|duplicate of|covered_by|submit_gaps)\b/i;

/**
 * Whether a gap is about something a ticket of this run already names: its line stands by a quote that settled the ticket, or in
 * code read for a ticket whose title shares two of the gap's own terms.
 * @param {{title: string, why: string, path: string, line: number}} g @param {Settled[]} settled
 */
export function alreadyTicketed(g, settled) {
  const near = (/** @type {number} */ from, /** @type {number} */ to) => g.line >= from - SAME_PLACE && g.line <= to + SAME_PLACE;
  const stem = (/** @type {string} */ w) => w.toLowerCase().replace(/(ing|ed|es|s)$/, '');
  const mine = new Set(`${g.title} ${g.why}`.split(/[^\p{L}\p{N}_]+/u).map(stem));
  return settled.some((t) => t.quotes.some((q) => q.path === g.path && near(q.line, q.line + q.text.split('\n').length - 1))
    || (t.reads.some((r) => r.path === g.path && near(r.from, r.to)) && new Set(keyTerms({ title: t.title }).map((k) => stem(k.term)).filter((w) => mine.has(w))).size >= 2));
}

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
 * One model call; answers at most GAPS_MAX gaps whose quote was found and that no ticket of the run names already. @param {import('./agent.mjs').AgentCtx} c
 * @param {{tickets: {key: string, title: string}[], settled: Settled[], notes: string[]}} seen `settled` holds the ones with a verdict @returns {Promise<Found[]>}
 */
export async function findGaps(c, seen) {
  const code = codeRead(c.ix, seen.settled.flatMap((t) => t.reads));
  if (!code) return [];
  const r = await c.turn({
    system: `${GAP_SYSTEM}\n\n${RULES}`, messages: [{ role: 'user', content: gapMessage({ titles: seen.tickets.map((t) => `${t.key}: ${t.title}`), notes: seen.notes, code }) }],
    tools: [TOOL], toolChoice: { name: 'submit_gaps' }, maxTokens: TURN_TOKENS,
  });
  const listed = r.toolCalls.find((t) => t.name === 'submit_gaps')?.args.gaps;
  /** @type {Found[]} */
  const out = [];
  for (const g of Array.isArray(listed) ? listed.slice(0, 6) : []) {
    if (!g || typeof g !== 'object' || out.length >= GAPS_MAX) continue;
    const title = sentences(g.title, TITLE_MAX).replace(/\.$/, '');
    const why = sentences(g.why, 400);
    const q = checkQuote(c.ix.snap.files, { path: g.path, line: g.line, text: g.quote }, c.ix.snap.sizes);
    if (!title || !why || !q.held || !Object.hasOwn(GAP_KINDS, g.kind) || out.some((o) => o.path === q.path && Math.abs(o.line - q.line) <= SAME_PLACE)) continue;
    // Decided here, not left to the model: it once filed an entry that said itself it was covered.
    if (oneLine(g.covered_by, 80).toLowerCase() !== 'none' || ABOUT_THE_TASK.test(`${title}. ${why}`) || seen.tickets.some((t) => `${title} ${why}`.includes(t.key))) continue;
    if (alreadyTicketed({ title, why, path: q.path, line: q.line }, seen.settled)) continue;
    const [lens, kind] = GAP_KINDS[/** @type {keyof typeof GAP_KINDS} */ (g.kind)];
    out.push({ title, why, path: q.path, line: q.line, quote: q.text, lens, kind, size: ['S', 'M', 'L'].includes(g.size) ? g.size : 'M' });
  }
  return out;
}

/** The inbox key the skill gives this repository (skill/scripts/lib/paths.mjs normalizeRemote). @param {string} repo owner/name */
export const inboxKeyOf = (repo) => `github.com/${repo}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * The inbox a run's gaps go to: the repository's own, when it exists already and the person who starts the run may open it.
 * Asked at the start, because the consumer has no person to ask Jira about. A check never makes an inbox: its creator would
 * own it, and anyone can check any public repository.
 * @param {Deps} d @param {string} repo owner/name @param {import('../access.mjs').Access} acc @returns {Promise<string | undefined>}
 */
export async function gapTarget(d, repo, acc) {
  try {
    const inbox = await getInbox(d.db, inboxKeyOf(repo));
    return inbox && (await acc.canSee(inbox)) ? inbox.project_key : undefined;
  } catch (e) {
    if (/** @type {any} */ (e)?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
    logLine(d, { dowser: 'warn', what: 'gap-inbox-not-read', error: errTag(e) });
    return undefined;
  }
}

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
    const key = run.gaps_to;
    if (!key || !(await getInbox(d.db, key))) return gaps;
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
