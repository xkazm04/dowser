// @ts-check
// A believable backlog check over this repository's real file list, for developing the field map (field/FieldMap.jsx)
// and its tests. The tickets, verdicts and timings are INVENTED: never show this as a recording. Development only.
import { FOLDERS } from './field-demo-files.js';

/** @type {[string, number][]} */
export const demoFiles = Object.entries(FOLDERS).flatMap(([dir, list]) => list.map(([name, size]) => /** @type {[string, number]} */ ([dir ? `${dir}/${name}` : name, size])));

/** key, title, verdict, headline, search words, held quote [path, line, text], struck quote [path, line, text] @type {[string, string, string, string, string[], [string, number, string]?, [string, number, string]?][]} */
const TICKETS = [
  ['SHOP-3', 'Undo a decision for a few seconds', 'built', 'A decision waits six seconds before it is sent.', ['commit window', 'undo'], ['forge/static/app/src/components/useCommitWindow.js', 8, 'export const COMMIT_MS = 6000;']],
  ['SHOP-7', 'Limit how many proposals one run may add', 'built', 'A run keeps at most 16 proposals.', ['budget', 'per run'], ['skill/scripts/lib/budget.mjs', 18, 'export const PER_RUN = 16;']],
  ['SHOP-8', 'Block unsafe links in cards', 'contradicted', 'Links are filtered before they are drawn, not after.', ['safeHref', 'link'], ['forge/static/app/src/safeHref.js', 12, 'export function safeHref(url) {'], ['forge/static/app/src/components/ui.jsx', 88, 'if (!url.startsWith("https://")) return null;']],
  ['SHOP-11', 'Export the inbox to a spreadsheet', 'real', 'No export of any kind was found.', ['csv', 'export', 'inbox']],
  ['SHOP-12', 'Add rate limiting to the push tool', 'unclear', 'There is a size cap, but nothing about a rate.', ['rate limit', 'push'], ['forge/src/core/push.mjs', 166, 'export async function pushProposals(deps, args, accountId, o = {}) {'], ['forge/src/core/push.mjs', 212, 'if (calls > RATE_LIMIT) throw tooMany();']],
  ['SHOP-14', 'Show who made each decision', 'built', 'The deciding account is stored with the verdict.', ['decider', 'verdict'], ['forge/src/core/verdicts.mjs', 38, 'export const deciderOf = (accountId) => `forge:${accountId}`;']],
  ['SHOP-15', 'Install the skill for Codex too', 'built', 'The installer takes either harness.', ['harness', 'install'], ['skill/install.mjs', 6, 'node skill/install.mjs --harness claude|codex']],
  ['SHOP-18', 'Remember declined ideas between scans', 'built', 'Verdicts are pulled in pages of 50.', ['memory', 'declined'], ['forge/src/core/memory.mjs', 14, 'export const MEMORY_PAGE = 50;']],
  ['SHOP-19', 'Dark mode for the map', 'real', 'The map view has no dark palette.', ['theme', 'map', 'dark']],
  ['SHOP-21', 'Quotes are never checked', 'contradicted', 'Every quote is searched within 30 lines of its place.', ['quote', 'verify'], ['skill/scripts/lib/verify.mjs', 41, 'export const LINE_WINDOW = 30;']],
  ['SHOP-22', 'Deep links to one proposal', 'built', 'A proposal has its own address.', ['deeplink', 'url'], ['forge/static/app/src/components/deeplink.js', 76, 'export function inboxUrl(location, ref, filters) {']],
  ['SHOP-24', 'Slack message when a scan ends', 'real', 'No outgoing message of this kind exists.', ['slack', 'notify']],
  ['SHOP-25', 'Track delivery of accepted work', 'built', 'Four delivery states follow the issue.', ['delivery', 'jira state'], ['forge/src/core/delivery.mjs', 18, "export const JIRA_STATES = (['open', 'in_progress', 'delivered', 'abandoned']);"]],
  ['SHOP-27', 'Translate the inbox', 'real', 'Strings are written in the components, in English.', ['i18n', 'locale'], ['forge/static/app/src/components/labels.js', 1, 'export const']],
  ['SHOP-28', 'Speed up the nightly scan', 'unclear', 'The ticket does not say which scan or how fast.', ['nightly', 'schedule'], undefined, ['tools/temper-scan.mjs', 31, 'const NIGHTLY_CRON = "0 2 * * *";']],
  ['SHOP-30', 'Group findings by area', 'built', 'Each path is matched to its area.', ['area', 'group'], ['forge/src/core/areas.mjs', 99, 'export function areaOf(path, areaPaths) {']],
  ['SHOP-31', 'Same finding filed twice', 'contradicted', 'A fingerprint keeps the second copy out.', ['fingerprint', 'duplicate'], ['forge/src/shared/fingerprint.mjs', 55, 'export function fingerprint({ lens, kind, topic, anchors }, kinds) {'], ['forge/src/core/store.mjs', 140, 'await db.insert(row); // no uniqueness check']],
  ['SHOP-33', 'Bulk approve from the keyboard', 'real', 'Only one decision at a time has a key.', ['keyboard', 'bulk']],
  ['SHOP-34', 'Render markdown in the evidence', 'built', 'Markdown is parsed in the page.', ['markdown', 'render'], ['forge/static/app/src/components/markdown.js', 22, 'export function parseMarkdown(md) {']],
  ['SHOP-36', 'Weekly digest page', 'real', 'Reflect shows pushes, but no weekly page.', ['weekly', 'digest', 'reflect']],
  ['SHOP-37', 'Better onboarding', 'unclear', 'Too wide to check against code.', ['setup', 'checklist']],
  ['SHOP-39', 'Two-factor sign in', 'unclear', 'Sign in belongs to Jira, not to this code.', ['login', 'auth']],
  ['SHOP-40', 'Pull request comments from a scan', 'real', 'Nothing writes to pull requests.', ['pull request', 'comment']],
];

