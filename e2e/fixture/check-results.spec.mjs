// @ts-check
// The backlog check's result: the number, the proof of one ticket, the confirmed step into Jira, and what was missing.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

/** @typedef {import('@playwright/test').Page} Page */
const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;
const h1 = (/** @type {Page} */ page) => page.getByRole('heading', { level: 1 });

// @covers resolver:audit.get
test('the number leads, and the first done ticket shows its proof', async ({ page }) => {
  await page.goto(at('check&run=done&canclose'));
  await expect(h1(page)).toHaveText(/23 tickets\. 9 are already done\./);
  await expect(page.getByRole('button', { name: "3 Doesn't match the code, go to the list" })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open SHOP-24' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'services/orders/src/invoice.ts, line 24, on GitHub' })).toHaveAttribute('href', /github\.com\/acme\/shop\/blob\/[0-9a-f]{40}\/services\/orders\/src\/invoice\.ts#L24$/);
  await screen(page, 'check-after');
});

test('a struck quote is shown struck, with the reason', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await page.getByRole('button', { name: /SHOP-29/ }).click();
  const row = page.locator('#dck-t-SHOP-29');
  await expect(row.locator('s')).toHaveText('sessionTimeoutMinutes: 15,');
  await expect(row.getByText('Struck: not found in the file')).toBeVisible();
});

// @covers resolver:audit.apply
test('close with proof: preselected, confirmed, and reported per ticket', async ({ page }) => {
  await page.goto(at('check&run=done&canclose'));
  await page.getByRole('button', { name: 'Close 9 with proof' }).click();
  const dialog = page.getByRole('dialog', { name: 'Close 9 tickets with proof?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog.getByText(/links to the code, then moves each ticket to done, as you\.$/)).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Tickets' }).getByRole('listitem')).toHaveCount(9);
  await dialog.getByRole('button', { name: 'Close 9 with proof' }).click();
  const after = page.getByRole('dialog', { name: '8 of 9 closed' });
  await expect(after.getByText('Jira did not let you move SHOP-46')).toBeVisible();
  await expect(after.getByRole('button', { name: 'Try it again' })).toBeVisible();
  await after.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#dck-t-SHOP-12').getByText('Closed with proof')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close 1 with proof' })).toBeVisible();
});

test('closing off: nothing is preselected, one line says why, and the proof can be commented', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await expect(page.getByText('Dowser comments, you close.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Select SHOP-12/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Comment the proof on all 9' })).toBeVisible();
  await page.getByRole('checkbox', { name: /^Select SHOP-12/ }).check();
  await page.getByRole('button', { name: 'Comment the proof on 1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Comment the proof on 1 ticket?' });
  await expect(dialog.getByText('to done')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Comment on 1' }).click();
  await expect(page.getByRole('dialog', { name: 'Proof added to 1 ticket' })).toBeVisible();
});

// @covers fail:audit.apply
test('apply fails: the dialog stays and says so', async ({ page }) => {
  await page.goto(at('check&run=done&canclose&fail=audit.apply'));
  await page.getByRole('button', { name: 'Close 9 with proof' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close 9 with proof' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('It stopped: The audit.apply resolver is unavailable (fixture).');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Try the 9 again' })).toBeVisible();
});

// @covers fail:audit.get
test('the stored result cannot load: the page shows what the events told, and offers a retry', async ({ page }) => {
  await page.goto(at('check&run=done&fail=audit.get'));
  await expect(page.getByRole('alert')).toContainText('The saved result could not load: The audit.get resolver is unavailable (fixture).');
  await expect(h1(page)).toHaveText(/9 are already done/);
  await expect(page.getByRole('button', { name: /Comment the proof on/ })).toHaveCount(0);
});

test('partly checked: the headline and the note are honest about it', async ({ page }) => {
  await page.goto(at('check&run=partial'));
  await expect(h1(page)).toHaveText(/15 of 23 tickets checked\./);
  await expect(page.getByRole('heading', { name: 'Not checked 8' })).toBeVisible();
});

test('a check that stalled is linked from the start, and keeps what it found', async ({ page }) => {
  await page.goto(at('check&run=stalled'));
  await expect(page.getByText(/The last check, .* stopped early\./)).toBeVisible();
  await page.getByRole('button', { name: 'See what it found' }).click();
  await expect(h1(page)).toHaveText(/12 of 23 tickets checked\. 5 are already done\./);
});

