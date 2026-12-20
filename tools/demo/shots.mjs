// @ts-check
// Screenshots of every Custom UI surface in the fixture bridge (vite --mode fixture), for a design review: before
// and after a styling pass, at the demo's viewport.
//
//   node tools/demo/shots.mjs [--out <dir>] [--viewport 1440x810] [--full]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startVite } from '../../e2e/lib/servers.mjs';

const args = process.argv.slice(2);
const opt = (/** @type {string} */ n, /** @type {string} */ dflt) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };
const out = resolve(opt('out', join(tmpdir(), 'dowser-shots')));
const [width, height] = opt('viewport', '1440x810').split('x').map(Number);
mkdirSync(out, { recursive: true });

/** hash -> what to wait for (a CSS or role-free text selector) and an optional action before the shot. */
/** @type {{hash: string, name: string, ready: string, act?: (p: import('@playwright/test').Page) => Promise<void>}[]} */
const SURFACES = [
  { hash: 'inbox', name: 'inbox', ready: '[aria-label="Selected proposal"] h2' },
  { hash: 'inbox', name: 'inbox-accept', ready: '[aria-label="Selected proposal"] h2', act: async (p) => { await p.locator('button[aria-keyshortcuts="a"]').click(); await p.getByRole('dialog').waitFor(); } },
  { hash: 'inbox', name: 'inbox-reject', ready: '[aria-label="Selected proposal"] h2', act: async (p) => { await p.locator('button[aria-keyshortcuts="r"]').click(); await p.getByRole('dialog').waitFor(); } },
  { hash: 'map', name: 'map', ready: 'h1' },
  { hash: 'reflect', name: 'reflect', ready: 'h1' },
  { hash: 'reflect', name: 'portfolio', ready: 'h1', act: async (p) => { await p.locator('.dwr-page__bar select').selectOption('*'); await p.locator('.dwr-port__table').waitFor(); } },
  { hash: 'inbox', name: 'inbox-evidence', ready: '[aria-label="Selected proposal"] h2', act: async (p) => { await p.locator('[aria-label="Selected proposal"] section[aria-label="Evidence"]').scrollIntoViewIfNeeded(); } },
  { hash: 'settings', name: 'settings', ready: 'h1' },
  { hash: 'panel', name: 'panel', ready: 'h2' },
  { hash: 'byline', name: 'byline', ready: 'h2' },
  { hash: 'banner', name: 'banner', ready: '[aria-label="Dowser doc drift"]' },
  { hash: 'inbox&empty', name: 'first-run', ready: 'h1, h2' },
];

const vite = await startVite({ mode: 'fixture' });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width, height } });
  for (const s of SURFACES) {
    await page.goto('about:blank');
    await page.goto(`${vite.url}#${s.hash}`);
    await page.locator(s.ready).first().waitFor({ timeout: 15000 }).catch(() => {});
    if (s.act) await s.act(page).catch((e) => process.stderr.write(`${s.name}: ${e.message}\n`));
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, `${s.name}.png`), fullPage: args.includes('--full') });
  }
} finally {
  await browser.close();
  vite.stop();
}
process.stdout.write(`${out}\n`);
