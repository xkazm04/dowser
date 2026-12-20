// @ts-check
// The Codegeist demo, blended variant (docs/concepts/codegeist-submission.md section 5), against the local stack:
// the real Forge core and the real Custom UI (tools/demo/stack.mjs, started fresh before each take).
//
//   node tools/demo/stack.mjs                       (in another shell; restart it before every take)
//   DEMO_OUTBOX=<outbox.json> node tools/demo/record.mjs tools/demo/scenes/blended.mjs --out <dir>
//
// DEMO_OUTBOX is the real Nov 6 self-scan's push (dowser.mjs outbox on a copy of its store), so the cards that land
// are the cards that scan found. The terminal scenes are condensed from that run's own summary and say so on screen.
/// <reference lib="dom" />
import { pushOutbox, readStack } from '../push-real.mjs';
import { withMcp } from '../../../e2e/lib/mcp.mjs';

const BLANK = '<html><body style="margin:0;background:#0b1f3a"></body></html>';

/** A terminal page: a header line, then each line typed (prompt lines) or printed, with pauses. */
const TERM_CSS = `body{margin:0;background:#0d1117;color:#c9d1d9;font:18px/1.55 "Cascadia Mono",Consolas,monospace}
#hdr{background:#161b22;color:#8b949e;padding:10px 28px;font:16px system-ui,sans-serif;border-bottom:1px solid #30363d}
#t{padding:22px 34px;white-space:pre-wrap}.p{color:#7ee787}.d{color:#8b949e}.a{color:#79c0ff}.w{color:#ffa657}.b{font-weight:700;color:#fff}`;

/**
 * @param {any} d @param {string} header
 * @param {{text: string, cls?: string, type?: boolean, wait?: number}[]} lines
 */
async function terminal(d, header, lines) {
  await d.page.setContent(`<html><head><style>${TERM_CSS}</style></head><body><div id="hdr"></div><div id="t"></div></body></html>`);
  await d.page.evaluate((/** @type {string} */ h) => { /** @type {HTMLElement} */ (document.getElementById('hdr')).textContent = h; }, header);
  for (const l of lines) {
    await d.page.evaluate((/** @type {{text: string, cls: string, type: boolean}} */ { text, cls, type }) => new Promise((done) => {
      const t = /** @type {HTMLElement} */ (document.getElementById('t'));
      const el = document.createElement('div');
      if (cls) el.className = cls;
      t.appendChild(el);
      if (!type) { el.textContent = text; done(undefined); return; }
      let i = 0;
      const tick = () => { el.textContent = text.slice(0, ++i); if (i < text.length) setTimeout(tick, 45); else done(undefined); };
      tick();
    }), { text: l.text, cls: l.cls ?? '', type: !!l.type });
    await d.wait(l.wait ?? 700);
  }
}

