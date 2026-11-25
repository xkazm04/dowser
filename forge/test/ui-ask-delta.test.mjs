// @ts-check
// L1: deltaLine's ask variants (static/app labels.js): the answer to a check is the agent's word unless evidence came
// with it; growth without an answer leaves the question open; a plain snooze reads as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { deltaLine } = await import(String(new URL('../static/app/src/components/labels.js', import.meta.url)));
const decision = { status: 'snoozed', note: 'Q?', decided_at: '2026-10-15T08:00:00.000Z', ask: 'Check whether X.' };

test('answered without evidence: the agent\'s word', () => {
  assert.equal(deltaLine({ delta: { since: 'decision', new_evidence: 0, decision, answer: { status: 'done', note: 'X holds.' } } }),
    "Answer to your check: X holds (the agent's word: no evidence was pushed). You asked: Check whether X.");
});

test('answered with evidence, and blocked', () => {
  assert.equal(deltaLine({ delta: { since: 'decision', new_evidence: 2, decision, answer: { status: 'done', note: 'X holds' } } }),
    'Answer to your check: X holds, with 2 new evidence items. You asked: Check whether X.');
  assert.match(deltaLine({ delta: { since: 'decision', new_evidence: 0, decision, answer: { status: 'blocked', note: 'no Windows' } } }), /^Your check could not be run: no Windows /);
});

test('growth without an answer keeps the question open; a plain snooze is unchanged', () => {
  assert.equal(deltaLine({ delta: { since: 'decision', new_evidence: 1, decision } }),
    '1 new evidence item since you asked for proof; your check is still unanswered: Check whether X.');
  const { ask: _, ...plain } = decision;
  assert.match(deltaLine({ delta: { since: 'decision', new_evidence: 1, decision: plain } }), /^1 new evidence item since it was snoozed on /);
});
