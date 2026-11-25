// @ts-check
// S4 (tiger triage-inbox 2026-11-25): Accept creates the issue the owner previewed. When a push revised the card while
// the Accept preview was open, confirming shows what changed and asks again, with the project, issue type and note
// kept; the second confirm creates the issue as shown now.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';

const at = (/** @type {string} */ hash) => `${needEnv('E2E_FIXTURE_URL')}#${hash}`;

// @covers fixture:revised
test('a card revised under the open preview: the change is shown, the inputs kept, the second confirm files it', async ({ page }) => {
  await page.goto(at('inbox&ref=DW-6&revised'));
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  const title = String(await pane.getByRole('heading', { level: 2 }).innerText());
  await page.keyboard.press('a');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Create issue' })).toBeEnabled();
  const project = await dialog.getByLabel('Jira project').inputValue();
  const type = await dialog.getByLabel('Issue type').inputValue();
  await dialog.getByLabel('What made this worth doing? (optional)').fill('Top exit-survey reason');
  await dialog.getByRole('button', { name: 'Create issue' }).click();

  const warn = dialog.getByRole('alert').filter({ hasText: 'This proposal changed while the preview was open' });
  await expect(warn).toContainText(`the title is now "${title} (revised by the latest push)"`);
  await expect(warn).toContainText('Nothing was created in Jira.');
  await expect(dialog.getByRole('region', { name: 'Preview of the Jira issue' })).toContainText(`${title} (revised by the latest push)`);
  await expect(dialog.getByLabel('Jira project')).toHaveValue(project);
  await expect(dialog.getByLabel('Issue type')).toHaveValue(type);
  await expect(dialog.getByLabel('What made this worth doing? (optional)')).toHaveValue('Top exit-survey reason');
  await screen(page, 'accept-revised');

  await dialog.getByRole('button', { name: 'Create issue as shown now' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('group', { name: /^Filter by status/ }).getByRole('button', { name: /^Accepted/ })).toBeVisible();
});
