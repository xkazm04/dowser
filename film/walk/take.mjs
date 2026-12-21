// @ts-check
// The film's capture adapter (the demo-film kit's consumer contract): drives the real Dowser stack beat by beat and
// writes film/take/take.mp4 with film/take/take.json, the kit's Take.
//
//   DEMO_SEED=tools/demo/story-seed.json bash tools/demo/restart-stack.sh && node tools/demo/seed-story.mjs
//   node film/walk/take.mjs            the take: needs the measured narration (kit narrate) for every capture beat
//   node film/walk/take.mjs --walk     a dry walk: no holds, a still per beat and film/out/walk/contact.html
//
// How a beat is captured (knowledge/media-generation/production-ops/live-system-demo-film):
//   - pre() runs OFF-window: navigation, picking an inbox, selecting a card. A jump never lands inside a window, so a
//     page load or a blank page is never part of the film.
//   - the window opens, act() runs the beat's real actions, and the window closes once the beat's measured hold
//     (max(clip, settle) + breath, audio/manifest.json) has passed since the window opened: the voice sets the clock.
//   - every claim the narration makes is checked on the rendered page (check()); a failed check is recorded, the take
//     carries on, and the run exits 1 at the end naming every failed beat.
//   - frames come from the CDP screencast, stamped on arrival (not the screencast's own timestamp); each window is cut
//     from them and the windows are joined in film.json's order, so the take's clock is the film's.
// Rects are logged in video pixels (the take is 1920x1080; the page is 1440x810 CSS at a device scale of 4/3).
// What is real and what is staged is stated in film/README.md.
/// <reference lib="dom" />
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withMcp } from '../../e2e/lib/mcp.mjs';
import { readStack } from '../../tools/demo/push-real.mjs';
import { learn, PERSONAS } from '../../tools/demo/seed-story.mjs';
import { diffWindow, terminal } from '../../tools/demo/scenes/lib.mjs';

const FILM = dirname(dirname(fileURLToPath(import.meta.url)));
const WALK = process.argv.includes('--walk');
const OUT = join(FILM, 'out', WALK ? 'walk' : 'take');
const FRAMES = join(OUT, 'frames');
const TAKE = join(FILM, 'take');
const FIX_DIFF = process.env.DEMO_FIX ?? 'C:/Users/kazda/Videos/dowser-demo/fix/DW-170.diff';
const VW = 1440, VH = 810, DPR = 4 / 3;
const PLUMBLINE = 'github-com-xkazm04-plumbline';

