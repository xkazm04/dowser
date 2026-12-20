// @ts-check
// The Codegeist demo, blended variant (docs/concepts/codegeist-submission.md sections 5 and 6), against the local
// stack: the real Forge core and the real Custom UI (tools/demo/stack.mjs, started fresh before each take).
//
//   bash tools/demo/restart-stack.sh
//   DEMO_OUTBOX=<outbox.json> DEMO_AREAS=<areas.json> node tools/demo/record.mjs tools/demo/scenes/blended.mjs --out <dir>
//
// DEMO_OUTBOX is the real Nov 6 self-scan's push (dowser.mjs outbox on a copy of its store), so the cards that land
// are the cards that scan found. The terminal scenes are condensed from that run's own summary and say so on screen.
//
// Story: a cold open on the finding itself, then how it got there - 1 Scan, 2 Triage, 3 Close the loop, 4 Learn -
// then the receipts and how to try it.
/// <reference lib="dom" />
import { pushOutbox, readStack } from '../push-real.mjs';
import { withMcp } from '../../../e2e/lib/mcp.mjs';

const TERM_CSS = `
*{box-sizing:border-box}body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
 background:radial-gradient(900px 520px at 50% 40%,#13284d 0%,#0a1630 50%,#050912 100%);font-family:"Segoe UI Variable Display","Segoe UI",system-ui}
#tag{color:#8ea3c4;font:500 14px/1 inherit;letter-spacing:.06em;margin-bottom:14px;padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.05)}
#win{width:1180px;height:660px;border-radius:14px;overflow:hidden;background:#0d1117;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08)}
#bar{height:40px;display:flex;align-items:center;gap:8px;padding:0 16px;background:#161b22;border-bottom:1px solid #222a35}
#bar i{width:12px;height:12px;border-radius:50%;display:block}#bar span{flex:1;text-align:center;color:#8b949e;font:500 14px/1 inherit;margin-right:52px}
#t{padding:22px 28px;color:#c9d1d9;font:17px/1.6 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap}
.p{color:#7ee787}.d{color:#8b949e}.a{color:#79c0ff}.w{color:#F5A524;font-weight:700}.b{font-weight:700;color:#fff}.ok{color:#7ee787}
.box{margin-top:10px;padding:14px 18px;border:1px solid #3d2f12;border-left:4px solid #F5A524;border-radius:8px;background:rgba(245,165,36,.06)}`;

/**
 * A terminal window: each line is typed (prompt lines), printed, or shown with a spinner that resolves to its result.
 * @param {any} d @param {string} tag @param {string} title
 * @param {{text: string, cls?: string, type?: boolean, spin?: number, done?: string, box?: boolean, wait?: number}[]} lines
 */
async function terminal(d, tag, title, lines) {
  await d.page.setContent(`<html><head><style>${TERM_CSS}</style></head><body><div id="tag"></div><div id="win"><div id="bar">
    <i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span></span></div><div id="t"></div></div></body></html>`);
  await d.page.evaluate((/** @type {string[]} */ [a, b]) => {
    /** @type {HTMLElement} */ (document.getElementById('tag')).textContent = a;
    /** @type {HTMLElement} */ (document.querySelector('#bar span')).textContent = b;
  }, [tag, title]);
  for (const l of lines) {
    await d.page.evaluate((/** @type {any} */ l) => new Promise((done) => {
      const parent = l.box ? (document.querySelector('#t .box:last-child') ?? (() => { const b = document.createElement('div'); b.className = 'box'; document.getElementById('t')?.appendChild(b); return b; })()) : /** @type {HTMLElement} */ (document.getElementById('t'));
      const el = document.createElement('div');
      if (l.cls) el.className = l.cls;
      parent.appendChild(el);
      if (l.spin) {
        const f = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
        let i = 0;
        const id = setInterval(() => { el.textContent = `${f[i++ % f.length]} ${l.text}`; }, 80);
        setTimeout(() => {
          clearInterval(id);
          el.innerHTML = '';
          const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '✓ ';
          const tx = document.createElement('span'); tx.textContent = `${l.text}`;
          const dn = document.createElement('span'); dn.className = 'b'; dn.textContent = l.done ? `  ${l.done}` : '';
          el.append(ok, tx, dn);
          done(undefined);
        }, l.spin);
        return;
      }
      if (!l.type) { el.textContent = l.text; done(undefined); return; }
      let i = 0;
      const tick = () => { el.textContent = l.text.slice(0, ++i); if (i < l.text.length) setTimeout(tick, 42); else done(undefined); };
      tick();
    }), l);
    await d.wait(l.wait ?? 500);
  }
}

