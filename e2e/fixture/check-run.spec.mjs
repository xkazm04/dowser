// @ts-check
// The backlog check while it runs, live and recorded: progress, a reload, silence, a stop, and a poll that fails.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

/** @typedef {import('@playwright/test').Page} Page */
const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const h1 = (/** @type {Page} */ page) => page.getByRole('heading', { level: 1 });

// @covers resolver:audit.start resolver:audit.events
test('a check starts, survives a reload and ends on the number', async ({ page }) => {
  await page.goto(at('check&speed=5'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('jira:SHOP');
  await page.getByRole('button', { name: 'Check the backlog' }).click();
  await expect(h1(page)).toHaveText(/\d+ of 23 tickets checked/);
  await expect(h1(page)).toBeFocused();
  await page.reload();
  await expect(h1(page)).toHaveText(/\d+ of 23 tickets checked/);
  await expect(page.getByRole('list', { name: 'Tickets', exact: true }).getByRole('listitem')).toHaveCount(23);
  await expect(h1(page)).toHaveText(/23 tickets\. 9 are already done\./, { timeout: 20_000 });
});

test('a running check is picked up when the page opens', async ({ page }) => {
  await page.goto(at('check&run=running'));
  await expect(h1(page)).toHaveText(/of 23 tickets checked/);
  await expect(page.getByText('You can leave this page.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New check' })).toHaveCount(0);
  await screen(page, 'check-during');
});

test('silence is said, with what happens next', async ({ page }) => {
  await page.goto(at('check&run=quiet'));
  await expect(page.locator('.dck-line')).toHaveText("Waiting for the model. A pause like this is usually Atlassian's per-minute limit, and the check goes on by itself.");
});

// @covers fail:audit.events
test('a poll that fails backs off, says so, and offers to try now', async ({ page }) => {
  await page.goto(at('check&run=running&fail=audit.events'));
  await expect(page.getByText(/cannot reach the check right now: The audit\.events resolver is unavailable \(fixture\)\. The check itself goes on\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try now' })).toBeVisible();
});

test('a poll that recovers goes on by itself', async ({ page }) => {
  await page.goto(at('check&run=running&failonce=audit.events'));
  await expect(h1(page)).toHaveText(/of 23 tickets checked/, { timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Try now' })).toHaveCount(0);
});

/** @type {[string, string, string][]} */
const ENDS = [
  ['toolarge', 'This repository is too large to check.', 'larger than 60 MB'],
  ['missing', 'The repository was not found.', 'no public repository at github.com/acme/shop'],
  ['failed', 'The check stopped before it found anything.', 'GitHub stopped answering'],
];
for (const [next, title, text] of ENDS) {
  test(`a check that ends "${next}" says why and offers the ways on`, async ({ page }) => {
    await page.goto(at(`check&next=${next}`));
    await page.getByLabel('Backlog', { exact: true }).selectOption('jira:SHOP');
    await page.getByRole('button', { name: 'Check the backlog' }).click();
    await expect(h1(page)).toHaveText(title, { timeout: 10_000 });
    await expect(page.getByRole('alert')).toContainText(text);
    await page.getByRole('button', { name: 'Start another check' }).click();
    await expect(page.getByRole('button', { name: 'Check the backlog' })).toBeVisible();
  });
}

test('the recording is labelled, plays at 4x, skips to the end, and changes nothing', async ({ page }) => {
  await page.goto(at('check&canclose'));
  await page.getByRole('button', { name: 'Watch a recorded check' }).click();
  const tape = page.getByRole('group', { name: 'Recorded run' });
  await tape.getByRole('button', { name: '4x' }).click();
  await expect(tape.getByRole('button', { name: '4x' })).toHaveAttribute('aria-pressed', 'true');
  await expect(h1(page)).toHaveText(/[1-9]\d* of 23 tickets checked/, { timeout: 10_000 });
  await tape.getByRole('button', { name: 'Pause' }).click();
  await expect(tape.getByRole('button', { name: 'Play' })).toBeVisible();
  await tape.getByRole('button', { name: 'Skip to the end' }).click();
  await expect(h1(page)).toHaveText(/23 tickets\. 9 are already done\./, { timeout: 10_000 });
  await expect(page.getByText('Recorded run, 21 December 2026')).toBeVisible();
  await expect(page.getByText('This is a recording, so nothing here changes Jira.')).toBeVisible();
  // the recorded tickets are on another site, so only the code links out
  await expect(page.getByRole('heading', { name: 'The ticket asks' })).toBeVisible();
  await expect(page.getByRole('link', { name: /SHOP-/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'services/orders/src/invoice.ts, line 24, on GitHub' })).toBeVisible();
  await expect(page.getByRole('button', { name: /with proof|Comment the proof|Create the issue/ })).toHaveCount(0);
});
