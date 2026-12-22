// @ts-check
// The backlog check before a run: one question, two inputs, one button, and no dead end. An empty Jira still has the
// repository's own GitHub issues and the recorded check (audit-fixture.js `&noprojects`, `&live=`, `&github=`).
import { readFileSync } from 'node:fs';
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

/** @typedef {import('@playwright/test').Page} Page */
const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const go = (/** @type {Page} */ page) => page.getByRole('button', { name: 'Check the backlog' });
const watch = (/** @type {Page} */ page) => page.getByRole('button', { name: 'Watch a recorded check' });

const json = (/** @type {string} */ path) => JSON.parse(readFileSync(new URL(`../../forge/static/app/src/replay/${path}`, import.meta.url), 'utf8'));
// the fixture answers the example with the recording's verdicts
const exampleKeys = json('example-backlog.json').tickets.map((/** @type {any} */ t) => t.key);
const exampleDone = json('recorded-run.json').items.filter((/** @type {any} */ i) => i.verdict === 'built' && exampleKeys.includes(i.key)).length;
const EXAMPLE_RESULT = new RegExp(`${exampleKeys.length} tickets\\. ${exampleDone} are already done\\.`);

// @covers route:check resolver:audit.options
test('the page asks one question and offers one check', async ({ page }) => {
  await page.goto(at('check'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('jira:SHOP');
  await expect(page.getByRole('heading', { level: 1, name: 'How much of your backlog is still true?' })).toBeVisible();
  await expect(page.getByLabel('Backlog', { exact: true })).toHaveValue('jira:SHOP');
  await expect(page.getByLabel('Public repository')).toHaveValue('https://github.com/acme/shop');
  await expect(go(page)).toBeEnabled();
  await expect(watch(page)).toBeVisible();
  await expect(page.getByText('Checks up to 12 open tickets, the longest untouched first. The next check takes the next ones.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Already done' })).toBeVisible();
  await screen(page, 'check-before');
});

test('a first check starts on the example, also on a site with projects: it needs one click', async ({ page }) => {
  await page.goto(at('check'));
  await expect(page.getByLabel('Backlog', { exact: true })).toHaveValue('example');
});

test('an empty site starts on Dowser\'s own backlog, live, and promises nothing it cannot do', async ({ page }) => {
  /** @type {string[]} */
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('api.github.com')) asked.push(r.url()); });
  await page.goto(at('check&noprojects&speed=60'));
  await expect(page.getByLabel('Backlog', { exact: true })).toHaveValue('example');
  await expect(page.getByLabel('Public repository')).toHaveValue('https://github.com/xkazm04/dowser');
  await expect(page.getByLabel('Public repository')).not.toBeEditable();
  await expect(page.getByText("Try it on Dowser's own backlog: 12 real tickets, some already finished, against its code of 21 December 2026.")).toBeVisible();
  await go(page).click();
  await expect(page.getByRole('heading', { level: 1, name: EXAMPLE_RESULT })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("These are Dowser's own tickets, so there is nothing to change in your Jira.")).toBeVisible();
  await expect(page.getByRole('button', { name: /Comment|Close \d|Create the issue|Copy the proof/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /DWB-/ })).toHaveCount(0);
  expect(asked).toEqual([]);
  await page.getByRole('button', { name: 'See the comment Dowser would post' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('group', { name: 'The comment' })).toContainText('Each quoted line was found in the file.');
  await expect(dialog.getByRole('button')).toHaveText(['Close']);
  await screen(page, 'check-example-comment');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Check your own backlog' }).click();
  await expect(go(page)).toBeVisible();
});

test('the example is copied from the recording unchanged, and does not say what is finished', () => {
  const json = (/** @type {string} */ name) => JSON.parse(readFileSync(new URL(`../../forge/static/app/src/replay/${name}`, import.meta.url), 'utf8'));
  const { tickets } = json('example-backlog.json');
  const from = new Map(json('recorded-run.json').items.map((/** @type {any} */ i) => [i.key, i]));
  expect(tickets).toHaveLength(12);
  for (const t of tickets) {
    const { key, title, body } = /** @type {any} */ (from.get(t.key));
    expect(t).toEqual({ key, title, body });
  }
});