/** @param {any} d */
export default async function (d) {
  const stack = readStack();
  const outbox = process.env.DEMO_OUTBOX;
  if (!outbox) throw new Error('set DEMO_OUTBOX to the outbox JSON of the real scan');
  const { page } = d;
  const KEY = 'github-com-xkazm04-dowser';
  /** A real load of a UI route (a hash-only goto after setContent would not reload the app). @param {string} r */
  const open = async (r) => { await page.goto('about:blank'); await page.goto(`${stack.ui}#${r}`); };
  const items = page.getByRole('region', { name: 'Proposals' }).getByRole('listitem');
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  const dlg = page.getByRole('dialog');
  const openInbox = async () => {
    await open('inbox');
    const picker = page.getByRole('combobox').first();
    await picker.waitFor();
    const opts = await picker.locator('option').allInnerTexts();
    const label = opts.find((/** @type {string} */ o) => o.startsWith(KEY));
    if (label) await picker.selectOption({ label });
    await items.first().waitFor();
  };
  const hero = items.filter({ hasText: 'Stop a stray space' }).first();

  // ---- cold open: the finding first ------------------------------------------------------------------------------
  await d.card({
    style: 'hero',
    kicker: 'Found by an AI scan, in a real codebase',
    title: 'Any signed-in account could<br>overwrite a <em>closed</em> team backlog.',
    sub: 'One leading space in a project key skipped the access check.',
  }, 6000, async () => {
    await pushOutbox(outbox, stack, process.env.DEMO_AREAS);
    await openInbox();
    await hero.click();
    await pane.getByRole('heading').first().waitFor();
    await page.mouse.move(1000, 700);
  });
  const heading = pane.getByRole('heading').first();
  await d.focus([heading, pane.locator('p').first()], {
    zoom: 1.7, ms: 6500,
    note: { kicker: 'Security and CRA lens', title: 'The card says what to fix, and why it matters', body: 'Dowser found this in its own Forge backend. It scored 43.6, the top pick of its scan.' },
  });
  const views = pane.getByRole('region', { name: 'Supporting views' });
  await views.locator('h3').scrollIntoViewIfNeeded();
  await d.wait(300);
  await d.focus([views.locator('h3'), views.getByRole('table').first()], {
    zoom: 1.6, ms: 6000,
    note: { kicker: 'Evidence', title: 'Every claim quotes the code', body: 'Both sides of the contradiction are quoted, and each quote is checked against the code before the card is shown.' },
  });

  await d.card({
    style: 'hero',
    kicker: 'Dowser for Jira',
    title: 'Your coding agent proposes what to build.<br><em>Your team decides in Jira.</em>',
    sub: 'Evidence-backed backlog proposals from your code, tickets and docs. Every decision teaches the next scan.',
  }, 6000);

  d.chapters(['Scan', 'Triage', 'Close the loop', 'Learn']);

  // ---- 1 Scan: the skill in Claude Code (condensed from the real run's summary) -----------------------------------
  d.chapter(0);
  await terminal(d, 'REAL RUN · 6 NOV 2026 · 11 MINUTES CONDENSED FROM ITS LOG', 'claude  ~/dowser', [
    { text: '~/dowser (master 4acad61) $ claude', cls: 'p', type: true, wait: 300 },
    { text: '> /dowser area:forge/src', cls: 'b', type: true, wait: 700 },
    { text: 'Dowser · developer mode · focused scan of forge/src', cls: 'a', wait: 400 },
    { text: 'Context from Jira: 2 tickets · Confluence: 0 pages', cls: 'd', wait: 600 },
    { text: '', wait: 100 },
    { text: 'Opportunity lens', spin: 1300, done: 'no demand theme in the tickets', wait: 150 },
    { text: 'UX friction lens', spin: 1100, done: '3 proposals', wait: 150 },
    { text: 'Doc drift lens', spin: 1100, done: '3 proposals', wait: 150 },
    { text: 'Security and CRA lens', spin: 1300, done: '1 proposal', wait: 150 },
    { text: 'Re-checking every quote against the code', spin: 1500, done: '7 of 7 hold', wait: 150 },
    { text: 'Pushing to Dowser for Jira over MCP', spin: 1300, done: '7 created', wait: 600 },
    { text: 'Top pick  43.6  Security and CRA', cls: 'w', box: true, wait: 300 },
    { text: 'Stop a stray space in the project key from opening a closed inbox to pushes', cls: 'b', box: true, wait: 300 },
    { text: 'openIfExists checks access with the key as sent (forge/src/core/app.mjs:53);', cls: 'd', box: true, wait: 100 },
    { text: 'the push handlers trim it before they write. A leading space skips the check.', cls: 'd', box: true, wait: 600 },
  ]);
  await d.say('Developers run /dowser in Claude Code or Codex. Four lenses read the code.', 0);
  await d.focus(page.locator('#t .box'), { zoom: 1.5, spot: true, ms: 4500 });
  d.unsay();

  // ---- 2 Triage: the inbox in Jira ----------------------------------------------------------------------------
  d.chapter(1);
  await d.cut(openInbox);
  await d.say('The proposals land in a triage inbox in Jira, ranked by score', 0);
  await d.focus(page.getByRole('region', { name: 'Proposals' }), { zoom: 1.35, ms: 4000, spot: false });
  await d.click(hero);
  await d.wait(600);
  await d.say('Accept creates the Jira issue, with the evidence attached', 0);
  await d.click(page.locator('button[aria-keyshortcuts="a"]'));
  await dlg.waitFor();
  await d.wait(400);
  await d.focus(dlg, { zoom: 1.5, ms: 0, note: { kicker: 'Accept', title: 'A real Jira issue, in your project', body: 'The issue links back to the card, its quotes and its score.' } });
  await d.wait(3500);
  d.unfocus();
  await d.click(dlg.getByRole('button', { name: 'Create issue' }));
  await dlg.waitFor({ state: 'hidden' });
  const toast = page.getByText(/accepted as DOW-/).first();
  await toast.waitFor();
  await d.focus(toast, { zoom: 1.6, ms: 2800, pad: 14 });
  d.unsay();

  const docCard = items.filter({ hasText: 'State each JSON input' }).first();
  await d.click(docCard);
  await d.wait(900);
  await d.say('Reject with a reason. The next scan leaves that kind of proposal out.', 0);
  await d.click(page.locator('button[aria-keyshortcuts="r"]'));
  await dlg.waitFor();
  await d.wait(300);
  await d.focus(dlg, { zoom: 1.5, ms: 0, note: { kicker: 'Reject', title: 'Reasons are training data', body: 'Not worth it, wrong area, already known: each reason steers what the lenses look for next time.' } });
  await d.wait(1800);
  await d.click(dlg.getByText('Not worth it', { exact: true }));
  await d.wait(1200);
  await d.click(dlg.getByRole('button', { name: 'Reject', exact: true }));
  d.unfocus();
  await dlg.waitFor({ state: 'hidden' });
  await d.wait(1800);
  d.unsay();
  await d.cut(() => page.waitForTimeout(8000)); // the undo window passes, so the verdict is committed before the pull

  // ---- 3 Close the loop: the next scan pulls the decisions (a real call to the local core) ------------------------
  d.chapter(2);
  /** @type {{status: string, external_ref?: string, reason?: string, issue_ref?: string}[]} */
  let vs = [];
  await d.cut(async () => {
    const pulled = await withMcp(stack.db, (mcp) => mcp.tool('dowser_verdicts_pull', { project_key: KEY }));
    vs = pulled.verdicts ?? [];
  });
  await terminal(d, 'LIVE CALL · dowser_verdicts_pull', 'claude  ~/dowser', [
    { text: '> /dowser', cls: 'b', type: true, wait: 500 },
    { text: 'Pulling decisions from Dowser for Jira', spin: 1400, done: `${vs.length} verdicts`, wait: 300 },
    ...vs.map((v) => ({ text: `  ${v.status === 'accepted' ? '✓' : '✗'} ${v.status.padEnd(9)}${v.issue_ref ? `  Jira ${v.issue_ref}` : ''}${v.reason ? `  reason: ${v.reason}` : ''}`, cls: v.status === 'accepted' ? 'p' : 'w', wait: 500 })),
    { text: '', wait: 100 },
    { text: 'Rejected proposals stay out of every later scan.', cls: 'd', wait: 200 },
    { text: 'Accepted ones become examples for their lens.', cls: 'd', wait: 600 },
  ]);
  await d.say('The next scan starts by pulling what the team decided', 4500);

  const issue = vs.find((v) => v.issue_ref)?.issue_ref;
  if (issue) {
    await d.cut(async () => { await open(`panel&issue=${issue}`); await page.locator('h2').first().waitFor(); });
    await d.say(`On ${issue} itself, the Dowser panel shows why the issue exists and who decided`, 0);
    await d.frame({ x: 0, y: 0, width: 900, height: 560 }, 1.45);
    await d.wait(5000);
    d.unfocus();
    d.unsay();
  }

  await d.cut(async () => {
    await open('settings');
    await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
    await page.locator('.dw-setup').scrollIntoViewIfNeeded();
  });
  await d.focus(page.locator('.dw-setup'), {
    zoom: 1.45, ms: 6000,
    note: { kicker: 'rovo:mcp', title: 'Any MCP agent can use Dowser', body: 'Claude Code, Codex or any MCP client: 13 tools behind Atlassian\'s MCP gateway. This check turns green on the first call.' },
  });

  // ---- 4 Learn ------------------------------------------------------------------------------------------------
  d.chapter(3);
  await d.cut(async () => { await open('map'); await page.getByRole('heading', { name: 'Opportunity map', level: 1 }).waitFor(); await page.waitForTimeout(1200); });
  await d.say('The opportunity map: where the proposals cluster, by area and lens', 4500);
  await d.cut(async () => { await open('reflect'); await page.getByRole('heading', { name: 'What Dowser learned', level: 1 }).waitFor(); });
  await d.focus([page.getByText(/brought 7 new items/).first(), page.getByText(/most common reason/).first()], {
    zoom: 1.6, ms: 5500,
    note: { kicker: 'Learning', title: 'What your decisions taught Dowser', body: 'Accept rates per lens, the reasons you say no, and where its predictions earned trust.' },
  });
  d.chapter(-1);

  // ---- receipts and the ask -----------------------------------------------------------------------------------
  await d.card({
    style: 'end',
    kicker: 'Dowser on Dowser · ten scans of its own repository',
    title: 'Every proposal was real.',
    stats: [
      { value: '65', label: 'proposals, 65 real' },
      { value: '58', label: 'accepted and built' },
      { value: '$51.67', label: 'total model cost' },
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
