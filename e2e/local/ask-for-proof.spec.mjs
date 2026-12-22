// @ts-check
// L1 (tiger triage-inbox 2026-11-25), "Ask for proof", the whole loop on the REAL core: a person asks in the inbox (HTTP,
// the Custom UI), a scripted coding agent finds the ask over stdio MCP (dowser_work_list queue questions), reads it and
// answers blocked (dowser_work_report); the card is back in the inbox with the answer, as the agent's word.
import { expect, needEnv, screen, test } from '../lib/guard.mjs';
import { withMcp } from '../lib/mcp.mjs';
import { pushInbox } from './seed.mjs';

test('local core: ask in the inbox, answer over MCP, the card reopens with the answer', async ({ page }) => {
  test.setTimeout(60_000);
  const inbox = `e2e-ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cards = await pushInbox({ db: needEnv('E2E_LOCAL_DB'), forge: needEnv('E2E_LOCAL_FORGE'), key: inbox, run: `r-${inbox}` });
  const card = cards.find((c) => /reinstall or upgrade/.test(c.title)) ?? cards[0];
  await page.goto(`${needEnv('E2E_LOCAL_URL')}#inbox&project=${inbox}&ref=${card.ref}`);
  const pane = page.getByRole('region', { name: 'Selected proposal' });
  await expect(pane.getByRole('heading', { level: 2 })).toHaveText(card.title);

  // the person: q, the question pre-filled from the card's falsifier, send
  await page.keyboard.press('q');
  const dialog = page.getByRole('dialog', { name: `Ask for proof on ${card.ref}` });
  const q = dialog.getByLabel('What should a coding agent check?');
  await expect(q).toHaveValue(/^Check whether /);
  const question = await q.inputValue();
  await dialog.getByRole('button', { name: 'Ask and snooze' }).click();

  // the agent: lists the open asks once the undo window has sent it, reads one, answers blocked
  const db = needEnv('E2E_LOCAL_DB');
  await expect.poll(() => withMcp(db, async (mcp) => ((await mcp.tool('dowser_work_list', { project_key: inbox, queue: 'questions' })).items ?? [])
    .map((/** @type {any} */ i) => `${i.ref}|${i.question}`)), { timeout: 20_000 }).toEqual([`${card.ref}|${question}`]);
  const answer = 'Cannot reproduce a failed write here: it would mean writing outside the work folder.';
  const reply = await withMcp(db, async (mcp) => {
    const got = await mcp.tool('dowser_work_get', { ref: card.ref });
    expect(got.question).toBe(question);
    return mcp.tool('dowser_work_report', { ref: card.ref, status: 'blocked', note: answer });
  });
  expect(reply.reopened).toBe(true);
  expect(await withMcp(db, async (mcp) => (await mcp.tool('dowser_work_list', { project_key: inbox, queue: 'questions' })).items)).toEqual([]);

  // the person again: the card is open, reopened, with the answer as the agent's word
  await page.reload();
  await expect(pane.getByRole('heading', { level: 2 })).toHaveText(card.title);
  await expect(pane.locator('.dwr-delta')).toContainText(`Your check could not be run: ${answer.replace(/\.$/, '')} (the agent's word: no evidence was pushed). You asked: ${question}`);
  await screen(page, 'ask-loop-answered');
});
