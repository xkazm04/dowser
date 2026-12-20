// @ts-check
/// <reference lib="dom" />
// Demo recorder: drives a headed Chromium through one scene file and records the page as video (WebM, then MP4
// when ffmpeg is on PATH). Captions and highlights are drawn as overlays in the top page, so they show over a
// Forge iframe too. The live Jira profile is the e2e one (sign in once with `node e2e/live/sign-in.mjs`).
//
//   node tools/demo/record.mjs <scene.mjs> [--profile live|fresh] [--out <dir>] [--size 1920x1080] [--viewport 1440x810]
//
// --viewport smaller than --size scales the page up in the video, so dense UI text stays readable on YouTube.
// DEMO_PACE (default 1) multiplies every wait, to leave room for a voice-over.
//
// A scene module exports `default async function (d)`; `d` is the director below. A scene only reads and clicks;
// it never submits anything a viewer would not expect (an Accept in the demo is a deliberate step of the script).
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const sceneFile = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true);
if (!sceneFile) {
  process.stderr.write('usage: node tools/demo/record.mjs <scene.mjs> [--profile live|fresh] [--out dir] [--size WxH]\n');
  process.exit(2);
}
const [width, height] = opt('size', '1920x1080').split('x').map(Number);
const [vw, vh] = opt('viewport', '1440x810').split('x').map(Number);
const PACE = Number(process.env.DEMO_PACE || 1);
const outDir = resolve(opt('out', join(tmpdir(), 'dowser-demo')));
const rawDir = join(outDir, 'raw');
mkdirSync(rawDir, { recursive: true });
const profile = opt('profile', 'fresh') === 'live'
  ? process.env.E2E_LIVE_PROFILE || join(homedir(), '.temper', 'chrome-profile')
  : join(tmpdir(), `dowser-demo-profile-${Date.now()}`);

const OVERLAY_CSS = `
#dw-demo-cap{position:fixed;left:50%;bottom:44px;transform:translateX(-50%);z-index:2147483647;max-width:72%;
 padding:12px 22px;border-radius:12px;background:rgba(9,30,66,.92);color:#fff;font:600 21px/1.35 system-ui,sans-serif;
 box-shadow:0 8px 32px rgba(0,0,0,.35);transition:opacity .35s;pointer-events:none;text-align:center}
#dw-demo-cap.top{bottom:auto;top:44px}
#dw-demo-title{position:fixed;inset:0;z-index:2147483646;display:flex;flex-direction:column;align-items:center;
 justify-content:center;background:#0b1f3a;color:#fff;font:700 46px/1.2 system-ui,sans-serif;transition:opacity .5s;text-align:center;padding:0 60px}
#dw-demo-title small{display:block;margin-top:18px;font:400 24px/1.4 system-ui,sans-serif;opacity:.85}
.dw-demo-ring{position:fixed;z-index:2147483645;border:4px solid #ffab00;border-radius:10px;pointer-events:none;
 box-shadow:0 0 0 9999px rgba(0,0,0,.28);transition:all .3s}`;

/** Inject the overlay stylesheet once per document. @param {import('@playwright/test').Page} page */
async function ensureOverlay(page) {
  await page.evaluate((css) => {
    if (document.getElementById('dw-demo-style')) return;
    const s = document.createElement('style');
    s.id = 'dw-demo-style';
    s.textContent = css;
    document.head.appendChild(s);
  }, OVERLAY_CSS);
}

const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: { width: vw, height: vh },
  recordVideo: { dir: rawDir, size: { width, height } },
  args: [`--window-size=${vw},${vh + 90}`],
});
const page = context.pages()[0] ?? (await context.newPage());
const wait = (/** @type {number} */ ms) => page.waitForTimeout(ms * PACE);

/** The director a scene receives. */
const d = {
  page,
  context,
  wait,
  /** Full-screen title card. */
  async title(/** @type {string} */ text, /** @type {string} */ sub = '', ms = 3000) {
    await ensureOverlay(page);
    await page.evaluate(([t, s]) => {
      const el = document.createElement('div');
      el.id = 'dw-demo-title';
      el.innerHTML = `<div>${t}</div>${s ? `<small>${s}</small>` : ''}`;
      document.body.appendChild(el);
    }, [text, sub]);
    await wait(ms);
    await page.evaluate(() => document.getElementById('dw-demo-title')?.remove());
  },
  /** Caption at the bottom; stays `ms`, then fades. Pass ms 0 to leave it up until the next caption. */
  async caption(/** @type {string} */ text, ms = 3500, /** @type {'bottom' | 'top'} */ at = 'bottom') {
    await ensureOverlay(page);
    await page.evaluate(([t, where]) => {
      let el = document.getElementById('dw-demo-cap');
      if (!el) { el = document.createElement('div'); el.id = 'dw-demo-cap'; document.body.appendChild(el); }
      el.textContent = t;
      el.className = where === 'top' ? 'top' : '';
      el.style.opacity = '1';
    }, [text, at]);
    if (ms > 0) { await wait(ms); await d.uncaption(); }
  },
  async uncaption() {
    await page.evaluate(() => document.getElementById('dw-demo-cap')?.remove()).catch(() => {});
  },
  /** Ring a locator (in the page or in a frame); the ring is drawn in the top page at the element's box. */
  async highlight(/** @type {import('@playwright/test').Locator} */ loc, ms = 2500) {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const box = await loc.boundingBox();
    if (!box) return;
    await ensureOverlay(page);
    await page.evaluate((b) => {
      const el = document.createElement('div');
      el.className = 'dw-demo-ring';
      Object.assign(el.style, { left: `${b.x - 8}px`, top: `${b.y - 8}px`, width: `${b.width + 16}px`, height: `${b.height + 16}px` });
      document.body.appendChild(el);
    }, box);
    await wait(ms);
    await page.evaluate(() => document.querySelectorAll('.dw-demo-ring').forEach((e) => e.remove()));
  },
  /** Move the visible pointer to a locator, pause, click: a viewer can follow a slow click. */
  async click(/** @type {import('@playwright/test').Locator} */ loc, pauseMs = 600) {
    const box = await loc.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
    await wait(pauseMs);
    await loc.click();
  },
  /** Type like a person. */
  async type(/** @type {import('@playwright/test').Locator} */ loc, /** @type {string} */ text, delay = 55) {
    await loc.pressSequentially(text, { delay });
  },
};

const scene = (await import(pathToFileURL(resolve(sceneFile)).href)).default;
let failed;
try {
  await scene(d);
} catch (e) {
  failed = e;
  process.stderr.write(`[demo] scene failed: ${e instanceof Error ? e.message : e}\n`);
} finally {
  const video = page.video();
  await context.close();
  if (opt('profile', 'fresh') !== 'live') rmSync(profile, { recursive: true, force: true });
  const name = basename(sceneFile).replace(/\.m?js$/, '');
  const webm = join(outDir, `${name}.webm`);
  const src = video ? await video.path() : join(rawDir, readdirSync(rawDir)[0] ?? '');
  renameSync(src, webm);
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', join(outDir, `${name}.mp4`)]);
    process.stdout.write(`${join(outDir, `${name}.mp4`)}\n`);
  } catch {
    process.stdout.write(`${webm}\n`);
  }
}
process.exit(failed ? 1 : 0);
