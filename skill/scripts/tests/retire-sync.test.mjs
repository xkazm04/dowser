// @ts-check
// Follow-up 2026-11-25 (tiger triage-memory): a rule a person retires locally reaches Forge. `reflect export` sends
// the local `human:` retirements Forge has not answered (`retired_json`); Forge applies each as a compare-and-set
// accepted -> retired and answers retired | present | conflict | refused; `reflect ingest` marks the answered ones,
// so each goes once. An agent retirement is refused on both sides; a retirement made in Forge is never sent back.
// The accepted rules' overrule counts ride in trust_json for the Learning tab's retire list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runStart } from '../lib/store.mjs';
import { retireRule } from '../lib/memory.mjs';
import { exportOffers, ingestReflect } from '../lib/reflect.mjs';
import { ingestPush, outbox } from '../lib/sync.mjs';
import { callTool, emptyBackend } from '../../../tools/mock-forge-mcp.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

const PK = 'pk';
const RULES = ['rule-a', 'rule-b', 'rule-c'];

/** A store and a mock inbox that both hold RULES accepted (offered here, accepted by a person in Forge, ingested). */
function accepted() {
  const dir = tempDir('retire-sync');
  const db = openStore(join(dir, 'dowser.db'));
  const mock = emptyBackend();
  const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
  const fp = String(propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic: 'onboarding-tour', anchors: ['src/tour.js'] }), { kinds: KINDS }).fp);
  move(db, fp, 'verified', { by: 'skill:dowser-verify' });
  ingestPush(db, callTool(mock, 'dowser_proposals_push', /** @type {any} */ (outbox(db, { projectKey: PK, runId: run }))));
  for (const id of RULES) {
    db.prepare("INSERT INTO rules (id, lens, text, state, offered_at, kind, match_json) VALUES (?, 'opportunity', ?, 'offered', '2026-11-20T09:00:00.000Z', 'exclude', ?)")
      .run(id, `Do not propose opportunity items about ${id}`, JSON.stringify({ lens: 'opportunity', tokens: [id.slice(5)] }));
  }
  callTool(mock, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(db, PK)));
  for (const id of RULES) callTool(mock, 'mock_decide_rule', { project_key: PK, id, state: 'accepted', decided_by: 'forge:bob' });
  assert.equal(ingestReflect(db, callTool(mock, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(db, PK)))).out.rules_applied, 3);
  /** The rule's state in Forge, as the seam returns it. @param {string} id */
  const forgeState = (id) => /** @type {any} */ (callTool(mock, 'dowser_memory_pull', { project_key: PK, after: '0' })).rules.find((/** @type {any} */ r) => r.id === id)?.state;
  /** One full sync round trip: export, call, ingest. */
  const sync = () => {
    const args = exportOffers(db, PK);
    return { args, res: ingestReflect(db, callTool(mock, 'dowser_reflect_sync', /** @type {any} */ (args))) };
  };
  return { db, mock, fp, forgeState, sync, done: () => { db.close(); removeDir(dir); } };
}

test('a local retirement reaches Forge as a CAS accepted -> retired; a second sync changes nothing', () => {
  const s = accepted();
  try {
    assert.equal(s.forgeState('rule-a'), 'accepted');
    assert.equal(exportOffers(s.db, PK).retired_json, undefined, 'nothing retired: nothing sent');
    retireRule(s.db, 'rule-a', { by: 'human:ann', note: 'keeps hiding real work' });
    const first = s.sync();
    const sent = JSON.parse(String(first.args.retired_json));
    assert.deepEqual(sent.map((/** @type {any} */ r) => [r.id, r.retired_by, r.note]), [['rule-a', 'human:ann', 'keeps hiding real work']]);
    assert.deepEqual(first.res.out.retired, { retired: 1 });
    assert.equal(s.forgeState('rule-a'), 'retired', 'Forge reads retired');
    const pulled = /** @type {any} */ (callTool(s.mock, 'dowser_memory_pull', { project_key: PK, after: '0' })).rules.find((/** @type {any} */ r) => r.id === 'rule-a');
    assert.equal(pulled.decided_by, 'human:ann', 'recorded with the person who retired it');
    assert.equal(s.forgeState('rule-b'), 'accepted', 'the other rules are untouched');

    const second = s.sync();
    assert.equal(second.args.retired_json, undefined, 'sent once');
    assert.deepEqual([second.res.out.rules_applied, second.res.out.retired], [0, undefined], 'a second sync changes nothing');
  } finally { s.done(); }
});