const GAPS = [
  { title: 'The archive download has no time limit', why: 'A slow answer holds the run open.', path: 'forge/src/adapters/atlassian.mjs', line: 131, quote: 'export async function siteUrl() {', lens: 'security' },
  { title: 'The end-to-end report is never published', why: 'The results stay on one machine.', path: 'e2e/README.md', line: 27, quote: '## Results: three states', lens: 'docs' },
];

/** A small seeded random source. @param {number} seed */
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/**
 * The whole run as stored events, about 55 seconds long.
 * @param {{files?: [string, number][], repo?: string}} [o] another file list draws the same run over another repository
 * @returns {any[]}
 */
export function demoEvents({ files = demoFiles, repo = 'dowser/dowser' } = {}) {
  const rand = rng(7), paths = files.map((f) => f[0]), known = new Set(paths);
  /** A path of this list: itself, or a stable stand-in. @param {string} p */
  const real = (p) => (known.has(p) ? p : paths[Math.floor(rand() * paths.length)]);
  /** @type {{at_ms: number, type: string, data: any}[]} */
  const out = [{ at_ms: 0, type: 'run.started', data: { repo, ref: 'main', tickets: TICKETS.map(([key, title]) => ({ key, title })) } },
    { at_ms: 1100, type: 'repo.mapped', data: { files, total_files: files.length } }];
  const free = [1900, 2200, 2500, 2800];
  const counts = { built: 0, contradicted: 0, real: 0, unclear: 0 };
  for (const [key, , verdict, headline, words, held, struck] of TICKETS) {
    const agent = free.indexOf(Math.min(...free)) + 1;
    let t = free[agent - 1];
    /** @param {string} type @param {any} data @param {number} after */
    const add = (type, data, after) => { out.push({ at_ms: Math.round(t), type, data: { agent, key, ...data } }); t += after * (0.8 + rand() * 0.5); };
    add('ticket.assigned', {}, 500);
    for (const query of words.slice(0, 2)) {
      const last = query.split(' ').pop() ?? query;
      const hits = paths.filter((p) => p.toLowerCase().includes(last.toLowerCase())).slice(0, 9);
      add('code.searched', { query, hits: hits.length, ...(hits.length ? { paths: hits } : {}) }, 1100);
      const reads = [...new Set([...(held && query === words[0] ? [real(held[0])] : []), ...hits.sort(() => rand() - 0.5).slice(0, 2)])];
      if (!reads.length) reads.push(paths[Math.floor(rand() * paths.length)]);
      for (const path of reads.slice(0, 2)) add('code.read', { path, from: 1 + Math.floor(rand() * 40), to: 90 + Math.floor(rand() * 60) }, 1000);
    }
    if (struck) add('quote.checked', { path: real(struck[0]), line: struck[1], held: false, text: struck[2] }, 1300);
    if (held) add('quote.checked', { path: real(held[0]), line: held[1], held: true, text: held[2] }, 700);
    counts[/** @type {keyof typeof counts} */ (verdict)] += 1;
    add('ticket.verdict', { verdict, confidence: verdict === 'unclear' ? 'low' : 'high', headline, quotes: held ? [{ path: real(held[0]), line: held[1], text: held[2] }] : [] }, 700);
    free[agent - 1] = t;
  }
  let end = Math.max(...free) + 400;
  for (const g of GAPS) { out.push({ at_ms: Math.round(end), type: 'gap.found', data: { ...g, path: real(g.path) } }); end += 900; }
  out.sort((a, b) => a.at_ms - b.at_ms);
  out.push({ at_ms: Math.round(end + 600), type: 'run.finished', data: { counts, gaps: GAPS.length, usage: { input: 412000, output: 18400, cost_usd: 0.252 }, ms: Math.round(end + 600) } });
  return out.map((e, i) => ({ seq: i + 1, ...e }));
}
