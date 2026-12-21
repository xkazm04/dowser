// @ts-check
// The Codegeist demo, "docs that lie" (docs/concepts/demo-v2-plan.md section 7): several projects' backlogs in one
// place, a README that cannot work, a team that says no and a scan that learns from it, and a real fix.
//
//   DEMO_SEED=tools/demo/story-seed.json bash tools/demo/restart-stack.sh
//   node tools/demo/seed-story.mjs
//   DEMO_FIX=<diff of the build> node tools/demo/record.mjs tools/demo/scenes/docs-lie.mjs --out <dir>
//
// Everything in the inbox is real: the three public repositories' own scans (tools/demo/seed-story.mjs). Two things
// are not, and the screen says so where they appear: the demo team's earlier decisions on Personas (two rejections
// and one accept) and the campaign numbers' team (a simulated one). The rule offer is drafted live by the skill's rule
// engine from the rejections, the build calls are live calls to the work tools, and the diff is the change build mode
// made in a Personas worktree (DEMO_FIX; the fix chapter is left out without it).
/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { withMcp } from '../../../e2e/lib/mcp.mjs';
import { readStack } from '../push-real.mjs';
import { FIX_CARD, learn, PERSONAS } from '../seed-story.mjs';
import { diffWindow, terminal } from './lib.mjs';

const PLUMBLINE = 'github-com-xkazm04-plumbline';

