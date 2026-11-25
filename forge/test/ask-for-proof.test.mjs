// @ts-check
// L1 (tiger triage-inbox 2026-11-25), "Ask for proof": a reviewer snoozes a plausible but unproven card as an ask (the
// note is the question); a coding agent lists open asks over MCP (`dowser_work_list {queue: 'questions'}`, with the
// card's falsifier), reads one (`dowser_work_get`), and answers it (`dowser_work_report`, done | blocked + note), which
// reopens the card by CAS with a delta naming question and answer. Unrelated growth reopens as today and is not the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} d @param {string} name @param {Record<string, unknown>} args */
const tool = (d, name, args) => /** @type {Promise<any>} */ (runTool(d, name, args, ME));
/** @param {any} d @param {string} key @param {Record<string, unknown>} p */
const res = (d, key, p) => /** @type {Promise<any>} */ (runResolver(d, key, p, ME, 'inbox'));

const FALSIFIER = 'fs.cpSync is in fact atomic for a directory tree';
const BODY = `## Summary\nKeep the skill.\n\n## Description\nx\n\n## Flow\n- a\n\n## Expected impact\ny\n\n## Evaluation\nMethod: quote - read install.mjs\nFalsified if: ${FALSIFIER}`;
const QUESTION = `Check whether ${FALSIFIER} on Windows.`;

async function seeded() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([{ ...record(), body: BODY }, record({ topic: 'other thing' })], { run_id: 'r-1' }));
  return d;
}

test('ask + note -> the questions queue lists it with the falsifier; work_get serves the question', async () => {
  const d = await seeded();
  const out = await res(d, 'verdict.snooze', { refs: ['DW-1'], note: QUESTION, ask: true });
  assert.equal(out.cards[0].status, 'snoozed');
  assert.equal(out.cards[0].ask, QUESTION);
  const q = await tool(d, 'dowser_work_list', { project_key: PK, queue: 'questions' });
  assert.deepEqual(q.items.map((/** @type {any} */ i) => [i.ref, i.status, i.question, i.falsified_if]), [['DW-1', 'snoozed', QUESTION, FALSIFIER]]);
  const got = await tool(d, 'dowser_work_get', { ref: 'DW-1' });
  assert.equal(got.question, QUESTION);
  assert.equal(got.falsified_if, FALSIFIER);
  assert.equal(got.card.ref, 'DW-1');
  // the verdict the skill pulls carries the question (additive key)
  const pulled = await tool(d, 'dowser_verdicts_pull', { project_key: PK });
  assert.equal(pulled.verdicts[0].ask, QUESTION);
  // the open (accepted) work queue is unchanged
  assert.deepEqual((await tool(d, 'dowser_work_list', { project_key: PK, queue: 'open' })).items, []);
});

test('a blocked report reopens it with change_kind reopened and a delta naming question and answer; the queue drops it', async () => {
  const d = await seeded();
  await res(d, 'verdict.snooze', { refs: ['DW-1'], note: QUESTION, ask: true });
  d.clock.tick(60_000);
  const rep = await tool(d, 'dowser_work_report', { ref: 'DW-1', status: 'blocked', note: 'Needs a Windows machine; this runner is Linux.' });
  assert.equal(rep.reopened, true);
  assert.equal(d.jira.comments.length, 0, 'an ask has no Jira issue: no comment');
  const row = /** @type {any} */ (d.db.raw.prepare("SELECT status, change_kind, reopened FROM proposals WHERE ref = 'DW-1'").get());
  assert.deepEqual([row.status, row.change_kind, row.reopened], ['open', 'reopened', 1]);
  const card = (await res(d, 'proposal.get', { ref: 'DW-1' })).card;
  assert.equal(card.delta.since, 'decision');
  assert.equal(card.delta.decision.ask, QUESTION);
  assert.deepEqual([card.delta.answer.status, card.delta.answer.note], ['blocked', 'Needs a Windows machine; this runner is Linux.']);
  assert.equal(card.delta.new_evidence, 0, 'the agent\'s word, no evidence pushed');
  const listed = (await res(d, 'inbox.list', { project_key: PK })).groups.flatMap((/** @type {any} */ g) => g.items).find((/** @type {any} */ c) => c.ref === 'DW-1');
  assert.equal(listed.change, 'reopened');
  assert.equal(listed.delta.answer.status, 'blocked');
  assert.deepEqual((await tool(d, 'dowser_work_list', { project_key: PK, queue: 'questions' })).items, []);

  // a second identical report changes nothing
  const before = d.db.raw.prepare('SELECT COUNT(*) AS n FROM work_reports').get()?.n;
  const again = await tool(d, 'dowser_work_report', { ref: 'DW-1', status: 'blocked', note: 'Needs a Windows machine; this runner is Linux.' });
  assert.equal(again.reopened, false);
  assert.equal(d.db.raw.prepare('SELECT COUNT(*) AS n FROM work_reports').get()?.n, before);
  // the next decision clears the ask
  await res(d, 'verdict.reject', { refs: ['DW-1'], reason: 'not-worth-it' });
  assert.equal(/** @type {any} */ (d.db.raw.prepare("SELECT ask FROM proposals WHERE ref = 'DW-1'").get()).ask, null);
});

