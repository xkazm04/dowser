// @ts-check
// Steering offers from every verdict kind (tiger triage-memory C4): the rules seam carries a rule's kind and a
// later rule's until (additive to forge-mcp-2), memory pull hands them to a fresh store, and direction.get shows the
// accepted ones under `learned` (read-only; a later rule past its date is gone). dowser_direction_get never sends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ME, makeDeps, pushArgs, record } from './helpers.mjs';
import { runResolver, runTool } from '../src/core/app.mjs';

const PK = 'github-com-Acme-Shop';
/** @param {any} deps @param {string} key @param {object} p */
const res = (deps, key, p) => /** @type {Promise<any>} */ (runResolver(deps, key, p, ME, 'inbox'));
/** @param {any} deps @param {string} name @param {object} args */
const tool = (deps, name, args) => /** @type {Promise<any>} */ (runTool(deps, name, args, ME));

test('rule kinds: offered with kind and until, decided in Forge, returned by reflect sync and memory pull; learned in direction.get', async () => {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record()]));
  const offers = [
    { id: 'rule-ex', lens: 'opportunity', kind: 'exclude', text: 'Do not propose opportunity items about billing export (rejected 1x as not-our-direction)', offered_at: '2026-10-27T09:00:00.000Z' },
    { id: 'rule-later', lens: 'opportunity', kind: 'later', until: '2026-10-30', text: 'Hold opportunity items about dark mode until 2026-10-30 (snoozed 2x)', offered_at: '2026-10-27T09:00:00.000Z' },
    { id: 'rule-old', lens: 'doc-drift', text: 'Do not propose doc-drift items about legacy (rejected 3x as already-known)', offered_at: '2026-10-27T09:00:00.000Z' },
  ];
  await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: JSON.stringify(offers) });
  for (const id of ['rule-ex', 'rule-later', 'rule-old']) await res(d, 'rule.decide', { project_key: PK, id, state: 'accepted' });

  const back = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]' });
  assert.deepEqual(back.rules.map((/** @type {any} */ r) => [r.id, r.kind, r.until]), [['rule-ex', 'exclude', undefined], ['rule-later', 'later', '2026-10-30'], ['rule-old', 'exclude', undefined]],
    'an offer without a kind (sent before kinds) is an exclude on the wire');
  const pulled = await tool(d, 'dowser_memory_pull', { project_key: PK, after: '0' });
  assert.deepEqual(pulled.rules.map((/** @type {any} */ r) => [r.id, r.kind, r.until]), back.rules.map((/** @type {any} */ r) => [r.id, r.kind, r.until]));

  // the clock reads 2026-10-27: the later rule still holds
  const get = await res(d, 'direction.get', { project_key: PK });
  assert.deepEqual(get.learned, {
    opportunity: [{ id: 'rule-ex', kind: 'exclude', text: offers[0].text }, { id: 'rule-later', kind: 'later', text: offers[1].text, until: '2026-10-30' }],
    'doc-drift': [{ id: 'rule-old', kind: 'exclude', text: offers[2].text }],
  });
  assert.equal('learned' in await tool(d, 'dowser_direction_get', { project_key: PK, lens: 'all' }), false, 'the skill reads its rules from its own store');
  for (let i = 0; i < 4 * 24 * 60; i++) d.clock.tick(60_000);
  assert.deepEqual((await res(d, 'direction.get', { project_key: PK })).learned.opportunity.map((/** @type {any} */ r) => r.id), ['rule-ex'], 'a later rule expires on its date');
});

test('rule kinds: a bad kind, or an until on a non-later rule, is refused whole', async () => {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record()]));
  const base = { id: 'rule-x', lens: 'opportunity', text: 't', offered_at: '2026-10-27T09:00:00.000Z' };
  /** @param {object} over @param {RegExp} why */
  const refused = async (over, why) => {
    const out = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: JSON.stringify([{ ...base, ...over }]) });
    assert.equal(out.error, 'bad-input');
    assert.match(out.message, why);
  };
  await refused({ kind: 'maybe' }, /kind must be one of exclude, later, focus/);
  await refused({ kind: 'focus', until: '2026-11-01' }, /until goes only with kind later/);
  await refused({ kind: 'later', until: 'soon' }, /until must be a date/);
  assert.equal(d.db.raw.prepare('SELECT COUNT(*) AS n FROM rules').get()?.n, 0, 'nothing stored');
});

test('rule.decide retires an accepted rule (one-statement CAS); the seam returns it retired with its match predicate', async () => {
  const d = makeDeps();
  await tool(d, 'dowser_proposals_push', pushArgs([record()]));
  const offer = { id: 'rule-t', lens: 'opportunity', kind: 'exclude', text: 'Do not propose opportunity items about telemetry', match: { lens: 'opportunity', tokens: ['telemetry'] }, offered_at: '2026-10-27T09:00:00.000Z' };
  await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: JSON.stringify([offer]) });
  const early = await res(d, 'rule.decide', { project_key: PK, id: 'rule-t', state: 'retired' });
  assert.equal(early.error, 'bad-input', 'an offered rule is not retired');
  assert.match(early.message, /is offered, not accepted/);
  await res(d, 'rule.decide', { project_key: PK, id: 'rule-t', state: 'accepted' });
  const out = await res(d, 'rule.decide', { project_key: PK, id: 'rule-t', state: 'retired' });
  assert.equal(out.rule.state, 'retired');
  const again = await res(d, 'rule.decide', { project_key: PK, id: 'rule-t', state: 'retired' });
  assert.match(again.message, /is retired, not accepted/);
  const back = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]' });
  assert.deepEqual(back.rules.map((/** @type {any} */ r) => [r.id, r.state, r.match]), [['rule-t', 'retired', offer.match]]);
  const pulled = await tool(d, 'dowser_memory_pull', { project_key: PK, after: '0' });
  assert.deepEqual(pulled.rules.map((/** @type {any} */ r) => [r.id, r.state, r.match]), [['rule-t', 'retired', offer.match]]);
  assert.equal((await res(d, 'direction.get', { project_key: PK })).learned, undefined, 'a retired rule is not learned direction');
  const bad = await tool(d, 'dowser_reflect_sync', { project_key: PK, rules_json: JSON.stringify([{ ...offer, id: 'rule-u', match: { lens: 'doc-drift', tokens: ['x'] } }]) });
  assert.equal(bad.error, 'bad-input', "a match must name the rule's own lens");
});
