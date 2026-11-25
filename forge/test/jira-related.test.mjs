// @ts-check
// S1 (tiger triage-inbox 2026-11-25): "Possibly already in Jira". `jira.related {ref}` searches the inbox's Jira project
// as the signed-in user with the card's title and topic words, ranks with a two-shared-term floor and answers at most 3
// look-alikes, plus the ticket evidence the card cites; a merge into one goes through the existing exactly-once path,
// with an explicit Jira target so a key that looks like a DW ref is never ambiguous. Live site: not measured here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';
import { rankRelated, topicWords } from '../src/core/sources.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'inbox'));

/** Issues on the fake site: SHOP (the inbox's project) and OPS (a project the caller may not browse in one test). */
const ISSUES = [
  { ref: 'SHOP-3', title: 'Refresh the logo on the login page', body: 'Brand update.' },
  { ref: 'SHOP-7', title: 'Export the sales report as CSV', body: 'Customers ask for a csv export of the sales report every week.' },
  { ref: 'SHOP-9', title: 'Report totals are wrong after export', body: 'The export rounds the report totals.' },
  { ref: 'OPS-4', title: 'CSV export of the sales report for finance', body: 'Same csv export, but for finance.' },
];

/**
 * A fake Jira search that behaves as Jira does for the user: only issues the caller may browse, only the project the
 * JQL names, and a text match on any of the `text ~` terms.
 * @param {ReturnType<typeof makeDeps>} d
 */
function fakeSearch(d) {
  /** @type {string[]} */
  const jqls = [];
  /** @type {any} */ (d.sources).tickets = async (/** @type {{jql: string}} */ { jql }) => {
    jqls.push(jql);
    const project = /project = "([A-Z0-9_]+)"/.exec(jql)?.[1];
    const terms = [...jql.matchAll(/text ~ "([^"]+)"/g)].map((m) => m[1].toLowerCase());
    return ISSUES
      .filter((i) => !d.perms.deny.has(`BROWSE_PROJECTS:${i.ref.split('-')[0]}`))
      .filter((i) => !project || i.ref.startsWith(`${project}-`))
      .filter((i) => terms.some((t) => `${i.title} ${i.body}`.toLowerCase().includes(t)))
      .map((i) => ({ ...i, url: `https://acme.atlassian.net/browse/${i.ref}` }));
  };
  return jqls;
}

async function seeded() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([
    { ...record({ topic: 'sales report csv export', anchors: ['src/reports/export.js'] }), title: 'Export the sales report to CSV' },
    { ...record({ topic: 'dark mode toggle', anchors: ['src/ui/theme.js'] }), title: 'Add a dark mode toggle to settings' },
    { ...record({ topic: 'invoice pdf', anchors: ['src/billing/pdf.js'], evidence: [
      { type: 'code', ref: 'src/billing/pdf.js:3', quote: 'renderPdf(invoice)' }, { type: 'ticket', ref: 'SHOP-3', url: 'https://acme.atlassian.net/browse/SHOP-3' },
    ] }), title: 'Render invoices as PDF' },
  ], { run_id: 'r-1' }));
  await res(d, 'settings.set', { project_key: PK, jira_project_key: 'SHOP', issue_type_id: '10001' });
  return d;
}

