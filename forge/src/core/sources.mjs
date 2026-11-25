// @ts-check
// The three read tools (forge-mcp-2 "Read tools"): validate the scalar inputs, build JQL / CQL, call the
// Sources port, and return `{items}`. The port does the HTTP and maps the payloads (adapters/atlassian.mjs).
import { adfToText, trimText } from './adf.mjs';
import { AppError, ISSUE_KEY_RE, errTag, isIso, needStr, omitAbsent, optStr } from './util.mjs';

/**
 * @typedef {import('./ports.mjs').Deps} Deps
 * @typedef {import('./types.mjs').SourcesOutput} SourcesOutput
 * @typedef {import('./types.mjs').SourceItem} SourceItem
 */

/** Forge's cap on `limit` for tickets (the contract recommends 50). */
export const TICKETS_MAX = 50;
/** Pages per search (the pages tool has no limit input). */
export const PAGES_MAX = 25;
/** Body text is trimmed to about this many characters. */
export const BODY_MAX = 2000;

/**
 * Free-text terms: `a OR b` means any of them; quotes are dropped.
 * @param {string} q
 * @returns {string[]}
 */
export function terms(q) {
  return q.split(/\s+OR\s+/).map((t) => t.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * `(text ~ "a" OR text ~ "b")` - one clause per term, so `OR` works whatever the text-search engine does with
 * operators inside a quoted string. Valid in both JQL and CQL.
 * @param {string[]} ts
 * @returns {string}
 */
export const textClause = (ts) => `(${ts.map((t) => `text ~ "${t}"`).join(' OR ')})`;

/**
 * An ISO timestamp as a JQL date literal (`"2026-09-01 00:00"`, UTC wall time).
 * @param {string} iso
 * @returns {string}
 */
export function jqlDate(iso) {
  const d = new Date(iso).toISOString();
  return `"${d.slice(0, 10)} ${d.slice(11, 16)}"`;
}

/** The issue fields the tickets search requests (ticketItem reads exactly these). */
export const TICKET_FIELDS = ['summary', 'description', 'labels', 'components', 'created'];

/**
 * The non-empty strings of a Jira list field (`labels` are strings, `components` are `{name}` objects), or
 * undefined when there are none - an absent list is an omitted key, never `[]`.
 * @param {unknown} v
 * @returns {string[] | undefined}
 */
function names(v) {
  if (!Array.isArray(v)) return undefined;
  const out = v.map((x) => String(x && typeof x === 'object' ? x.name ?? '' : x ?? '').trim()).filter(Boolean);
  return out.length ? out : undefined;
}

/**
 * One `/rest/api/3/search/jql` issue as a ticket source item. `labels`, `components` and `created_at` are omitted
 * when Jira has none (forge-mcp-2 `dowser_sources_tickets`). Pure, so the mapping is tested without @forge/api.
 * @param {any} issue
 * @param {string} site the site base URL (no trailing slash)
 * @returns {SourceItem}
 */
export function ticketItem(issue, site) {
  const f = issue?.fields ?? {};
  const created = f.created ? new Date(f.created) : undefined;
  return /** @type {SourceItem} */ (omitAbsent({
    ref: String(issue.key), title: String(f.summary ?? ''), url: `${site}/browse/${issue.key}`,
    body: trimText(adfToText(f.description ?? ''), BODY_MAX),
    created_at: created && !Number.isNaN(created.getTime()) ? created.toISOString() : undefined,
    labels: names(f.labels),
    components: names(f.components),
  }));
}

/**
 * A Teamwork Graph goal node as a source item. Field names are read defensively (TWG's `AtlassianGoal` shape is in
 * preview): name|displayName, url|link, status|state. The reference page lists no status, only `archived`, which becomes one.
 * @param {any} g
 * @returns {SourceItem | undefined}
 */
function goalItem(g) {
  const d = g?.data ?? g;
  const ref = d?.id ?? g?.id;
  if (!ref) return undefined;
  const title = d.name ?? d.displayName ?? String(ref);
  const status = d.status ?? d.state ?? d.phase ?? (d.archived === true ? 'archived' : undefined);
  return /** @type {SourceItem} */ (omitAbsent({
    ref: String(ref), title: String(title), url: String(d.url ?? d.link ?? ''),
    body: trimText(String(d.description ?? d.summary ?? title), BODY_MAX),
    status: status ? String(status).toLowerCase().replace(/[_\s]+/g, '-') : undefined,
  }));
}

/**
 * The goals in a Teamwork Graph cypherQuery answer, and how many it held: a goal without a link is not citable, so it is
 * counted and left out. Pure, so the mapping is tested without @forge/api.
 * @param {any} answer the GraphQL response body
 * @returns {{items: SourceItem[], seen: number}}
 */
export function goalItems(answer) {
  /** @type {SourceItem[]} */
  const items = [];
  let seen = 0;
  for (const edge of answer?.data?.cypherQuery?.edges ?? []) {
    for (const col of edge?.node?.columns ?? []) {
      for (const n of col?.value?.nodes ?? []) {
        seen++;
        const it = goalItem(n);
        if (it && it.url) items.push(it);
      }
    }
  }
  return { items, seen };
}

/**
 * Runs a source call; a port failure that is not already an AppError becomes `unavailable`.
 * @template T
 * @param {string} what
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function guarded(what, fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('unavailable', `${what} did not answer (${errTag(e)}); retry on the next run`);
  }
}

/**
 * `dowser_sources_tickets`.
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 * @returns {Promise<SourcesOutput>}
 */
export async function sourcesTickets(deps, args) {
  const query = needStr(args, 'query');
  const since = optStr(args, 'since');
  const limit = args.limit;
  if (!Number.isInteger(limit) || /** @type {number} */ (limit) < 1) throw new AppError('bad-input', 'limit must be an integer >= 1');
  if (since !== undefined && !isIso(since)) throw new AppError('bad-input', 'since must be an ISO timestamp');
  const ts = terms(query);
  if (!ts.length) throw new AppError('bad-input', 'query has no search terms');
  const jql = `${textClause(ts)}${since ? ` AND created >= ${jqlDate(since)}` : ''} ORDER BY created DESC`;
  const sources = deps.sources;
  if (!sources) throw new AppError('unavailable', 'sources are not reachable from this module');
  return { items: await guarded('Jira', () => sources.tickets({ jql, limit: Math.min(/** @type {number} */ (limit), TICKETS_MAX) })) };
}

// ------------------------------------------------------------------------------------- "Possibly already in Jira"

/** Look-alike issues shown on a card, at most. */
export const RELATED_MAX = 3;
/** Issues the look-alike search reads before ranking. */
export const RELATED_READ = 20;
/** Search terms taken from a card's title and topic. */
const RELATED_TERMS = 8;
/** Distinct card terms an issue must share to count as a look-alike. */
export const RELATED_FLOOR = 2;
/** Words that carry no topic: never a search term and never a shared one. */
const STOP = new Set(('a an and are as at be by can for from has have in into is it its no not of on or so that the their them this to '
  + 'was were when which while who will with without add adds make makes show shows let lets keep keeps use uses one only all any more '
  + 'than then there these they what where why how new old get set').split(' '));

/**
 * The topic words of a text: lower case, letters and digits, three or more characters, stop words out, a plural `s`
 * dropped (`exports` = `export`), each once, in order.
 * @param {string} text
 * @returns {string[]}
 */
export function topicWords(text) {
  /** @type {string[]} */
  const out = [];
  for (const raw of String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const w = raw.length > 4 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
    if (w.length < 3 || STOP.has(w) || out.includes(w)) continue;
    out.push(w);
  }
  return out;
}

/**
 * Ranks searched issues against a card: an issue counts when it shares at least RELATED_FLOOR distinct terms with the
 * card's title and topic; a term in the issue's summary counts twice, in its body once. Best first (a tie keeps the
 * search's order), at most RELATED_MAX, and never an issue outside `project` or one in `skip` (the card's own cited
 * tickets, shown apart). Pure.
 * @param {string[]} cardTerms  topicWords of the card's title and topic
 * @param {SourceItem[]} items
 * @param {{project: string, skip?: Set<string>}} o
 * @returns {{key: string, title: string, url: string, status?: string, shared: string[]}[]}
 */
export function rankRelated(cardTerms, items, { project, skip = new Set() }) {
  const want = new Set(cardTerms);
  const scored = [];
  for (const [i, it] of items.entries()) {
    if (!it.ref.startsWith(`${project}-`) || skip.has(it.ref)) continue;
    const inTitle = new Set(topicWords(it.title).filter((w) => want.has(w)));
    const inBody = new Set(topicWords(it.body).filter((w) => want.has(w)));
    const shared = [...new Set([...inTitle, ...inBody])];
    if (shared.length < RELATED_FLOOR) continue;
    scored.push({ i, score: inTitle.size * 2 + [...inBody].filter((w) => !inTitle.has(w)).length, it, shared });
  }
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, RELATED_MAX)
    .map(({ it, shared }) => /** @type {any} */ (omitAbsent({ key: it.ref, title: it.title, url: it.url, status: it.status, shared })));
}

/**
 * `jira.related`: up to RELATED_MAX issues in the inbox's Jira project (open, or resolved in the last 90 days) that look
 * like the same work as the card, searched AS THE SIGNED-IN USER (so Jira answers only issues they may browse) with the
 * card's title and topic words, then ranked (rankRelated); plus the ticket evidence the card cites (`cited`). Read-only.
 * An inbox without a Jira project, or a card without two topic words, answers no look-alikes.
 * @param {Deps} deps
 * @param {{title: string, topic?: string, evidence: {type: string, ref: string, url?: string}[]}} card
 * @param {string | undefined} jiraProject
 * @returns {Promise<{issues: {key: string, title: string, url: string, status?: string, shared: string[]}[], cited: {key: string, url?: string}[]}>}
 */
export async function relatedIssues(deps, card, jiraProject) {
  /** @type {{key: string, url?: string}[]} */
  const cited = [];
  for (const e of card.evidence) {
    if (e.type === 'ticket' && ISSUE_KEY_RE.test(e.ref) && !cited.some((c) => c.key === e.ref)) cited.push(/** @type {{key: string, url?: string}} */ (omitAbsent({ key: e.ref, url: e.url })));
  }
  const words = topicWords(`${card.title} ${card.topic ?? ''}`).slice(0, RELATED_TERMS);
  if (!jiraProject || !/^[A-Z][A-Z0-9_]{0,63}$/.test(jiraProject) || words.length < RELATED_FLOOR) return { issues: [], cited };
  const sources = deps.sources;
  if (!sources) throw new AppError('unavailable', 'Jira search is not reachable from this module');
  const jql = `project = "${jiraProject}" AND (statusCategory != Done OR resolved >= -90d) AND ${textClause(words)} ORDER BY updated DESC`;
  const items = await guarded('Jira', () => sources.tickets({ jql, limit: RELATED_READ }));
  return { issues: rankRelated(words, items, { project: jiraProject, skip: new Set(cited.map((c) => c.key)) }), cited };
}

/**
 * `dowser_sources_pages`.
 * @param {Deps} deps
 * @param {Record<string, unknown>} args
 * @returns {Promise<SourcesOutput>}
 */
export async function sourcesPages(deps, args) {
  const ts = terms(needStr(args, 'query'));
  const space = optStr(args, 'space');
  if (!ts.length) throw new AppError('bad-input', 'query has no search terms');
  if (space !== undefined && !/^[A-Za-z0-9_~-]{1,255}$/.test(space)) throw new AppError('bad-input', 'space must be a Confluence space key');
  const cql = `type = page AND ${textClause(ts)}${space ? ` AND space = "${space}"` : ''} ORDER BY lastmodified DESC`;
  const sources = deps.sources;
  if (!sources) throw new AppError('unavailable', 'sources are not reachable from this module');
  return { items: await guarded('Confluence', () => sources.pages({ cql, limit: PAGES_MAX })) };
}

/**
 * `dowser_sources_goals`.
 * @param {Deps} deps
 * @returns {Promise<SourcesOutput>}
 */
export async function sourcesGoals(deps) {
  const sources = deps.sources;
  if (!sources) throw new AppError('unavailable', 'sources are not reachable from this module');
  return { items: await guarded('Teamwork Graph', () => sources.goals()) };
}
