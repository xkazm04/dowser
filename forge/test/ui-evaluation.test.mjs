// @ts-check
// S3 (tiger triage-inbox 2026-11-25): the reading pane shows the card's Method and Falsified-if lines, in the producer's
// words, as "What the scan checked" and "What would change this verdict". evaluationLines (static/app labels.js) reads
// them from the body's Evaluation section; a body without them answers {} and the pane keeps today's layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { evaluationLines } = await import(String(new URL('../static/app/src/components/labels.js', import.meta.url)));
const sample = JSON.parse(readFileSync(new URL('../src/sample/self-scan.json', import.meta.url), 'utf8'));

test('every sample card yields both lines, verbatim after the label', () => {
  assert.equal(sample.proposals.length, 6);
  for (const p of sample.proposals) {
    const e = evaluationLines(p.body);
    assert.ok(e.method && e.falsified, `${p.title}: both lines`);
    assert.ok(p.body.includes(`Method: ${e.method}`), `${p.title}: method verbatim`);
    assert.ok(p.body.includes(`Falsified if: ${e.falsified}`), `${p.title}: falsifier verbatim`);
  }
  const installer = sample.proposals.find((/** @type {any} */ p) => /reinstall or upgrade/.test(p.title));
  assert.match(evaluationLines(installer.body).method, /no write failure was reproduced \(that would mean writing outside the work folder\)$/);
});

test('a body without an Evaluation section, or without the two lines, answers {}', () => {
  assert.deepEqual(evaluationLines('## Summary\nAdd CSV export.\n\n## Description\nMethod: not in Evaluation'), {});
  assert.deepEqual(evaluationLines('## Evaluation\nCount exports.'), {});
  assert.deepEqual(evaluationLines(undefined), {});
  assert.deepEqual(evaluationLines(''), {});
  assert.deepEqual(evaluationLines('## Evaluation\nMethod:   \nFalsified if: x'), { falsified: 'x' }, 'an empty line after its label is left out');
});

test('list bullets, bold labels and CRLF bodies read the same; the first line of each kind wins', () => {
  const body = '## Evaluation\r\n- **Method:** read the file\r\n* Falsified if: the test passes\r\nMethod: a second method';
  assert.deepEqual(evaluationLines(body), { method: 'read the file', falsified: 'the test passes' });
});