test('all real is good news; no ticket is a plain answer', async ({ page }) => {
  await page.goto(at('check&run=allreal'));
  await expect(h1(page)).toHaveText(/9 tickets\. All still real\./);
  await expect(page.getByText('Good news: this backlog is honest.')).toBeVisible();
  await page.goto(at('check&run=zero'));
  await expect(h1(page)).toHaveText('SHOP has no open tickets.');
});

test('what the backlog was missing: an inbox link, or an issue made here', async ({ page }) => {
  await page.goto(at('check&run=done'));
  const gaps = page.getByRole('region', { name: 'What the backlog may be missing' });
  await expect(gaps.getByRole('link', { name: 'Open DW-14 in the inbox' })).toBeVisible();
  await gaps.getByRole('button', { name: 'Create the issue in SHOP' }).click();
  await expect(gaps.getByRole('link', { name: /^SHOP-\d+$/ })).toBeVisible();
});

test('the list works from the keyboard', async ({ page }) => {
  await page.goto(at('check&run=done'));
  const row = page.getByRole('button', { name: /SHOP-21/ });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#dck-t-SHOP-21').getByText('const DELAYS_MS')).toBeVisible();
});

for (const width of [1440, 1024, 720]) {
  test(`nothing overflows at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const hash of ['check', 'check&run=running', 'check&run=done']) {
      await page.goto(at(hash));
      await expect(h1(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), hash).toBeLessThanOrEqual(0);
    }
  });
}

// @covers resolver:audit.preview
test('the confirm shows the very comment, and says who may hear of it', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await page.getByRole('checkbox', { name: /^Select SHOP-12/ }).check();
  await page.getByRole('button', { name: 'Comment the proof on 1' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'This is what Dowser will post' })).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'The comment' })).toContainText('services/cart/src/merge.ts:41');
  await expect(dialog.getByText('Dowser adds one comment to the ticket, with the quoted lines and links to the code. The ticket stays open.')).toBeVisible();
  await expect(dialog.getByText('People watching these tickets may be notified.')).toBeVisible();
});

// @covers fail:audit.preview
test('no preview, no posting: the reason, a retry, and the confirm stays off', async ({ page }) => {
  await page.goto(at('check&run=done&fail=audit.preview'));
  await page.getByRole('button', { name: 'Comment the proof on all 9' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('The audit.preview resolver is unavailable (fixture).');
  await expect(dialog.getByRole('button', { name: 'Comment on 9' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('a comment that Jira refuses says it is the comment', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await page.getByRole('button', { name: 'Comment the proof on all 9' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Comment on 9' }).click();
  await expect(page.getByRole('dialog').getByText('You do not have permission to comment on SHOP-46.')).toBeVisible();
});

test('a large backlog: how far it is, and the next check in one press', async ({ page }) => {
  await page.goto(at('check&run=done'));
  await expect(page.getByText('23 of 340 open tickets checked so far')).toBeVisible();
  await page.getByRole('button', { name: 'Check the next 12' }).click();
  await expect(h1(page)).toHaveText(/tickets checked|^Reading/);
});

test('nothing left to check offers no next check; no count says nothing', async ({ page }) => {
  await page.goto(at('check&run=done&backlog=all'));
  await expect(page.getByText('23 of 23 open tickets checked so far')).toBeVisible();
  await expect(page.getByRole('button', { name: /Check the next/ })).toHaveCount(0);
  await page.goto(at('check&run=done&backlog=none'));
  await expect(page.getByText('Another 9 are still real.')).toBeVisible();
  await expect(page.getByText('checked so far')).toHaveCount(0);
});

test('the next check cannot start: the reason stands beside the button', async ({ page }) => {
  await page.goto(at('check&run=done&fail=audit.start'));
  await page.getByRole('button', { name: 'Check the next 12' }).click();
  await expect(page.getByRole('alert')).toHaveText('The audit.start resolver is unavailable (fixture).');
});

test('what may be missing: one card, two cards, or no section', async ({ page }) => {
  for (const n of [2, 1]) {
    await page.goto(at(`check&run=done&gaps=${n}`));
    await expect(page.locator('.dck-gap')).toHaveCount(n);
    await screen(page, `check-gaps-${n}`);
  }
  await page.goto(at('check&run=done&gaps=0'));
  await expect(page.getByText('Another 9 are still real.')).toBeVisible();
  await expect(page.getByText('What the backlog may be missing')).toHaveCount(0);
});
