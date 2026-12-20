// @ts-check
/// <reference lib="dom" />
// Demo recorder, capture half. It drives a Chromium through one scene file and keeps two things:
//   - the frames: a CDP screencast at twice the CSS resolution (1440x810 CSS -> 2880x1620 JPEG), so a camera zoom in
//     the edit stays sharp (Playwright's recordVideo is a 1 Mbit/s VP8 stream and looks soft on YouTube);
//   - the timeline: what the scene asked a viewer to see (cards, captions, focus rectangles, notes, cursor moves,
//     clicks, chapters, cuts), with wall-clock times.
// Nothing is drawn into the page. tools/demo/compose.mjs renders the video from the two, so a caption, a zoom or a
// card can change without driving the browser again (`node tools/demo/compose.mjs <capture dir>`).
//
//   node tools/demo/record.mjs <scene.mjs> [--profile live|fresh] [--out <dir>] [--viewport 1440x810] [--no-compose]
//
// DEMO_PACE (default 1) multiplies every wait, to leave room for a voice-over.
//
// A scene module exports `default async function (d)`; `d` is the director below. A scene only reads and clicks;
// it never submits anything a viewer would not expect (an Accept in the demo is a deliberate step of the script).
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const VALUE_FLAGS = ['--profile', '--out', '--viewport'];
const opt = (/** @type {string} */ name, /** @type {string} */ dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const sceneFile = args.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1] ?? ''));
if (!sceneFile) {
  process.stderr.write('usage: node tools/demo/record.mjs <scene.mjs> [--profile live|fresh] [--out dir] [--viewport WxH] [--no-compose]\n');
  process.exit(2);
}
const [vw, vh] = opt('viewport', '1440x810').split('x').map(Number);
const DPR = 2;
const PACE = Number(process.env.DEMO_PACE || 1);
const name = basename(sceneFile).replace(/\.m?js$/, '');
const outDir = resolve(opt('out', join(tmpdir(), 'dowser-demo')));
const capDir = join(outDir, `${name}.capture`);
rmSync(capDir, { recursive: true, force: true });
mkdirSync(join(capDir, 'frames'), { recursive: true });
const live = opt('profile', 'fresh') === 'live';
const profile = live
  ? process.env.E2E_LIVE_PROFILE || join(homedir(), '.temper', 'chrome-profile')
  : join(tmpdir(), `dowser-demo-profile-${Date.now()}`);

const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: { width: vw, height: vh },
  deviceScaleFactor: DPR,
  args: [`--window-size=${vw},${vh + 90}`],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.bringToFront();

// The screencast: every composited frame, with the browser's wall-clock time.
/** @type {{file: string, t: number}[]} */
const frames = [];
const cdp = await context.newCDPSession(page);
let frameNo = 0;
cdp.on('Page.screencastFrame', (f) => {
  const file = `frames/${String(frameNo++).padStart(6, '0')}.jpg`;
  writeFileSync(join(capDir, file), Buffer.from(f.data, 'base64'));
  frames.push({ file, t: Math.round((f.metadata.timestamp ?? Date.now() / 1000) * 1000) });
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: vw * DPR, maxHeight: vh * DPR });

/** @typedef {{x: number, y: number, width: number, height: number}} Rect */
/** @type {Record<string, any>[]} */
const timeline = [];
const t0 = Date.now();
const log = (/** @type {Record<string, any>} */ e) => { timeline.push({ t: Date.now(), ...e }); };
const wait = (/** @type {number} */ ms) => page.waitForTimeout(ms * PACE);
let cursor = { x: vw * 0.62, y: vh * 0.7 };

/** One locator's box, or the box around several. @param {import('@playwright/test').Locator | import('@playwright/test').Locator[]} loc @returns {Promise<Rect | null>} */
async function rectOf(loc) {
  const all = Array.isArray(loc) ? loc : [loc];
  await all[0].scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  const boxes = (await Promise.all(all.map((l) => l.boundingBox({ timeout: 5000 }).catch(() => null)))).filter((b) => !!b);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}