test('an agent retirement is refused on both sides', () => {
  const s = accepted();
  try {
    assert.throws(() => retireRule(s.db, 'rule-b', { by: 'agent:temper' }), (e) => /** @type {any} */ (e).code === 2);
    assert.equal(exportOffers(s.db, PK).retired_json, undefined, 'nothing to send');
    // a caller that sends one anyway: Forge refuses it and the rule stays accepted
    const res = /** @type {any} */ (callTool(s.mock, 'dowser_reflect_sync', { project_key: PK, rules_json: '[]',
      retired_json: JSON.stringify([{ id: 'rule-b', retired_by: 'agent:temper', retired_at: '2026-11-25T10:00:00.000Z' }]) }));
    assert.equal(res.retired[0].result, 'refused');
    assert.match(res.retired[0].why, /retired by a person/);
    assert.equal(s.forgeState('rule-b'), 'accepted');
    // ingesting that refusal does not mark anything sent
    assert.deepEqual(ingestReflect(s.db, res).out.retired_conflicts, [{ id: 'rule-b', result: 'refused', why: res.retired[0].why }]);
  } finally { s.done(); }
});

test('a rule already retired on Forge answers present; a Forge retirement is never sent back', () => {
  const s = accepted();
  try {
    // a teammate retires rule-b in Forge while the runner retires it here before syncing
    callTool(s.mock, 'mock_decide_rule', { project_key: PK, id: 'rule-b', state: 'retired', decided_by: 'forge:bob' });
    retireRule(s.db, 'rule-b', { by: 'human:ann' });
    const first = s.sync();
    assert.deepEqual(first.res.out.retired, { present: 1 }, 'idempotent: already retired');
    assert.equal(s.sync().args.retired_json, undefined);

    // a Forge retirement of rule-c reaches the store and is not echoed back as a local one
    callTool(s.mock, 'mock_decide_rule', { project_key: PK, id: 'rule-c', state: 'retired', decided_by: 'forge:bob' });
    const back = s.sync();
    assert.equal(back.res.out.rules_applied, 1);
    assert.equal(/** @type {any} */ (s.db.prepare('SELECT state FROM rules WHERE id = ?').get('rule-c')).state, 'retired');
    assert.equal(s.sync().args.retired_json, undefined, 'a Forge retirement is never sent back');
  } finally { s.done(); }
});

test('a rule Forge still holds offered answers conflict and goes again; the overrule counts ride in trust_json', () => {
  const s = accepted();
  try {
    // accepted here only (the offer was never decided in Forge): Forge answers conflict, current offered
    s.db.prepare("INSERT INTO rules (id, lens, text, state, offered_at, decided_at, kind) VALUES ('rule-x', 'opportunity', 'x', 'offered', '2026-11-21T09:00:00.000Z', NULL, 'exclude')").run();
    callTool(s.mock, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(s.db, PK)));
    s.db.prepare("UPDATE rules SET state = 'accepted', decided_at = '2026-11-22T09:00:00.000Z' WHERE id = 'rule-x'").run();
    retireRule(s.db, 'rule-x', { by: 'human:ann' });
    const first = s.sync();
    assert.deepEqual(first.res.out.retired_conflicts, [{ id: 'rule-x', result: 'conflict', current: 'offered', why: 'rule rule-x is offered, not accepted' }]);
    assert.equal(/** @type {any} */ (s.mock.projects[PK].rules)?.['rule-x'].state, 'offered', 'nothing changed in Forge');
    assert.equal(JSON.parse(String(s.sync().args.retired_json))[0].id, 'rule-x', 'not marked: a person may still accept it there');

    // two overrules of rule-a: trust_json carries them for the Learning tab
    for (const fp of ['a'.repeat(16), 'b'.repeat(16)]) {
      s.db.prepare("INSERT INTO rule_events (rule_id, kind, fp, by, at) VALUES ('rule-a', 'overrule', ?, 'human:ann', '2026-11-24T09:00:00.000Z')").run(fp);
    }
    const trust = JSON.parse(String(exportOffers(s.db, PK).trust_json));
    assert.deepEqual(trust.overrules, { 'rule-a': 2 });
    callTool(s.mock, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(s.db, PK)));
    assert.deepEqual(/** @type {any} */ (callTool(s.mock, 'mock_trust', { project_key: PK })).trust.overrules, { 'rule-a': 2 });
  } finally { s.done(); }
});
