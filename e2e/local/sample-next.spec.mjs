// @ts-check
// C2 (tiger triage-inbox 2026-11-25) on the REAL core and the real bundled sample (dowser-sample/2): load the sample,
// reject A, snooze B, accept C, then press "Run the next scan". A stays rejected, a second push group appears, each of
// the six run-1 cards carries its code state, Learning reads two pushes and the "Did Dowser call it?" figure, and a
// second sample.next answers `already` and writes no row. The four behaviours a judge reaches without a coding agent.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, needEnv, screen, test } from '../lib/guard.mjs';
import { REPO } from '../lib/servers.mjs';
import { invoke } from './seed.mjs';

const SAMPLE = 'dowser-sample';
const bundle = () => JSON.parse(readFileSync(join(REPO, 'forge', 'src', 'sample', 'self-scan.json'), 'utf8'));
/** @returns {Promise<Record<string, number>>} */
const tables = async () => /** @type {any} */ (await (await fetch(new URL('dev/state', needEnv('E2E_LOCAL_FORGE')))).json()).tables;

test('local core: the sample second act lands a later real scan on the judge\'s decisions', async ({ page }) => {
  test.setTimeout(90_000);
  const b = bundle();
  test.skip(!Array.isArray(b.runs) || b.runs.length === 0, 'the bundled sample has no later run (dowser-sample/1)');
  const forge = needEnv('E2E_LOCAL_FORGE');
  // a retry starts from a fresh sample
  await invoke(forge, 'sample.remove');
  for (let i = 0, r = await invoke(forge, 'sample.load'); r.more && i < 10; i++) r = await invoke(forge, 'sample.load');
  const cards = (await invoke(forge, 'inbox.list', { project_key: SAMPLE })).groups.flatMap((/** @type {any} */ g) => g.items);
  const ref = Object.fromEntries(cards.map((/** @type {any} */ c) => [c.fp, c.ref]));
  const [A, B, C] = b.proposals;
  await invoke(forge, 'settings.set', { project_key: SAMPLE, jira_project_key: 'DOW', issue_type_id: '10001' });
  await invoke(forge, 'verdict.reject', { refs: [ref[A.fp]], reason: 'not-worth-it' });
  await invoke(forge, 'verdict.snooze', { refs: [ref[B.fp]] });
  await invoke(forge, 'verdict.accept', { ref: ref[C.fp] });

  await page.goto(`${needEnv('E2E_LOCAL_URL')}#inbox&project=${SAMPLE}`);
  const strip = page.getByRole('complementary', { name: 'Sample data' });
  const run2 = b.runs[0].source;
  await expect(strip).toContainText(`at commit ${run2.head_sha.slice(0, 7)}, before your decisions`);
  await strip.getByRole('button', { name: 'Run the next scan' }).click();
  await expect(page.getByText(/^Push of .*: \d+ new cards?, \d+ found again/)).toBeVisible({ timeout: 30_000 });
  await expect(strip.getByRole('button', { name: 'Run the next scan' })).toHaveCount(0);
  await screen(page, 'sample-next-landed');

  // 1. a second push group (the inbox's groups are pushes, newest first; run 2's group holds its new cards)
  const groups = (await invoke(forge, 'inbox.list', { project_key: SAMPLE })).groups;
  expect(groups.map((/** @type {any} */ g) => g.run_id)).toContain(run2.run_id);
  // A stays rejected
  expect((await invoke(forge, 'proposal.get', { ref: ref[A.fp] })).card.status).toBe('rejected');
  // 2. code state on every run-1 card, decided or not
  for (const p of b.proposals) {
    const c = (await invoke(forge, 'proposal.get', { ref: ref[p.fp] })).card;
    expect(c.code_sha, p.title).toBe(run2.head_sha);
    expect(typeof c.code_found).toBe('number');
  }
  // 3. two pushes for the retro trend, and 4. the agreement figure
  const learn = await invoke(forge, 'reflect.data', { project_key: SAMPLE });
  expect(learn.pushes.length).toBe(2);
  expect(learn.prediction?.n).toBe(3);
  // a repeat answers already and writes nothing
  const before = await tables();
  expect(await invoke(forge, 'sample.next')).toEqual({ project_key: SAMPLE, created: 0, already: true });
  expect(await tables()).toEqual(before);
});