/** The director a scene receives. Every method logs to the timeline; durations are wall-clock, scaled by DEMO_PACE. */
const d = {
  page,
  context,
  wait,
  live,
  /** The chapter names shown in the progress rail (once, at the start). @param {string[]} names */
  chapters(names) { log({ type: 'chapters', names }); },
  /** Enter chapter `i` (0-based); -1 hides the rail. @param {number} i */
  chapter(i) { log({ type: 'chapter', i }); },
  /**
   * A full-screen card over whatever the browser does meanwhile: `work` (a push, a page load) runs under it, and the
   * card stays at least `ms`.
   * @param {{kicker?: string, title: string, sub?: string, stats?: {value: string, label: string}[], foot?: string, style?: 'hero' | 'chapter' | 'end'}} card
   * @param {number} [ms] @param {() => Promise<unknown>} [work]
   */
  async card(card, ms = 4000, work) {
    const start = Date.now();
    log({ type: 'card', ...card, phase: 'in' });
    if (work) await work();
    const left = ms * PACE - (Date.now() - start);
    if (left > 0) await page.waitForTimeout(left);
    log({ type: 'card', phase: 'out' });
  },
  /** A caption (lower third). ms 0 leaves it up until the next say() or unsay(). @param {string} text @param {number} [ms] */
  async say(text, ms = 3500) {
    log({ type: 'say', text });
    if (ms > 0) { await wait(ms); d.unsay(); }
  },
  unsay() { log({ type: 'say', text: '' }); },
  /**
   * Point the camera at an element: the edit zooms to it, dims the rest and, with `note`, puts a callout beside it.
   * The scene must not scroll while a focus is up (the rectangle is taken once). ms 0 leaves it up until unfocus().
   * @param {import('@playwright/test').Locator | import('@playwright/test').Locator[]} loc
   * @param {{note?: {kicker?: string, title: string, body?: string}, zoom?: number, spot?: boolean, pad?: number, ms?: number}} [o]
   */
  async focus(loc, o = {}) {
    const r = await rectOf(loc);
    if (!r) return;
    const pad = o.pad ?? 10;
    log({ type: 'focus', rect: { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad }, zoom: o.zoom ?? 1.6, spot: o.spot ?? true, note: o.note });
    const ms = o.ms ?? 3000;
    if (ms > 0) { await wait(ms); d.unfocus(); }
  },
  /** Camera on a rectangle in CSS pixels (no element needed). @param {Rect} rect @param {number} [zoom] */
  frame(rect, zoom = 1.4) { log({ type: 'focus', rect, zoom, spot: false }); },
  unfocus() { log({ type: 'focus', rect: null }); },
  /** Move the drawn pointer (and the real mouse) to a locator. @param {import('@playwright/test').Locator} loc */
  async point(loc, ms = 700) {
    const r = await rectOf(loc);
    if (!r) return;
    const to = { x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2 };
    log({ type: 'cursor', from: cursor, to, dur: ms * PACE });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    cursor = to;
    await wait(ms);
  },
  /** Point, pause, click; the edit draws a ripple. @param {import('@playwright/test').Locator} loc */
  async click(loc, pauseMs = 450) {
    await d.point(loc);
    await wait(pauseMs);
    log({ type: 'click', at: cursor });
    await loc.click();
  },
  /** Type like a person. @param {import('@playwright/test').Locator} loc @param {string} text */
  async type(loc, text, delay = 55) {
    await loc.pressSequentially(text, { delay });
  },
  /**
   * Cut dead time: the edit dips to dark, drops what happens between the marks, and fades back in. Use it around
   * page loads and pushes. @param {() => Promise<unknown>} work
   */
  async cut(work) {
    log({ type: 'cut', phase: 'start' });
    await work();
    await page.waitForTimeout(400);
    log({ type: 'cut', phase: 'end' });
  },
};

const scene = (await import(pathToFileURL(resolve(sceneFile)).href)).default;
let failed;
try {
  await page.setContent('<html><body style="margin:0;background:#07101f"></body></html>');
  await scene(d);
  await page.waitForTimeout(500);
} catch (e) {
  failed = e;
  process.stderr.write(`[demo] scene failed: ${e instanceof Error ? e.stack : e}\n`);
} finally {
  await cdp.send('Page.stopScreencast').catch(() => {});
  const t1 = Date.now();
  await context.close();
  if (!live) rmSync(profile, { recursive: true, force: true });
  writeFileSync(join(capDir, 'capture.json'), JSON.stringify({ scene: name, viewport: { width: vw, height: vh }, dpr: DPR, t0, t1, frames, timeline }, null, 1));
  process.stdout.write(`[demo] captured ${frames.length} frames, ${((t1 - t0) / 1000).toFixed(1)} s -> ${capDir}\n`);
}
if (!failed && !args.includes('--no-compose')) {
  const compose = join(dirname(fileURLToPath(import.meta.url)), 'compose.mjs');
  execFileSync(process.execPath, [compose, capDir, '--out', join(outDir, `${name}.mp4`)], { stdio: 'inherit' });
}
process.exit(failed ? 1 : 0);