test('a repository\'s own GitHub issues are a backlog too', async ({ page }) => {
  await page.goto(at('check&noprojects&speed=40'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('github');
  await expect(page.getByText('Checks up to 12 open issues, the most recently active first.')).toBeVisible();
  await go(page).click();
  await expect(page.getByRole('heading', { level: 1, name: /12 tickets\. 5 are already done\./ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Dowser does not write to GitHub')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy the proof' })).toBeVisible();
});

/** @type {[string, RegExp][]} */
const REFUSALS = [
  ['missing', /There is no public repository at github\.com\/acme\/shop/],
  ['limit', /60 requests an hour from one address, and they are used up until \d\d:\d\d/],
  ['empty', /has no open issues to check/],
  ['offline', /GitHub could not be reached/],
];
for (const [how, says] of REFUSALS) {
  test(`GitHub answers "${how}": plain words, and the form stays`, async ({ page }) => {
    // Chromium logs nothing here: the fixture answers api.github.com itself
    await page.goto(at(`check&noprojects&github=${how}`));
    await page.getByLabel('Backlog', { exact: true }).selectOption('github');
    await go(page).click();
    await expect(page.getByRole('alert')).toHaveText(says);
    await expect(go(page)).toBeEnabled();
  });
}

test('a repository that is not one is refused beside its field, and the field takes the focus', async ({ page }) => {
  await page.goto(at('check'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('jira:SHOP');
  await page.getByLabel('Public repository').fill('https://example.com/a/b');
  await go(page).click();
  await expect(page.getByRole('alert')).toContainText('Give a public GitHub repository');
  await expect(page.getByLabel('Public repository')).toBeFocused();
  await expect(page.getByLabel('Public repository')).toHaveAttribute('aria-invalid', 'true');
});

test('a project with no open ticket says so', async ({ page }) => {
  await page.goto(at('check'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('jira:OPS');
  await go(page).click();
  await expect(page.getByRole('alert')).toHaveText("OPS has no open tickets to check. Try Dowser's own backlog");
  await page.getByRole('button', { name: "Try Dowser's own backlog" }).click();
  await expect(page.getByLabel('Backlog', { exact: true })).toHaveValue('example');
});

/** @type {[string, RegExp][]} */
const CLOSED = [
  ['quota', /used this hour's budget; it is back at \d\d:00\. Here is a recorded one\./],
  ['site-limit', /run its checks for this hour; it is back at \d\d:00/],
  ['unavailable', /not available right now/],
];
for (const [why, says] of CLOSED) {
  test(`live check closed (${why}): the reason, and the recorded one instead`, async ({ page }) => {
    await page.goto(at(`check&live=${why}`));
    await expect(page.getByText(says)).toBeVisible();
    await expect(go(page)).toBeDisabled();
    await watch(page).click();
    await expect(page.getByText('Recorded run, 21 December 2026')).toBeVisible();
  });
}

test('someone else\'s check is running: watch it', async ({ page }) => {
  await page.goto(at('check&live=busy'));
  await page.getByRole('button', { name: 'Watch it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /of 23 tickets checked/ })).toBeVisible();
});

test('a build without a recording offers none', async ({ page }) => {
  await page.goto(at('check&norecording'));
  await expect(go(page)).toBeEnabled();
  await expect(watch(page)).toHaveCount(0);
});

// @covers fail:audit.options
test('options fail: the message, a retry, and the recording still plays', async ({ page }) => {
  await page.goto(at('check&fail=audit.options'));
  await expect(page.getByText('The audit.options resolver is unavailable (fixture).')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await watch(page).click();
  await expect(page.getByText('Recorded run, 21 December 2026')).toBeVisible();
});

// @covers fail:audit.start
test('start fails: the message, and the form stays', async ({ page }) => {
  await page.goto(at('check&fail=audit.start'));
  await go(page).click();
  await expect(page.getByRole('alert')).toHaveText('The audit.start resolver is unavailable (fixture).');
  await expect(go(page)).toBeEnabled();
});

// @covers resolver:audit.latest
test('the last check of the picked project is one press away', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await page.getByRole('button', { name: 'New check' }).click();
  await expect(page.getByText(/Last checked today at \d\d:\d\d\.|Last checked \d+ \w+ \d{4}/)).toBeVisible();
  await page.getByRole('button', { name: 'Open that result' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /9 are already done/ })).toBeVisible();
});

// @covers fail:audit.latest
test('the last check cannot load: said quietly, the check still starts', async ({ page }) => {
  await page.goto(at('check&fail=audit.latest'));
  await page.getByLabel('Backlog', { exact: true }).selectOption('jira:SHOP');
  await expect(page.getByText(/The last check of this project could not load: The audit\.latest resolver is unavailable/)).toBeVisible();
  await expect(go(page)).toBeEnabled();
});
