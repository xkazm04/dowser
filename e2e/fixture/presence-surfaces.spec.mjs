// @ts-check
// Dowser inside an issue and on a dashboard (forge/static/app/src/routes/presence): the issue's right column, the check
// dialog and the gadget, each in the states a person meets. Conditions: src/dev/presence-fixture.js header.
import { readFileSync } from 'node:fs';
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

/** @typedef {import('@playwright/test').Page} Page */

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const verdict = (/** @type {Page} */ page, /** @type {string} */ word) => page.getByRole('heading', { name: word, exact: true });
const refused = (/** @type {Page} */ page, /** @type {string} */ key) => page.getByText(`The ${key} resolver is unavailable (fixture).`).first();
/** Nothing is wider than the frame. @param {Page} page */
const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe('issue column', () => {
  test.use({ viewport: { width: 350, height: 560 } });

  // @covers route:dowser-issue-check resolver:audit.issue
  test('a checked ticket: verdict, quote with its place, and when', async ({ page }) => {
    await page.goto(at('issue-check'));
    await expect(verdict(page, 'Already done')).toBeVisible();
    await expect(page.getByRole('link', { name: 'src/checkout/summary/ShippingLine.tsx, line 18, on GitHub' }))
      .toHaveAttribute('href', /^https:\/\/github\.com\/acme\/shop\/blob\/3f2a1bc[0-9a-f]+\/src\/checkout\/summary\/ShippingLine\.tsx#L18-L20$/);
    await expect(page.getByText('Checked 2 hours ago in acme/shop')).toBeVisible();
    // the number is the measured one (tools/audit-eval/held-out.json)
    const { false_built: f } = JSON.parse(readFileSync(new URL('../../tools/audit-eval/held-out.json', import.meta.url), 'utf8'));
    await expect(page.getByText(`If you agree, close this ticket. If not, leave it open. Dowser can be wrong: in our test it called ${f.k} of ${f.n} unfinished tickets done.`)).toBeVisible();
    await screen(page, 'presence-issue-built');
  });

  for (const [state, word] of [['contradicted', "Doesn't match the code"], ['real', 'Still real'], ['unclear', "Can't tell"]]) {
    test(`the verdict ${state} says it in words`, async ({ page }) => {
      await page.goto(at(`issue-check&check=${state}`));
      await expect(verdict(page, word)).toBeVisible();
      await expect(page.getByText('close this ticket')).toHaveCount(0);
    });
  }

  // @covers route:dowser-issue-check resolver:audit.check resolver:audit.events
  test('one press: live progress, a struck quote, then the verdict', async ({ page }) => {
    await page.goto(at('issue-check&check=none&fast'));
    await page.getByRole('button', { name: 'Check this ticket' }).click();
    await expect(page.getByRole('region', { name: 'Check in progress' })).toBeVisible();
    await expect(page.getByText('Struck: not found in src/checkout/steps.ts')).toBeVisible();
    await expect(verdict(page, 'Already done')).toBeVisible({ timeout: 15_000 });
    await screen(page, 'presence-issue-live-done');
  });

  test('no repository known: it says so and takes a URL', async ({ page }) => {
    await page.goto(at('issue-check&check=norepo&fast'));
    await page.getByRole('textbox', { name: 'Public GitHub repository' }).fill('https://github.com/acme/shop');
    await page.getByRole('button', { name: 'Check this ticket' }).click();
    await expect(verdict(page, 'Already done')).toBeVisible({ timeout: 15_000 });
  });

  test('a check that fails keeps the verdict held before it', async ({ page }) => {
    await page.goto(at('issue-check&ends=failed&fast'));
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText('GitHub stopped answering while the code was read.')).toBeVisible({ timeout: 15_000 });
    await expect(verdict(page, 'Already done')).toBeVisible();
  });

  // @covers fail:audit.issue
  test('audit.issue fails: one error with a retry', async ({ page }) => {
    await page.goto(at('issue-check&fail=audit.issue'));
    await expect(refused(page, 'audit.issue')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(1);
  });

  // @covers fail:audit.check
  test('audit.check refuses: the reason stands beside the verdict', async ({ page }) => {
    await page.goto(at('issue-check&fail=audit.check'));
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(refused(page, 'audit.check')).toBeVisible();
    await expect(verdict(page, 'Already done')).toBeVisible();
  });

  // @covers fixture:rovo fixture:issue
  test('Ask Dowser shows only where Rovo is on, and asks about this ticket', async ({ page }) => {
    await page.goto(at('issue-check&issue=SHOP-102'));
    await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ask Dowser' })).toHaveCount(0);
    await page.goto('about:blank');
    await page.goto(at('issue-check&issue=SHOP-102&rovo'));
    await expect(page.getByRole('button', { name: 'Ask Dowser' })).toHaveAttribute('title', 'Opens Rovo Chat: Is SHOP-102 already done?');
  });

  // @covers fail:audit.events
  test('audit.events fails: the page says it lost the check', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(at('issue-check&check=none&fail=audit.events'));
    await page.getByRole('button', { name: 'Check this ticket' }).click();
    await expect(page.getByText('Dowser cannot reach the check right now. It may still be running.')).toBeVisible({ timeout: 40_000 });
  });
});

test.describe('320 px wide', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  for (const hash of ['issue-check', 'issue-check&check=norepo', 'issue-check&check=running', 'check-action&check=built', 'gadget', 'gadget&check=none']) {
    test(`#${hash} does not overflow`, async ({ page }) => {
      await page.goto(at(hash));
      await expect(page.locator('main.pz')).toBeVisible();
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await fits(page);
    });
  }
});

test.describe('check dialog', () => {
  test.use({ viewport: { width: 800, height: 640 } });

  // @covers route:dowser-check-action resolver:audit.issue resolver:audit.check resolver:audit.events
  test('it starts by itself and puts the ticket beside the code', async ({ page }) => {
    await page.goto(at('check-action&fast'));
    await expect(page.getByRole('heading', { name: 'What the check has done' })).toBeVisible();
    await expect(verdict(page, 'Already done')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'What the ticket asks' }).getByText('Show the shipping cost in the order summary, before payment.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'What the code says' }).getByRole('figure')).toHaveCount(2);
    await screen(page, 'presence-action-done');
  });

  test('a verdict from today is shown, not checked again', async ({ page }) => {
    await page.goto(at('check-action&check=real'));
    await expect(verdict(page, 'Still real')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  });
});

test.describe('gadget', () => {
  test.use({ viewport: { width: 700, height: 280 } });

  // @covers route:dowser-gadget resolver:audit.latest
  test('the number, the four words, and the way to the full check', async ({ page }) => {
    await page.goto(at('gadget'));
    await expect(page.getByRole('heading', { name: '9 of 23 tickets are already done' })).toBeVisible();
    await expect(page.getByText('23 of 340 open tickets checked so far.')).toBeVisible();
    await expect(page.getByRole('img', { name: "9 already done, 3 don't match the code, 8 still real, 3 can't tell" })).toBeVisible();
    await screen(page, 'presence-gadget-done');
    await page.getByRole('button', { name: 'Open the full check' }).click();
    await expect(page).toHaveURL(/#check/);
  });

  test('no check yet: an invitation', async ({ page }) => {
    await page.goto(at('gadget&check=none'));
    await expect(page.getByRole('button', { name: 'Check the backlog' })).toBeVisible();
  });

  // @covers fail:audit.latest
  test('audit.latest fails: one error with a retry', async ({ page }) => {
    await page.goto(at('gadget&fail=audit.latest'));
    await expect(refused(page, 'audit.latest')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(1);
  });
});
