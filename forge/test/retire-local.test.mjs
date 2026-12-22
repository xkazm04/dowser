// @ts-check
// Follow-up 2026-11-25 (tiger triage-memory): a rule retired on the runner's machine reaches Forge. dowser_reflect_sync
// takes `retired_json` and applies each entry as ONE compare-and-set accepted -> retired, recorded with the person who
// retired it; only a person (`human:`) retires a team's rule. The skill's overrule counts ride in trust_json, and
// reflect.data lists them on the accepted rules with `retire: true` at RETIRE_OVERRULES or more. rule.decide (the
// Learning tab's retire button) is a resolver only: no MCP tool or Rovo action reaches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { ROVO_ACTIONS, TOOL_NAMES, runResolver, runTool } from '../src/core/app.mjs';
import { RETIRE_OVERRULES } from '../src/shared/model.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} deps @param {string} key @param {object} p */
const res = (deps, key, p) => /** @type {Promise<any>} */ (runResolver(deps, key, p, ME, 'inbox'));
/** @param {any} deps @param {string} name @param {object} args */
const tool = (deps, name, args) => /** @type {Promise<any>} */ (runTool(deps, name, args, ME));
const AT = '2026-10-27T11:00:00.000Z';

/** An inbox with rules a, b, c accepted and d still offered. */
async function inbox() {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record()]));
  const offers = ['a', 'b', 'c', 'd'].map((x) => ({ id: `rule-${x}`, lens: 'opportunity', kind: 'exclude', text: `Do not propose ${x}`, offered_at: '2026-10-27T09:00:00.000Z' }));
  await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: JSON.stringify(offers) });
  for (const x of ['a', 'b', 'c']) await res(d, 'rule.decide', { project_key: PK, id: `rule-${x}`, state: 'accepted' });
  return d;
}

/** @param {any} d @param {string} id */
const stateOf = (d, id) => d.db.raw.prepare('SELECT state, decided_by FROM rules WHERE id = ?').get(id);

test('retired_json: a CAS accepted -> retired by the person; present on replay; conflict when not accepted; refused for agents', async () => {
  const d = await inbox();
  const out = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', retired_json: JSON.stringify([
    { id: 'rule-a', retired_by: 'human:ann', retired_at: AT, note: 'keeps hiding real work' },
    { id: 'rule-b', retired_by: 'agent:temper', retired_at: AT },
    { id: 'rule-c', retired_by: 'delegate:temper', retired_at: AT },
    { id: 'rule-d', retired_by: 'human:ann', retired_at: AT },
    { id: 'rule-zz', retired_by: 'human:ann', retired_at: AT },
  ]) });
  assert.deepEqual(out.retired.map((/** @type {any} */ r) => [r.id, r.result, r.current]), [
    ['rule-a', 'retired', undefined], ['rule-b', 'refused', undefined], ['rule-c', 'refused', undefined],
    ['rule-d', 'conflict', 'offered'], ['rule-zz', 'conflict', 'not-found'],
  ]);
  assert.deepEqual({ ...stateOf(d, 'rule-a') }, { state: 'retired', decided_by: 'human:ann' }, 'recorded with the person who retired it');
  assert.equal(stateOf(d, 'rule-b').state, 'accepted', 'an agent retires nothing');
  assert.equal(stateOf(d, 'rule-c').state, 'accepted', 'nor does a delegate');
  assert.equal(stateOf(d, 'rule-d').state, 'offered');
  assert.equal(out.rules.find((/** @type {any} */ r) => r.id === 'rule-a').state, 'retired', 'the same answer reads it back retired');

  const again = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', retired_json: JSON.stringify([{ id: 'rule-a', retired_by: 'human:ann', retired_at: AT }]) });
  assert.deepEqual(again.retired, [{ id: 'rule-a', result: 'present' }], 'idempotent');
  assert.equal('retired' in await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]' }), false, 'absent when none was sent');
});

test('overrules in trust_json: reflect.data lists them on accepted rules and flags RETIRE_OVERRULES or more; rule.decide retires as the caller', async () => {
  assert.equal(RETIRE_OVERRULES, 2);
  const d = await inbox();
  const trust = { slices: [], events: [], overrules: { 'rule-a': 2, 'rule-b': 1, 'rule-d': 3 } };
  await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', trust_json: JSON.stringify(trust) });
  const data = await res(d, 'reflect.data', { project_key: PK });
  const by = Object.fromEntries(data.rules.map((/** @type {any} */ r) => [r.id, [r.state, r.overrules, r.retire]]));
  assert.deepEqual(by, { 'rule-a': ['accepted', 2, true], 'rule-b': ['accepted', 1, undefined], 'rule-c': ['accepted', undefined, undefined], 'rule-d': ['offered', undefined, undefined] });

  const out = await res(d, 'rule.decide', { project_key: PK, id: 'rule-a', state: 'retired' });
  assert.equal(out.rule.state, 'retired');
  assert.equal(stateOf(d, 'rule-a').decided_by, `forge:${ME}`, 'recorded with the acting user');
  const stale = await res(d, 'rule.decide', { project_key: PK, id: 'rule-a', state: 'retired' });
  assert.equal(stale.error, 'bad-input');
  assert.match(stale.message, /rule rule-a is retired, not accepted; reload it/);
  const after = await res(d, 'reflect.data', { project_key: PK });
  assert.equal(after.rules.find((/** @type {any} */ r) => r.id === 'rule-a').overrules, undefined, 'a retired rule carries no overrule count');

  const bad = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]', trust_json: JSON.stringify({ ...trust, overrules: { 'rule-a': 0 } }) });
  assert.equal(bad.error, 'bad-input');
});

test('retiring a rule is a person-only door: rule.decide is no MCP tool and no Rovo action', () => {
  for (const n of [...TOOL_NAMES, ...ROVO_ACTIONS]) assert.doesNotMatch(n, /rule/, `${n} must not decide rules`);
});