/** @param {any} d */
export default async function (d) {
  const stack = readStack();
  const outbox = process.env.DEMO_OUTBOX;
  if (!outbox) throw new Error('set DEMO_OUTBOX to the outbox JSON of the real scan');
  const { page } = d;
  const ui = stack.ui;
  /** A real load of a UI route (a hash-only goto after setContent would not reload the app). @param {string} r */
  const open = async (r) => { await page.goto("about:blank"); await page.goto(`${ui}#${r}`); };

  // 0:00 - the problem and the receipts (variant C's numbers)
  await page.setContent(BLANK);
  await d.title('AI writes code faster than teams can decide what to write.', 'Most backlogs are guesses.', 4500);
  await d.title('Dowser tells your team what to build next.', 'From your code, your tickets and your docs - with the evidence quoted.', 4500);
  await d.title('We pointed Dowser at its own code ten times.', '65 proposals &middot; 65 real &middot; 58 accepted and built &middot; $51.67 in total', 5500);

  // 0:15 - zero setup: the first-run panel, then the sample (variant B)
  await open("inbox");
  await page.getByRole('button', { name: 'Load the sample' }).waitFor();
  await d.caption('Install Dowser for Jira. This is the first screen - no setup needed.', 0);
  await d.highlight(page.locator('.dw-setup'), 3500);
  await d.caption('Try it on a sample: a real Dowser scan of its own public repository', 0);
  await d.click(page.getByRole('button', { name: 'Load the sample' }));
  const items = page.getByRole('region', { name: 'Proposals' }).getByRole('listitem');
  await items.first().waitFor();
  await d.wait(1500);
  await d.caption('Every card says what to build, why, and how sure Dowser is', 0);
  await d.highlight(items.first(), 3000);
  await d.click(items.first());
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await d.caption('Every quote is re-checked against the code before you ever see the card', 0);
  await pane.getByText('Evidence', { exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
  await d.wait(4000);
  await pane.evaluate((/** @type {Element} */ el) => el.scrollTo({ top: 0, behavior: 'smooth' })).catch(() => {});
  await d.uncaption();

  // 1:00 - where the cards come from: the skill in Claude Code (condensed from the real run's summary)
  await terminal(d, 'Real Dowser run, 6 Nov 2026 - 11 minutes shown in 30 seconds, condensed from the run log', [
    { text: '~/dowser (master 4acad61) $ claude', cls: 'p', type: true, wait: 500 },
    { text: '> /dowser area:forge/src', cls: 'b', type: true, wait: 900 },
    { text: 'Dowser - developer mode - focused scan of forge/src', cls: 'a', wait: 700 },
    { text: 'Sources: 2 Jira tickets - 0 Confluence pages - Teamwork Graph goals unavailable', cls: 'd', wait: 800 },
    { text: 'Lens Opportunity ............ partial - no demand theme in the tickets', wait: 500 },
    { text: 'Lens UX friction ............ 3 cards', wait: 500 },
    { text: 'Lens Doc drift .............. 3 cards', wait: 500 },
    { text: 'Lens Security and CRA ....... 1 card', wait: 800 },
    { text: 'Verifying every quoted line against the code ... 7 verified, 0 dropped', cls: 'p', wait: 1000 },
    { text: 'Pushing to Dowser for Jira over MCP (dowser_proposals_push) ... 7 created', cls: 'a', wait: 1200 },
    { text: '', wait: 200 },
    { text: 'Top pick (43.6): Stop a stray space in the project key from opening a closed inbox to pushes', cls: 'w', wait: 1200 },
    { text: '  openIfExists checks access using the key exactly as sent (forge/src/core/app.mjs:53),', cls: 'd', wait: 300 },
    { text: '  but the push handlers trim it before writing. A key with a leading space skips the check.', cls: 'd', wait: 4500 },
  ]);

  // 1:30 - the push lands in the inbox (the real cards of that run, over the real MCP door)
  await pushOutbox(outbox, stack, process.env.DEMO_AREAS);
  await open("inbox");
  const picker = page.getByRole('combobox').first();
  await picker.waitFor();
  await d.caption('The same scan, now in the Jira inbox', 0);
  await d.wait(1200);
  const opts = await picker.locator('option').allInnerTexts();
  await picker.selectOption({ label: /** @type {string} */ (opts.find((/** @type {string} */ o) => o.startsWith('github-com-xkazm04-dowser'))) });
  await items.first().waitFor();
  await d.wait(1500);
  const hero = items.filter({ hasText: 'Stop a stray space' }).first();
  await d.caption('A real access-control bypass, found by Dowser in its own code', 0);
  await d.highlight(hero, 3000);
  await d.click(hero);
  await d.wait(3500);

  // 1:50 - triage: Accept creates the Jira issue
  await d.caption('Accept creates the Jira issue - with the evidence attached', 0);
  await d.click(page.locator('button[aria-keyshortcuts="a"]'));
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  await d.wait(3000);
  await d.click(dlg.getByRole('button', { name: 'Create issue' }));
  await dlg.waitFor({ state: 'hidden' });
  await d.wait(2500);

  // 2:05 - reject with a reason: the next scan learns
  const docCard = items.filter({ hasText: 'State each JSON input' }).first();
  await d.click(docCard);
  await d.wait(1500);
  await d.caption('Reject with a reason - the next scan learns what to leave out', 0);
  await d.click(page.locator('button[aria-keyshortcuts="r"]'));
  await dlg.waitFor();
  await d.click(dlg.getByText('Not worth it', { exact: true }));
  await d.wait(1500);
  await d.click(dlg.getByRole('button', { name: 'Reject', exact: true }));
  await dlg.waitFor({ state: 'hidden' });
  await d.wait(8000); // the undo window passes, so the verdict is committed before the pull
  await d.uncaption();

  // 2:25 - the loop closes: the next scan pulls the verdicts (a real call to the local core)
  const key = 'github-com-xkazm04-dowser';
  const pulled = await withMcp(stack.db, (mcp) => mcp.tool('dowser_verdicts_pull', { project_key: key }));
  /** @type {{status: string, external_ref?: string, reason?: string, issue_ref?: string}[]} */
  const vs = pulled.verdicts ?? [];
  await terminal(d, 'The next scan starts by pulling the decisions made in Jira (live call to dowser_verdicts_pull)', [
    { text: '> /dowser', cls: 'b', type: true, wait: 800 },
    { text: 'Pulling verdicts from Dowser for Jira ...', cls: 'a', wait: 900 },
    ...vs.map((v) => ({ text: `  ${v.external_ref}  ${v.status}${v.issue_ref ? `  -> Jira ${v.issue_ref}` : ''}${v.reason ? `  reason: ${v.reason}` : ''}`, wait: 700 })),
    { text: '', wait: 200 },
    { text: 'Rejected cards stay out of every later scan. Accepted ones become examples for their lens.', cls: 'p', wait: 4500 },
  ]);

  // 2:40 - the created Jira issue carries its evidence (the issue panel)
  const issue = vs.find((v) => v.issue_ref)?.issue_ref;
  if (issue) {
    await open(`panel&issue=${issue}`);
    await page.locator('h2').first().waitFor();
    await d.caption(`On the Jira issue ${issue}: the Dowser evidence panel - why it exists and who decided`, 0);
    await d.wait(5000);
    await d.uncaption();
  }

  // 2:45 - MCP and the open-source skill (the bonus), then the depth after 3:00
  await open("settings");
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
  await d.caption('The tools are a rovo:mcp server: Claude Code, Codex or any MCP agent can use them', 0, 'top');
  await page.locator('.dw-setup').scrollIntoViewIfNeeded();
  await d.highlight(page.locator('.dw-setup'), 4500);
  await d.uncaption();

  await open("map");
  await page.getByRole('heading', { name: 'Opportunity map', level: 1 }).waitFor();
  await d.caption('The opportunity map: where the proposals cluster, by area and lens', 4500);

  await open("reflect");
  await page.getByRole('heading', { name: 'What Dowser learned', level: 1 }).waitFor();
  await d.caption('Learning: what your decisions taught Dowser, and where its predictions earned trust', 5000);

  await page.setContent(BLANK);
  await d.title('Dowser', 'Open-source skill (MIT) &middot; Dowser for Jira on Forge &middot; rovo:mcp, Rovo agent, Confluence', 6000);
}