/** @param {any} d */
export default async function (d) {
  const stack = readStack();
  const { page } = d;
  /** A real load of a UI route (a hash-only goto after setContent would not reload the app). @param {string} r */
  const open = async (r) => { await page.goto('about:blank'); await page.goto(`${stack.ui}#${r}`); };
  const items = page.getByRole('region', { name: 'Proposals' }).getByRole('listitem');
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  const dlg = page.getByRole('dialog');
  /** Picks the option that starts with `key` in the page's first combobox. @param {string} key */
  const pick = async (key) => {
    const picker = page.getByRole('combobox').first();
    await picker.locator('option', { hasText: key }).first().waitFor({ state: 'attached', timeout: 15000 });
    const label = (await picker.locator('option').allInnerTexts()).find((/** @type {string} */ o) => o.startsWith(key));
    if (!label) throw new Error(`no option ${key}`);
    await picker.selectOption({ label });
  };
  /** @param {string} key */
  const openInbox = async (key) => { await open('inbox'); await pick(key); await items.first().waitFor(); };
  const readme = items.filter({ hasText: 'README quickstart verifies' }).first();

  // ---- cold open: a README that cannot work ------------------------------------------------------------------------
  await d.card({
    style: 'hero',
    kicker: 'A real README, in a public repository',
    title: 'Step five of the quickstart<br>can <em>never</em> pass.',
    sub: 'It checks a trust file that no earlier step creates. Every new user hits it on day one.',
  }, 6500, async () => {
    await openInbox(PLUMBLINE);
    await readme.click();
    await pane.getByRole('heading').first().waitFor();
    await page.mouse.move(1000, 700);
  });
  await d.focus([pane.getByRole('heading').first(), pane.locator('p').first()], {
    zoom: 1.55, ms: 6500,
    note: { kicker: 'Doc drift lens · Plumbline', title: 'Dowser found it by reading the code', body: 'No ticket asked for this. The README and the code disagree, and the card says what that costs a new user.' },
  });
  const evidence = pane.getByRole('region', { name: 'Evidence' });
  await evidence.locator('h3').scrollIntoViewIfNeeded();
  await d.wait(300);
  await d.focus(evidence, {
    zoom: 1.35, ms: 6500,
    note: { kicker: 'Evidence', title: 'Both sides, quoted', body: 'The README line, the code that fails, and the doc that says who writes the file. Each quote is re-checked before the card is shown.' },
  });

  await d.card({
    style: 'hero',
    kicker: 'Dowser for Jira',
    title: 'Your docs, UX and security drift.<br><em>Dowser reads the code and tells you where.</em>',
    sub: 'Evidence-backed backlog proposals for every repository you run. Your team decides in Jira. Every decision teaches the next scan.',
  }, 6500);

  d.chapters(['Every project', 'Scan', 'Decide', 'Learn', 'Fix']);

  // ---- 1 Every project: the portfolio ------------------------------------------------------------------------------
  d.chapter(0);
  await d.cut(async () => {
    await open('reflect');
    await pick('All projects');
    await page.getByRole('region', { name: 'Projects', exact: true }).waitFor();
    await page.waitForTimeout(1200);
  });
  await d.say('Three real open-source repositories, scanned by Dowser, in one Jira site', 0);
  await d.focus(page.locator('.dwr-kpis').first(), {
    zoom: 1.45, ms: 5500,
    note: { kicker: 'All projects', title: 'One backlog view across the company', body: 'Every repository gets its own inbox. This page adds them up.' },
  });
  await d.focus(page.getByRole('region', { name: 'Lens yield across projects' }), {
    zoom: 1.4, ms: 5500,
    note: { kicker: 'Lens yield', title: 'Which kind of finding pays off', body: 'Accepted against proposed, per lens, across every project.' },
  });
  await d.focus(page.getByRole('region', { name: 'Projects', exact: true }), { zoom: 1.35, ms: 5000, spot: false });
  d.unsay();

  // ---- 2 Scan: the Plumbline run, condensed from its own record ----------------------------------------------------
  d.chapter(1);
  await terminal(d, 'REAL RUN · 17 NOV 2026 · 9 MINUTES CONDENSED FROM ITS RECORD', 'claude  ~/plumbline', [
    { text: '~/plumbline (b879767) $ claude', cls: 'p', type: true, wait: 300 },
    { text: '> /dowser', cls: 'b', type: true, wait: 700 },
    { text: 'Dowser · developer mode · full scan, first run', cls: 'a', wait: 600 },
    { text: '', wait: 100 },
    { text: 'Opportunity lens', spin: 1100, done: '4 proposals', wait: 150 },
    { text: 'UX friction lens', spin: 1100, done: '5 proposals', wait: 150 },
    { text: 'Doc drift lens', spin: 1300, done: '6 proposals', wait: 150 },
    { text: 'Security and CRA lens', spin: 1100, done: '3 proposals', wait: 150 },
    { text: 'Re-checking every quote against the code', spin: 1500, done: '18 of 18 hold', wait: 150 },
    { text: 'Pushing to Dowser for Jira over MCP', spin: 1200, done: '18 created', wait: 600 },
    { text: 'Top pick  72.2  Doc drift', cls: 'w', box: true, wait: 300 },
    { text: 'README quickstart verifies against a trust file no step creates', cls: 'b', box: true, wait: 300 },
    { text: 'README.md:28   verify --root ./site --trust ./plumbline.trust.json', cls: 'd', box: true, wait: 100 },
    { text: 'no step writes plumbline.trust.json: the last command fails for everyone', cls: 'd', box: true, wait: 600 },
  ]);
  await d.say('Developers run /dowser in Claude Code or Codex. Four lenses read the repository.', 0);
  await d.focus(page.locator('#t .box'), { zoom: 1.45, spot: true, ms: 4500 });
  d.unsay();

  // ---- 3 Decide: Accept makes it a Jira issue ----------------------------------------------------------------------
  d.chapter(2);
  await d.cut(async () => { await openInbox(PLUMBLINE); });
  await d.say('Proposals land in a triage inbox in Jira, ranked by score', 0);
  await d.focus(page.getByRole('region', { name: 'Proposals' }), { zoom: 1.3, ms: 3800, spot: false });
  await d.click(readme);
  await d.wait(700);
  const tiles = pane.locator('.dwr-tiles');
  await tiles.scrollIntoViewIfNeeded();
  await d.focus(tiles, {
    zoom: 1.4, ms: 5000,
    note: { kicker: 'In plain words', title: 'High impact, tiny effort', body: 'Every score is explained: what it costs, how sure the scan is, and what the evidence is.' },
  });
  await d.say('Accept creates the Jira issue, with the evidence attached', 0);
  await d.click(page.locator('button[aria-keyshortcuts="a"]'));
  await dlg.waitFor();
  await d.wait(500);
  await d.focus(dlg, { zoom: 1.35, ms: 0, note: { kicker: 'Accept', title: 'A real issue, in your project', body: 'The issue links back to the card, its quotes and its score.' } });
  await d.wait(3800);
  d.unfocus();
  await d.click(dlg.getByRole('button', { name: 'Create issue' }));
  await dlg.waitFor({ state: 'hidden' });
  const toast = page.getByText(/accepted as PLB-/).first();
  await toast.waitFor();
  await d.focus(toast, { zoom: 1.6, ms: 2800, pad: 14 });
  d.unsay();

  // ---- 4 Learn: say no, and the scan learns the pattern ------------------------------------------------------------
  d.chapter(3);
  await d.cut(async () => {
    await openInbox(PERSONAS);
    await page.getByLabel('Filter by lens').selectOption('doc-drift');
    await page.waitForTimeout(900);
  });
  const paths = items.filter({ hasText: 'Cockpit guide cites' }).first();
  await d.say('Not every true finding is worth doing', 0);
  await d.click(paths);
  await d.wait(900);
  await d.focus([pane.getByRole('heading').first(), pane.locator('p').first()], {
    zoom: 1.5, ms: 4500,
    note: { kicker: 'Personas · doc drift', title: 'True, but it is a file path in a contributor guide', body: 'The team fixes those when they touch the code. Two cards like it were already rejected (a simulated team).' },
  });
  await d.say('Reject it with a reason', 0);
  await d.click(page.locator('button[aria-keyshortcuts="r"]'));
  await dlg.waitFor();
  await d.wait(400);
  await d.focus(dlg, { zoom: 1.4, ms: 0, note: { kicker: 'Reject', title: 'Reasons are training data', body: 'Not worth it, wrong area, already known: the reason is what the scan learns from.' } });
  await d.wait(1500);
  await d.click(dlg.getByRole('radio', { name: /Not worth it/ }));
  await d.wait(500);
  await d.type(dlg.locator('#dw-reject-note'), 'Path pointers in contributor docs: we fix them with the code');
  await d.wait(700);
  await d.click(dlg.getByRole('button', { name: 'Reject', exact: true }));
  d.unfocus();
  await dlg.waitFor({ state: 'hidden' });
  await d.wait(1500);
  d.unsay();
  await d.cut(() => page.waitForTimeout(8000)); // the undo window passes, so the verdict is committed before the pull

  /** @type {{verdicts: any[], offers: any[]}} */
  let learned = { verdicts: [], offers: [] };
  await d.cut(async () => { learned = await learn(stack); });
  const offer = learned.offers[0];
  if (!offer) throw new Error('the rule engine offered no rule: are the seeded rejections in place?');
  await terminal(d, 'LIVE CALLS · THE NEXT SCAN STARTS', 'claude  ~/personas', [
    { text: '> /dowser', cls: 'b', type: true, wait: 500 },
    { text: 'Pulling the team\'s decisions from Dowser for Jira', spin: 1300, done: `${learned.verdicts.filter((v) => v.status === 'rejected').length} rejections`, wait: 200 },
    ...learned.verdicts.filter((v) => v.status === 'rejected').map((v) => ({ text: `  ✗ ${v.external_ref}  ${v.reason}${v.note ? `  "${v.note}"` : ''}`, cls: 'w', wait: 350 })),
    { text: 'Looking for a pattern in the rejections', spin: 1300, done: `doc drift · ${offer.cluster.reason} · "${offer.cluster.token}" · ${offer.cluster.fps.length} cards`, wait: 400 },
    { text: 'Dowser suggests a rule', cls: 'w', box: true, wait: 200 },
    { text: offer.text, cls: 'b', box: true, wait: 300 },
    { text: 'Sent to Jira for a person to accept or decline. Nothing changes until someone does.', cls: 'd', box: true, wait: 700 },
  ]);
  await d.focus(page.locator('#t .box'), { zoom: 1.4, spot: true, ms: 4500 });

  await d.cut(async () => {
    await open('reflect');
    await pick(PERSONAS);
    await page.getByRole('button', { name: 'Accept rule' }).waitFor();
  });
  const need = page.locator('.dwr-need').first();
  await d.say('A person decides whether the rule holds', 0);
  await d.focus(need, {
    zoom: 1.4, ms: 5000,
    note: { kicker: 'Learning', title: 'Drafted from your decisions', body: 'The wording can be edited before it is accepted. Accepted rules steer every later scan of this project.' },
  });
  await d.click(page.getByRole('button', { name: 'Accept rule' }));
  await d.wait(1500);
  await d.focus(page.locator('.dwr-kpis').first(), { zoom: 1.45, ms: 4000, spot: false });
  d.unsay();

  await d.card({
    style: 'end',
    kicker: 'Ten scans of one repository · a simulated team deciding',
    title: 'What the team rejected<br><em>never came back.</em>',
    stats: [
      { value: '0', label: 'rejected items resurfaced' },
      { value: '65 of 65', label: 'proposals were real' },
      { value: '58', label: 'accepted and built' },
    ],
  }, 7000, () => page.setContent('<html><body style="background:#050912"></body></html>'));

  // ---- 5 Fix: build mode on an accepted card -----------------------------------------------------------------------
  const fixDiff = process.env.DEMO_FIX;
  if (fixDiff) {
    d.chapter(4);
    /** @type {{ref: string, title: string, issue_ref?: string, done_when?: string[]}} */
    let work = { ref: '', title: '' };
    await d.cut(async () => {
      work = await withMcp(stack.db, async (mcp) => {
        const list = await mcp.tool('dowser_work_list', { project_key: PERSONAS, queue: 'open' });
        const item = (list.items ?? []).find((/** @type {any} */ i) => String(i.title).startsWith('Observability guide promises'));
        if (!item) throw new Error(`no accepted ${FIX_CARD} card in the Personas work queue`);
        const got = await mcp.tool('dowser_work_get', { ref: item.ref });
        await mcp.tool('dowser_work_report', { ref: item.ref, status: 'started' });
        return { ref: item.ref, title: item.title, issue_ref: got.issue_ref, done_when: got.done_when };
      });
    });
    await terminal(d, 'BUILD MODE · WORK TOOLS LIVE · THE CHANGE IS THE REAL ONE', 'claude  ~/personas', [
      { text: `> /dowser build ${work.ref}`, cls: 'b', type: true, wait: 500 },
      { text: `Reading the brief for ${work.ref}`, spin: 1000, done: work.title, wait: 200 },
      { text: `Telling Jira the work started`, spin: 900, done: `comment on ${work.issue_ref}`, wait: 300 },
      { text: 'The guide promises a failure bar opens that day\'s runs. Nothing reads the date.', cls: 'd', wait: 300 },
      { text: 'Fix: say what the click does, and drop the date nobody reads', cls: 'a', wait: 400 },
      { text: 'Typecheck, lint and the 18 tests of these modules', spin: 1500, done: 'pass', wait: 200 },
      { text: 'Checking the card\'s "done when" lines', spin: 1200, done: `${work.done_when?.length ?? 0} of ${work.done_when?.length ?? 0} quoted lines gone`, wait: 300 },
      { text: 'On a branch. Nothing committed or pushed until you say so.', cls: 'w', box: true, wait: 700 },
    ]);
    await d.say('Build mode hands an accepted card to the coding agent', 3500);
    await diffWindow(d, 'THE DIFF BUILD MODE MADE · PERSONAS, ON A BRANCH', 'git diff', readFileSync(fixDiff, 'utf8'), {
      fold: { 'OverviewFilterContext.tsx': 'the stored date and its setter, removed', 'useObservabilityData.ts': 'stops passing the setter on' },
    });
    await d.say('The doc now says what the click does, and the dead code is gone', 0);
    await d.wait(6500);
    d.unsay();
  }
  d.chapter(-1);

  // ---- receipts and the ask ----------------------------------------------------------------------------------------
  await d.card({
    style: 'end',
    kicker: 'Dowser for Jira',
    title: 'Every project\'s drift,<br><em>decided by your team, learned by the scan.</em>',
    stats: [
      { value: '3', label: 'public repositories in this demo' },
      { value: '157', label: 'proposals, every one quoting code' },
      { value: '4', label: 'lenses: product, UX, docs, security' },
    ],
  }, 7000, () => page.setContent('<html><body style="background:#050912"></body></html>'));
  await d.card({
    style: 'end',
    kicker: 'Try it in 60 seconds',
    title: 'Install Dowser for Jira.<br><em>Load the sample.</em>',
    sub: 'Then connect Claude Code or Codex and run /dowser on your own repository.',
    foot: 'Open-source skill (MIT) · github.com/xkazm04/dowser · Dowser for Jira on Forge · rovo:mcp · Rovo agent · Confluence',
  }, 7000);
}