test('a card titled like SHOP-7 returns SHOP-7 first; the search runs as the user, scoped to the project and to recent work', async () => {
  const d = await seeded();
  const jqls = fakeSearch(d);
  const out = await res(d, 'jira.related', { ref: 'DW-1' });
  assert.equal(out.issues[0].key, 'SHOP-7');
  assert.ok(out.issues.length <= 3);
  assert.ok(out.issues[0].shared.length >= 2);
  assert.deepEqual(out.cited, []);
  assert.match(jqls[0], /^project = "SHOP" AND \(statusCategory != Done OR resolved >= -90d\) AND \(text ~ "export" OR /);
});

test('an unrelated card returns none; a cited ticket is listed apart, never as a look-alike', async () => {
  const d = await seeded();
  fakeSearch(d);
  assert.deepEqual((await res(d, 'jira.related', { ref: 'DW-2' })).issues, []);
  const pdf = await res(d, 'jira.related', { ref: 'DW-3' });
  assert.deepEqual(pdf.cited, [{ key: 'SHOP-3', url: 'https://acme.atlassian.net/browse/SHOP-3' }]);
  assert.ok(!pdf.issues.some((/** @type {any} */ i) => i.key === 'SHOP-3'));
});

test('an issue in a project the caller cannot browse never appears, even when the search answers it', async () => {
  const d = await seeded();
  d.perms.deny.add('BROWSE_PROJECTS:OPS');
  fakeSearch(d);
  const out = await res(d, 'jira.related', { ref: 'DW-1' });
  assert.ok(!out.issues.some((/** @type {any} */ i) => i.key.startsWith('OPS-')));
  // defence in depth: a search that leaks another project's issue is still filtered to the inbox's project
  d.perms.deny.clear();
  /** @type {any} */ (d.sources).tickets = async () => ISSUES.map((i) => ({ ...i, url: `https://acme.atlassian.net/browse/${i.ref}` }));
  assert.ok(!(await res(d, 'jira.related', { ref: 'DW-1' })).issues.some((/** @type {any} */ i) => i.key === 'OPS-4'));
});

test('an inbox without a Jira project answers no look-alikes and runs no search; a closed inbox is forbidden', async () => {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record()], { run_id: 'r-1' }));
  const jqls = fakeSearch(d);
  assert.deepEqual(await res(d, 'jira.related', { ref: 'DW-1' }), { issues: [], cited: [] });
  assert.equal(jqls.length, 0);
  const d2 = await seeded();
  d2.perms.deny.add('BROWSE_PROJECTS:SHOP').add('ADMINISTER');
  assert.equal((await res(d2, 'jira.related', { ref: 'DW-1' })).error, 'forbidden');
});

test('merge into the first look-alike: one comment, one merged verdict, visible on the issue panel (S2)', async () => {
  const d = await seeded();
  fakeSearch(d);
  const [first] = (await res(d, 'jira.related', { ref: 'DW-1' })).issues;
  const out = await res(d, 'verdict.merge', { ref: 'DW-1', into: first.key, target: 'jira' });
  assert.equal(out.card.merged_into, 'SHOP-7');
  assert.equal(d.jira.comments.length, 1);
  const panel = await runResolver(d, 'panel.forIssue', { issue_key: 'SHOP-7' }, ME, 'panel');
  assert.deepEqual(/** @type {any} */ (panel).merged.map((/** @type {any} */ c) => c.ref), ['DW-1']);
});

test('an explicit Jira target is never read as a DW ref: a Jira project keyed DW', async () => {
  const d = await seeded();
  // DW-2 is an inbox ref AND a Jira issue key on a site with a project DW
  const asJira = await res(d, 'verdict.merge', { ref: 'DW-1', into: 'DW-2', target: 'jira' });
  assert.equal(asJira.card.merged_into, 'DW-2');
  assert.deepEqual(d.jira.comments.map((c) => c.issueKey), ['DW-2']);
  const row = /** @type {any} */ (d.db.raw.prepare("SELECT status FROM proposals WHERE ref = 'DW-2'").get());
  assert.equal(row.status, 'open', 'the inbox item DW-2 was not touched');
  assert.equal((await res(d, 'verdict.merge', { ref: 'DW-3', into: 'DW-2', target: 'sideways' })).error, 'bad-input');
});

test('ranking: two shared terms is the floor, a summary match ranks above a body match, at most 3', () => {
  const card = topicWords('Export the sales report to CSV sales report csv export');
  assert.deepEqual(card, ['export', 'sale', 'report', 'csv']);
  const items = [
    { ref: 'SHOP-1', title: 'Sales dashboard', body: 'nothing else', url: 'u' },
    { ref: 'SHOP-2', title: 'Totals', body: 'report export rounding', url: 'u' },
    { ref: 'SHOP-3', title: 'CSV export of the sales report', body: '', url: 'u' },
    { ref: 'SHOP-4', title: 'Report export', body: 'csv', url: 'u' },
    { ref: 'SHOP-5', title: 'Export sales', body: '', url: 'u' },
  ];
  assert.deepEqual(rankRelated(card, items, { project: 'SHOP' }).map((i) => i.key), ['SHOP-3', 'SHOP-4', 'SHOP-5']);
});