test('an ask without a note is bad-input; one ask is one item; a wrong answer status is bad-input', async () => {
  const d = await seeded();
  assert.equal((await res(d, 'verdict.snooze', { refs: ['DW-1'], ask: true })).error, 'bad-input');
  assert.equal((await res(d, 'verdict.snooze', { refs: ['DW-1', 'DW-2'], note: QUESTION, ask: true })).error, 'bad-input');
  assert.equal((await res(d, 'verdict.snooze', { refs: ['DW-1'], note: QUESTION, ask: 'yes' })).error, 'bad-input');
  await res(d, 'verdict.snooze', { refs: ['DW-1'], note: QUESTION, ask: true });
  assert.equal((await tool(d, 'dowser_work_report', { ref: 'DW-1', status: 'started' })).error, 'bad-input');
  assert.equal((await tool(d, 'dowser_work_report', { ref: 'DW-1', status: 'done' })).error, 'bad-input', 'an answer needs a note');
  // a plain snooze is not an ask: not in the queue, not work
  await res(d, 'verdict.snooze', { refs: ['DW-2'], note: 'later' });
  assert.deepEqual((await tool(d, 'dowser_work_list', { project_key: PK, queue: 'questions' })).items.map((/** @type {any} */ i) => i.ref), ['DW-1']);
  assert.equal((await tool(d, 'dowser_work_get', { ref: 'DW-2' })).error, 'bad-input');
});

test('unrelated growth reopens as today, the ask stays and is still listed; the later answer shows beside the new evidence', async () => {
  const d = await seeded();
  await res(d, 'verdict.snooze', { refs: ['DW-1'], note: QUESTION, ask: true });
  d.clock.tick(60_000);
  const grown = { ...record({ evidence: [
    { type: 'code', ref: 'src/reports/export.js:12', quote: 'export function exportReport() {' },
    { type: 'code', ref: 'src/reports/csv.js:3', quote: 'writeFileSync(target, data)' },
  ] }), body: BODY };
  await tool(d, 'dowser_proposals_push', pushArgs([grown], { run_id: 'r-2' }));
  let card = (await res(d, 'proposal.get', { ref: 'DW-1' })).card;
  assert.equal(card.status, 'open');
  assert.equal(card.delta.answer, undefined, 'new evidence is not the answer');
  assert.equal(card.delta.decision.ask, QUESTION);
  assert.deepEqual((await tool(d, 'dowser_work_list', { project_key: PK, queue: 'questions' })).items.map((/** @type {any} */ i) => [i.ref, i.status]), [['DW-1', 'open']]);
  d.clock.tick(60_000);
  const rep = await tool(d, 'dowser_work_report', { ref: 'DW-1', status: 'done', note: 'cpSync is not atomic: a mid-copy failure leaves half a tree.' });
  assert.equal(rep.reopened, false, 'already open: nothing to reopen');
  card = (await res(d, 'proposal.get', { ref: 'DW-1' })).card;
  assert.equal(card.delta.answer.status, 'done');
  assert.equal(card.delta.new_evidence, 1);
});
