// @ts-check
// L1 (tiger triage-inbox 2026-11-25), "Ask for proof", in the mock Forge MCP server (the seam's executable spec,
// tools/mock-forge-mcp.mjs), as Forge core/work.mjs does it: mock_decide {ask: true} snoozes a card as an ask;
// dowser_work_list {queue: 'questions'} lists it with the falsifier; dowser_work_get serves the question;
// dowser_work_report {done | blocked, note} answers and reopens it, once; the verdict carries `ask`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, emptyBackend } from '../../../tools/mock-forge-mcp.mjs';
import { pushArgs, record } from '../../../forge/test/helpers.mjs';

const PK = 'github-com-Acme-Shop';
const BODY = '## Summary\nx\n\n## Description\nx\n\n## Flow\n- a\n\n## Expected impact\ny\n\n## Evaluation\nMethod: read it\nFalsified if: cpSync is atomic';

test('mock: ask, list with the falsifier, get, answer once, reopen', () => {
  const b = emptyBackend();
  const rec = { ...record(), body: BODY };
  callTool(b, 'dowser_proposals_push', pushArgs([rec]));
  assert.throws(() => callTool(b, 'mock_decide', { fp: rec.fp, status: 'snoozed', ask: true }), /needs the question/);
  const v = /** @type {any} */ (callTool(b, 'mock_decide', { fp: rec.fp, status: 'snoozed', note: 'Is cpSync atomic?', ask: true })).verdict;
  assert.equal(v.ask, 'Is cpSync atomic?');
  const q = /** @type {any} */ (callTool(b, 'dowser_work_list', { project_key: PK, queue: 'questions' }));
  assert.deepEqual(q.items.map((/** @type {any} */ i) => [i.status, i.question, i.falsified_if]), [['snoozed', 'Is cpSync atomic?', 'cpSync is atomic']]);
  const ref = q.items[0].ref;
  assert.equal(/** @type {any} */ (callTool(b, 'dowser_work_get', { ref })).question, 'Is cpSync atomic?');
  assert.throws(() => callTool(b, 'dowser_work_report', { ref, status: 'done' }), /needs a note/);
  const r = /** @type {any} */ (callTool(b, 'dowser_work_report', { ref, status: 'blocked', note: 'needs Windows' }));
  assert.equal(r.reopened, true);
  assert.equal(/** @type {any} */ (callTool(b, 'dowser_work_report', { ref, status: 'blocked', note: 'needs Windows' })).reopened, false);
  assert.deepEqual(/** @type {any} */ (callTool(b, 'dowser_work_list', { project_key: PK, queue: 'questions' })).items, []);
  assert.equal(/** @type {any} */ (callTool(b, 'dowser_verdicts_pull', { project_key: PK })).verdicts[0].ask, 'Is cpSync atomic?');
});