const film = JSON.parse(readFileSync(join(FILM, 'film.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(FILM, 'audio', 'manifest.json'), 'utf8'));
/** @param {any} b */
const holdOf = (b) => Math.max(manifest.clips[b.id]?.ms ?? 0, b.settleMs) + film.breathMs;
/** ms from the clip's start at which `phrase` of beat `id` is spoken. @param {string} id @param {string} phrase */
const onset = (id, phrase) => {
  const b = film.beats.find((/** @type {any} */ x) => x.id === id);
  const at = manifest.clips[id]?.onsets?.[b.line.indexOf(phrase)];
  if (at === undefined) throw new Error(`no onset for "${phrase}" in ${id}`);
  return at;
};
if (!WALK) {
  const missing = film.beats.filter((/** @type {any} */ b) => b.capture && !manifest.clips[b.id]).map((/** @type {any} */ b) => b.id);
  if (missing.length || (manifest.estimated ?? []).length) {
    process.stderr.write(`the narration is not measured for: ${[...missing, ...(manifest.estimated ?? [])].join(', ')}; run the kit's narrate first\n`);
    process.exit(2);
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
mkdirSync(TAKE, { recursive: true });
const stack = readStack();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: DPR });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);

/** @type {{t: number, file: string}[]} */
const frames = [];
cdp.on('Page.screencastFrame', (f) => {
  const t = Date.now();
  const file = join(FRAMES, `${String(frames.length).padStart(6, '0')}.jpg`);
  writeFileSync(file, Buffer.from(f.data, 'base64'));
  frames.push({ t, file });
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VW * DPR, maxHeight: VH * DPR, everyNthFrame: 1 });
/** A repaint, so the screencast sends the current picture at a window's edge even when nothing moves. */
const nudge = () => page.evaluate(() => {
  let n = /** @type {HTMLElement | null} */ (document.getElementById('__nudge'));
  if (!n) { n = document.createElement('div'); n.id = '__nudge'; n.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;z-index:2147483647'; document.documentElement.appendChild(n); }
  n.style.background = n.style.background === 'rgba(0, 0, 0, 0.01)' ? 'rgba(0, 0, 0, 0.02)' : 'rgba(0, 0, 0, 0.01)';
}).catch(() => {});

// ---- the app's helpers ------------------------------------------------------------------------------------------
const items = page.getByRole('region', { name: 'Proposals' }).getByRole('listitem');
const pane = page.getByRole('region', { name: 'Selected proposal' });
const dlg = page.getByRole('dialog');
/** @param {string} r */
const open = async (r) => { await page.goto('about:blank'); await page.goto(`${stack.ui}#${r}`); };
/** @param {string} key */
const pick = async (key) => {
  const picker = page.getByRole('combobox').first();
  await picker.locator('option', { hasText: key }).first().waitFor({ state: 'attached', timeout: 15000 });
  const label = (await picker.locator('option').allInnerTexts()).find((o) => o.startsWith(key));
  if (!label) throw new Error(`no option ${key}`);
  await picker.selectOption({ label });
};
/** @param {string} key */
const openInbox = async (key) => { await open('inbox'); await pick(key); await items.first().waitFor(); };
/** Waits until no finite animation runs (at most 3 s), so a still or a window edge is not mid-motion. */
const settled = async () => {
  for (let i = 0; i < 30; i++) {
    const n = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming?.().iterations !== Infinity).length).catch(() => 0);
    if (n === 0) return;
    await page.waitForTimeout(100);
  }
};

/**
 * The terminal and diff windows of tools/demo/scenes/lib.mjs, with the line timings scaled so the whole animation
 * takes at most `share` of what is left of the beat's hold (the hold's sub-consumer rule).
 * @param {any[]} lines @param {number} budgetMs
 */
const fit = (lines, budgetMs) => {
  const nominal = lines.reduce((s, l) => s + (l.wait ?? 500) + (l.spin ?? 0) + (l.type ? l.text.length * 42 : 0), 0);
  const k = Math.min(1, budgetMs / nominal);
  return lines.map((l) => ({ ...l, wait: Math.round((l.wait ?? 500) * k), spin: l.spin ? Math.max(350, Math.round(l.spin * k)) : undefined }));
};
const director = { page, wait: (/** @type {number} */ ms) => page.waitForTimeout(ms) };

// ---- the beats --------------------------------------------------------------------------------------------------
/** @typedef {{rect: (name: string, loc: import('@playwright/test').Locator) => Promise<void>, click: (loc: import('@playwright/test').Locator) => Promise<void>, check: (label: string, ok: boolean) => void, record: (k: string, v: unknown) => void, left: () => number, at: (ms: number) => Promise<void>}} Ctx */
/** @type {Record<string, {pre?: () => Promise<void>, act: (c: Ctx) => Promise<void>}>} */
const BEATS = {
  scan: {
    act: async (c) => {
      await terminal(director, 'A REAL RUN · 17 NOV 2026 · NINE MINUTES CONDENSED', 'claude  ~/plumbline', fit([
        { text: '~/plumbline $ claude', cls: 'p', type: true, wait: 250 },
        { text: '> /dowser', cls: 'b', type: true, wait: 500 },
        { text: 'Opportunity lens', spin: 900, done: '4 proposals', wait: 120 },
        { text: 'UX friction lens', spin: 900, done: '5 proposals', wait: 120 },
        { text: 'Doc drift lens', spin: 900, done: '6 proposals', wait: 120 },
        { text: 'Security and CRA lens', spin: 900, done: '3 proposals', wait: 120 },
        { text: 'Re-checking every quote against the code', spin: 1100, done: '18 of 18 hold', wait: 120 },
        { text: 'Pushing to Dowser for Jira', spin: 900, done: '18 created', wait: 350 },
        { text: 'Top pick  72.2  Doc drift', cls: 'w', box: true, wait: 200 },
        { text: 'README quickstart verifies against a trust file no step creates', cls: 'b', box: true, wait: 300 },
      ], c.left() * 0.8));
      await c.rect('top-pick', page.locator('#t .box'));
      c.check('the top pick is the README card', (await page.locator('#t .box').innerText()).includes('README quickstart'));
    },
  },
  card: {
    pre: async () => {
      await openInbox(PLUMBLINE);
      await items.filter({ hasText: 'README quickstart verifies' }).first().click();
      await pane.getByRole('heading').first().waitFor();
      await page.mouse.move(VW - 4, VH - 4);
    },
    act: async (c) => {
      const head = pane.locator('.dwr-detail__titlerow');
      await c.rect('card-head', head.first());
      c.check('the card is the README quickstart', (await pane.getByRole('heading').first().innerText()).includes('README quickstart'));
      await c.at(onset('card', 'Both sides') - 1300);
      const ev = pane.getByRole('region', { name: 'Evidence' });
      await ev.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      await page.waitForTimeout(700);
      await c.rect('evidence', ev);
      const text = await ev.innerText();
      c.check('evidence quotes README.md and the code', text.includes('README.md') && text.includes('src/cli/files.ts'));
    },
  },
  accept: {
    pre: async () => { await pane.evaluate((el) => el.scrollTo?.({ top: 0 })).catch(() => {}); },
    act: async (c) => {
      await page.waitForTimeout(500);
      await c.click(page.locator('button[aria-keyshortcuts="a"]'));
      await dlg.waitFor();
      await page.waitForTimeout(400);
      await c.rect('dialog', dlg);
      await c.at(onset('accept', 'a real Jira issue') + 2400);
      await c.click(dlg.getByRole('button', { name: 'Create issue' }));
      const toast = page.getByText(/accepted as PLB-/).first();
      await toast.waitFor();
      await c.rect('toast', toast);
      c.record('issue', (await toast.innerText()).match(/PLB-\d+/)?.[0]);
      c.check('a Jira issue was created', /PLB-\d+/.test(await toast.innerText()));
    },
  },
  portfolio: {
    pre: async () => {
      await open('reflect');
      await pick('All projects');
      await page.getByRole('region', { name: 'Projects', exact: true }).waitFor();
      await page.waitForTimeout(1500);
      await settled();
    },
    act: async (c) => {
      await c.rect('kpis', page.locator('.dwr-kpis').first());
      await c.rect('yield', page.getByRole('region', { name: 'Lens yield across projects' }));
      await c.rect('projects', page.getByRole('region', { name: 'Projects', exact: true }));
      const kpi = await page.locator('.dwr-kpis').first().innerText();
      c.check('three projects, 157 proposals', /\b3\b/.test(kpi) && kpi.includes('157'));
    },
  },
  reject: {
    pre: async () => {
      await openInbox(PERSONAS);
      await page.getByLabel('Filter by lens').selectOption('doc-drift');
      await page.waitForTimeout(900);
      await items.filter({ hasText: 'Cockpit guide cites' }).first().click();
      await pane.getByRole('heading').first().waitFor();
      await page.mouse.move(VW - 4, VH - 4);
      await settled();
    },
    act: async (c) => {
      await page.waitForTimeout(2900); // the chapter card covers the first 2.4 s of this beat
      await c.click(page.locator('button[aria-keyshortcuts="r"]'));
      await dlg.waitFor();
      await page.waitForTimeout(500);
      await c.rect('dialog', dlg);
      await c.click(dlg.getByRole('radio', { name: /Not worth it/ }));
      await dlg.locator('#dw-reject-note').pressSequentially('Path pointers in contributor docs: we fix them with the code', { delay: 28 });
      await page.waitForTimeout(300);
      await c.click(dlg.getByRole('button', { name: 'Reject', exact: true }));
      await dlg.waitFor({ state: 'hidden' });
      c.check('the card was rejected', true);
    },
  },
  rule: {
    pre: async () => {
      await page.waitForTimeout(8500); // the undo window passes, so the verdict is committed before the pull
      const r = await learn(stack);
      if (!r.offers[0]) throw new Error('the rule engine offered no rule');
      ruleText = r.offers[0].text;
      await open('reflect');
      await pick(PERSONAS);
      await page.getByRole('button', { name: 'Accept rule' }).waitFor();
      await page.waitForTimeout(800);
      await settled();
    },
    act: async (c) => {
      const need = page.locator('.dwr-need').first();
      await c.rect('rule', need);
      await c.rect('kpis', page.locator('.dwr-kpis').first());
      c.check('the offered rule is the one the engine drafted', (await need.locator('textarea').inputValue()) === ruleText);
      c.record('rule', ruleText);
      await c.at(onset('rule', 'accepts it') + 300);
      await c.click(page.getByRole('button', { name: 'Accept rule' }));
      await page.waitForTimeout(900);
      c.check('rules learned reads 1', /RULES LEARNED\s*1/i.test(await page.locator('.dwr-kpis').first().innerText()));
    },
  },
  build: {
    pre: async () => {
      work = await withMcp(stack.db, async (mcp) => {
        const list = await mcp.tool('dowser_work_list', { project_key: PERSONAS, queue: 'open' });
        const item = (list.items ?? []).find((/** @type {any} */ i) => String(i.title).startsWith('Observability guide promises'));
        if (!item) throw new Error('the fix card is not in the Personas work queue');
        const got = await mcp.tool('dowser_work_get', { ref: item.ref });
        await mcp.tool('dowser_work_report', { ref: item.ref, status: 'started' });
        return { ref: item.ref, title: item.title, issue: got.issue_ref, doneWhen: (got.done_when ?? []).length };
      });
    },
    act: async (c) => {
      await terminal(director, 'BUILD MODE · THE WORK TOOLS CALLED LIVE', 'claude  ~/personas', fit([
        { text: `> /dowser build ${work.ref}`, cls: 'b', type: true, wait: 400 },
        { text: 'Reading the brief', spin: 900, done: work.title, wait: 150 },
        { text: 'Telling Jira the work started', spin: 800, done: `comment on ${work.issue}`, wait: 250 },
        { text: 'Fix: say what the click does; drop the date nobody reads', cls: 'a', wait: 300 },
        { text: 'Typecheck, lint and 18 tests', spin: 1000, done: 'pass', wait: 150 },
        { text: 'The card\'s "done when" lines', spin: 900, done: `${work.doneWhen} of ${work.doneWhen} gone`, wait: 250 },
        { text: 'On a branch. Nothing committed or pushed until you say so.', cls: 'w', box: true, wait: 300 },
      ], c.left() * 0.8));
      c.record('issue', work.issue);
      c.check('the work report reached Jira', typeof work.issue === 'string' && work.issue.startsWith('PER-'));
    },
  },
  diff: {
    act: async (c) => {
      await diffWindow(director, 'THE CHANGE BUILD MODE MADE · PERSONAS, ON A BRANCH', 'git diff', readFileSync(FIX_DIFF, 'utf8'), {
        fold: { 'OverviewFilterContext.tsx': 'the stored date and its setter, removed', 'useObservabilityData.ts': 'stops passing the setter on' },
      });
      await page.waitForTimeout(300);
      await c.rect('doc-hunk', page.locator('.fb[data-path$="README.md"]'));
      await c.rect('code-hunk', page.locator('.fb[data-path$="ObservabilityDashboard.tsx"]'));
      c.check('the guide line was changed', (await page.locator('.fb[data-path$="README.md"]').innerText()).includes('whose list is not narrowed'));
    },
  },
};
let ruleText = '';
/** @type {{ref: string, title: string, issue?: string, doneWhen: number}} */
let work = { ref: '', title: '', doneWhen: 0 };

// ---- the run ----------------------------------------------------------------------------------------------------
const K = (VW * DPR) / VW;
const t0 = Date.now();
/** @type {any[]} */
const windows = [];
/** @type {string[]} */
const failed = [];
await page.setContent('<html><body style="margin:0;background:#f5f6fb"></body></html>');
for (const b of film.beats) {
  if (!b.capture) continue;
  const def = BEATS[b.capture.beat];
  const hold = WALK ? 0 : holdOf(b);
  /** @type {any} */
  const w = { id: b.id, rects: {}, clicks: [], checks: [], record: {} };
  windows.push(w);
  try {
    if (!def) throw new Error(`no capture for ${b.capture.beat}`);
    if (def.pre) await def.pre();
    await nudge();
    await page.waitForTimeout(120);
    w.start = Date.now();
    /** @type {Ctx} */
    const c = {
      rect: async (name, loc) => {
        const r = await loc.boundingBox();
        if (!r) throw new Error(`no box for ${name}`);
        w.rects[name] = { x: Math.round(r.x * K), y: Math.round(r.y * K), w: Math.round(r.width * K), h: Math.round(r.height * K) };
      },
      click: async (loc) => {
        const r = await loc.boundingBox();
        if (r) w.clicks.push({ x: Math.round((r.x + r.width / 2) * K), y: Math.round((r.y + r.height / 2) * K), atMs: Date.now() - w.start });
        await loc.click();
      },
      check: (label, ok) => { w.checks.push({ label, ok }); },
      record: (k, v) => { if (v !== undefined) w.record[k] = v; },
      left: () => Math.max(1500, (hold || 8000) - (Date.now() - w.start)),
      at: async (ms) => { if (!WALK) { const d = ms - (Date.now() - w.start); if (d > 0) await page.waitForTimeout(d); } },
    };
    await def.act(c);
    if (WALK) {
      await settled();
      await page.screenshot({ path: join(OUT, `${b.id}.png`) });
    } else {
      const d = hold - (Date.now() - w.start);
      if (d > 0) await page.waitForTimeout(d);
      else w.overrun = -d;
    }
  } catch (e) {
    w.error = e instanceof Error ? e.message.split('\n')[0] : String(e);
  }
  await nudge();
  await page.waitForTimeout(60);
  w.end = WALK ? Date.now() : Math.max(Date.now() - 60, w.start + hold);
  const bad = w.checks.filter((/** @type {any} */ x) => !x.ok).map((/** @type {any} */ x) => x.label);
  if (w.error || bad.length) failed.push(`${b.id}: ${w.error ?? bad.join('; ')}`);
  process.stderr.write(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${b.id.padEnd(10)} ${w.error ? `ERROR ${w.error}` : `${w.checks.filter((/** @type {any} */ x) => x.ok).length}/${w.checks.length} checks`}${w.overrun ? `  overran its hold by ${w.overrun} ms` : ''}\n`);
}
await cdp.send('Page.stopScreencast').catch(() => {});
await browser.close();

// ---- the join: each window's frames, in film order, on one clock --------------------------------------------------
if (!WALK) {
  const lines = [];
  /** @type {any[]} */
  const beats = [];
  let at = 0;
  for (const w of windows) {
    if (w.start === undefined) continue;
    const inWin = frames.filter((f) => f.t > w.start && f.t < w.end);
    const first = [...frames].reverse().find((f) => f.t <= w.start) ?? inWin[0];
    if (!first) { failed.push(`${w.id}: no frames`); continue; }
    const seq = [{ t: w.start, file: first.file }, ...inWin.filter((f) => f !== first)];
    seq.forEach((f, i) => {
      const next = i + 1 < seq.length ? seq[i + 1].t : w.end;
      lines.push(`file '${relative(OUT, f.file).replace(/\\/g, '/')}'`, `duration ${((next - f.t) / 1000).toFixed(4)}`);
    });
    const len = w.end - w.start;
    beats.push({ id: w.id, startMs: at, endMs: at + len, rects: w.rects, clicks: w.clicks, ...(Object.keys(w.record).length ? { record: w.record } : {}), ...(w.error ? { error: w.error } : {}) });
    at += len;
  }
  lines.push(lines[lines.length - 2]);
  writeFileSync(join(OUT, 'frames.txt'), `${lines.join('\n')}\n`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(OUT, 'frames.txt'),
    '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', join(TAKE, 'take.mp4')], { cwd: OUT });
  writeFileSync(join(TAKE, 'take.json'), `${JSON.stringify({ video: 'take/take.mp4', width: 1920, height: 1080, fps: 30, offsetUncertaintyMs: 34, beats }, null, 1)}\n`);
  process.stderr.write(`take: ${beats.length} beats, ${(at / 1000).toFixed(1)} s -> ${join(TAKE, 'take.mp4')}\n`);
} else {
  const rows = windows.map((w) => `<figure><img src="${w.id}.png" width="720"><figcaption><b>${w.id}</b> ${w.error ? `<em>${w.error}</em>` : ''} ${w.checks.map((/** @type {any} */ x) => `${x.ok ? '✓' : '✗'} ${x.label}`).join(' · ')}</figcaption></figure>`);
  writeFileSync(join(OUT, 'contact.html'), `<!doctype html><meta charset="utf-8"><style>body{font:14px system-ui;display:flex;flex-wrap:wrap;gap:16px;padding:16px}</style>${rows.join('')}`);
  process.stderr.write(`walk: ${join(OUT, 'contact.html')}\n`);
}
if (failed.length) {
  process.stderr.write(`FAILED beats (a diagnostic, not a take):\n  ${failed.join('\n  ')}\n`);
  process.exit(1);
}
