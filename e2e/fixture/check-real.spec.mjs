// @ts-check
// The page with the real recording (audit-fixture.js `&recording=real`, `&run=real`): what a scripted run never has. Two
// empty answers, no struck quote, long tickets in Markdown, and the waits of a real model.
import { readFileSync } from 'node:fs';
import { expect, needEnv, test } from '../lib/guard.mjs';
import { timeline } from '../../forge/static/app/src/replay/timeline.js';

/** @typedef {import('@playwright/test').Page} Page */
const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const h1 = (/** @type {Page} */ page) => page.getByRole('heading', { level: 1 });
const json = (/** @type {string} */ path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const rec = json('forge/static/app/src/replay/recorded-run.json');
const minutes = (/** @type {number} */ ms) => `${Math.floor(Math.round(ms / 1000) / 60)} min ${Math.round(ms / 1000) % 60} s`;
const quotes = rec.events.filter((/** @type {any} */ e) => e.type === 'quote.checked' && e.data.held !== false).length;

test('the player cuts waits and nothing else', () => {
  const t = timeline([0, 1000, 4000, 80_000, 80_500].map((at_ms) => ({ at_ms })));
  expect([t.length, t.waits]).toEqual([1000 + 3000 + 1500 + 500, 1]);
  expect([t.played(1000), t.played(4000), t.played(80_000), t.played(80_500)]).toEqual([1000, 4000, 5500, 6000]);
  expect([t.run(500), t.run(4750), t.run(5500), t.run(6000)]).toEqual([500, 42_000, 80_000, 80_500]);
  expect([t.wait(3999), t.wait(4001), t.wait(5500)]).toEqual([0, 76_000, 0]);
  const real = timeline(rec.events);
  const last = rec.events.at(-1).at_ms;
  expect(real.run(real.length)).toBe(last);
  for (const e of rec.events) expect(real.run(real.played(e.at_ms))).toBeCloseTo(e.at_ms, 3);
});

test('the recording says that waits are skipped, and keeps the true duration', async ({ page }) => {
  await page.goto(at('check&recording=real'));
  await page.getByRole('button', { name: 'Watch a recorded check' }).click();
  const label = page.getByText(/^Recorded run, 2[12] December 2026\. Waits skipped\.$/);
  await expect(label).toBeVisible();
  await page.getByRole('button', { name: 'Skip to the end' }).click();
  await expect(h1(page)).toHaveText(new RegExp(`${rec.run.tickets} tickets\\. ${rec.run.counts.built} are already done\\.`), { timeout: 10_000 });
  await expect(label).toBeVisible();
  await expect(page.getByText(`Another ${rec.run.counts.real} are still real. A program found all ${quotes} quotes in the files.`)).toBeVisible();
  await expect(page.getByText(`The check took ${minutes(rec.run.ms)} and cost $${rec.run.usage.cost_usd.toFixed(2)}.`)).toBeVisible();
  await expect(page.getByRole('link', { name: /DWB-/ })).toHaveCount(0);
});

test('a skipped wait is named with its true length, and the clock of the run catches up', async ({ page }) => {
  const t = timeline(rec.events);
  const i = rec.events.findIndex((/** @type {any} */ e, /** @type {number} */ n) => n > 0 && e.at_ms - rec.events[n - 1].at_ms > 60_000);
  await page.clock.install();
  await page.goto(at('check&recording=real'));
  await page.getByRole('button', { name: 'Watch a recorded check' }).click();
  await page.clock.fastForward(t.played(rec.events[i - 1].at_ms) - 300); // a jump: 55 s of drawn frames take too long
  await page.clock.runFor(1000);
  await expect(page.locator('.dck-line')).toHaveText(`Skipping a wait of ${minutes(rec.events[i].at_ms - rec.events[i - 1].at_ms)} for the model.`);
  await page.clock.runFor(2000);
  await expect(page.locator('.dck-line')).not.toContainText('Skipping');
  await expect(page.locator('.dck-time')).toHaveText(/^2:3\d$/);
});

test('the scripted recording has no wait, so it claims none', async ({ page }) => {
  await page.goto(at('check'));
  await page.getByRole('button', { name: 'Watch a recorded check' }).click();
  await expect(page.getByText('Recorded run, 21 December 2026', { exact: true })).toBeVisible();
});

test('who closes is said with the measured number and its source', async ({ page }) => {
  const { false_built: f, bar_met } = json('tools/audit-eval/held-out.json');
  expect(bar_met).toBe(false);
  await page.goto(at('check&run=real'));
  await expect(page.getByText(`In our test it called ${f.k} of ${f.n} unfinished tickets done, so the last word is yours.`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'See the test' })).toHaveAttribute('href', /\/tools\/audit-eval\/README\.md$/);
});

test('a long ticket opens short, unfolds, and shows its code as code', async ({ page }) => {
  await page.goto(at('check&run=real'));
  const head = page.getByRole('button', { name: /DWB-1 / });
  if (await head.getAttribute('aria-expanded') !== 'true') await head.click(); // the page opens the easiest ticket by itself
  const row = page.locator('#dck-t-DWB-1');
  await expect(row.getByText('Load Settings in parts')).toBeVisible();
  await expect(row.getByText('Done means:')).toHaveCount(0);
  await row.getByRole('button', { name: 'Show more of the ticket' }).click();
  await expect(row.getByText('Done means:')).toBeVisible();
  await expect(row.locator('.dck-prose code').first()).toHaveText('forge/static/app/src/routes/inbox/dialogs.jsx:42');
  await row.getByRole('button', { name: 'Show less' }).click();
  await expect(row.getByText('Done means:')).toHaveCount(0);
});

test('a ticket that is still real can be acted on: one comment, or the whole list', async ({ page }) => {
  await page.goto(at('check&run=real'));
  await expect(page.getByRole('button', { name: 'Copy as a list' })).toBeVisible();
  await page.getByRole('button', { name: /DWB-2 / }).click();
  await page.locator('#dck-t-DWB-2').getByRole('button', { name: 'Comment what is missing' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Comment on 1' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#dck-t-DWB-2').getByText('Proof added')).toBeVisible();
});

test('a run that found nothing the backlog misses has no section about it', async ({ page }) => {
  expect(rec.gaps).toEqual([]);
  await page.goto(at('check&run=real'));
  await expect(h1(page)).toBeVisible();
  await expect(page.locator('.dck-gap')).toHaveCount(0);
  await expect(page.getByText('What the backlog may be missing')).toHaveCount(0);
});

for (const width of [1440, 1024, 720]) {
  test(`nothing of the real data overflows at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const hash of ['check&recording=real', 'check&run=real']) {
      await page.goto(at(hash));
      await expect(h1(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), hash).toBeLessThanOrEqual(0);
    }
  });
}

test('a finished ticket says only what its quotes prove: the recording\'s false "no test" sentence is nowhere on the page', async ({ page }) => {
  await page.goto(at('check&run=real'));
  await expect(page.getByText('The spaced-key bypass is fixed').first()).toBeVisible();
  await expect(page.getByText(/No regression test/)).toHaveCount(0);
});
