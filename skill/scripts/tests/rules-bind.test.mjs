// @ts-check
// C3 (tiger triage-memory 2026-11-25): accepted rules and team excludes bind in the store. A new card an accepted
// rule (or the run's direction exclude) matches is stored `held`: outbox never sends it, the sheet lists it apart,
// a person's keep there is an overrule (append-only rule_events) that releases it. Two overrules list the rule under
// `retire`; only a human retires it. A security-cra card is flagged, never held. `run finish` counts held per lens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { heldBy } from '../lib/model.mjs';
import { move, openStore, propose, runFinish, runStart } from '../lib/store.mjs';
import { contextPack, decideRule, offerRules, retireRule } from '../lib/memory.mjs';
import { ingestDirection } from '../lib/direction.mjs';
import { outbox } from '../lib/sync.mjs';
import { allocateRun } from '../lib/budget.mjs';
import { applyDecisions, triageSheet } from '../lib/triage.mjs';
import { exportOffers, ingestReflect } from '../lib/reflect.mjs';
import { hydrate } from '../lib/hydrate.mjs';
import { ingestPush } from '../lib/sync.mjs';
import { callTool, emptyBackend } from '../../../tools/mock-forge-mcp.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

/** A store with an accepted rule {opportunity, [telemetry]} (one not-our-direction reject, offered, accepted). */
function withRule() {
  const dir = tempDir('rules-bind');
  const db = openStore(join(dir, 'dowser.db'));
  const run0 = String(runStart(db, { mode: 'full', model: 'm' }).id);
  /** @param {string} run @param {string} topic @param {Record<string, unknown>} [over] */
  const prop = (run, topic, over = {}) => propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic, anchors: [`src/${topic}.js`], title: `T ${topic}`,
    predicted_verdict: 'accept', ...over }), { kinds: KINDS });
  const seed = String(prop(run0, 'telemetry').fp);
  move(db, seed, 'verified', { by: 'skill:dowser-verify' });
  move(db, seed, 'rejected', { by: 'human:ann', reason: 'not-our-direction' });
  const [offer] = offerRules(db).offers;
  assert.deepEqual(offer.match, { lens: 'opportunity', tokens: ['telemetry'] });
  decideRule(db, offer.id, 'accepted', { by: 'human:ann' });
  runFinish(db, { runId: run0, lenses: {} });
  const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
  return { db, run, rule: String(offer.id), prop, done: () => { db.close(); removeDir(dir); } };
}

/** The fps the outbox would send now. @param {any} db @param {string} run */
const sent = (db, run) => JSON.parse(String(outbox(db, { projectKey: 'pk', runId: run }).proposals_json)).map((/** @type {any} */ p) => p.fp);

test('heldBy: every predicate token among the card tokens, same lens; an empty predicate holds nothing', () => {
  const rules = [{ id: 'r1', lens: 'opportunity', tokens: ['billing', 'export'] }, { id: 'r0', lens: 'opportunity', tokens: [] }];
  assert.equal(heldBy({ lens: 'opportunity', tokens: ['billing', 'export', 'csv'] }, rules), 'r1');
  assert.equal(heldBy({ lens: 'opportunity', tokens: ['billing', 'csv'] }, rules), undefined);
  assert.equal(heldBy({ lens: 'ux-friction', tokens: ['billing', 'export'] }, rules), undefined);
});

test('an accepted rule holds a re-worded card; outbox skips it; a keep overrules it and it goes out; two overrules list it for retirement', () => {
  const s = withRule();
  try {
    const r = s.prop(s.run, 'telemetry-opt-in-banner');
    assert.deepEqual([r.result, r.held_by], ['held', s.rule], 'today a bare created');
    const free = String(s.prop(s.run, 'onboarding-checklist').fp);
    for (const fp of [String(r.fp), free]) move(s.db, fp, 'verified', { by: 'skill:dowser-verify' });
    allocateRun(s.db, s.run);
    assert.deepEqual(sent(s.db, s.run), [free], 'the held card is absent from outbox');

    const sheet = /** @type {any} */ (triageSheet(s.db, s.run));
    assert.equal(sheet.rows.length, 1, 'held cards are not allocated');
    assert.deepEqual(sheet.held.map((/** @type {any} */ h) => [h.fp, h.held_by]), [[r.fp, s.rule]]);
    const n = sheet.held[0].n;
    const applied = applyDecisions(s.db, s.run, { by: 'human:ann', decisions: `${n} keep; rest keep` });
    assert.deepEqual(applied.out.overruled, [{ n, fp: r.fp, rule: s.rule }]);
    assert.equal(Number(/** @type {any} */ (s.db.prepare("SELECT COUNT(*) AS n FROM rule_events WHERE kind = 'overrule'").get()).n), 1);
    assert.ok(sent(s.db, s.run).includes(r.fp), 'the overruled card is in the next outbox');
    assert.equal(triageSheet(s.db, s.run).held[0].overruled, true, 'the number still names it');
    applyDecisions(s.db, s.run, { by: 'human:ann', decisions: `${n} keep` });
    assert.equal(Number(/** @type {any} */ (s.db.prepare("SELECT COUNT(*) AS n FROM rule_events WHERE kind = 'overrule'").get()).n), 1, 'a second keep of the same card adds nothing');
    assert.equal(offerRules(s.db).retire, undefined, 'one overrule is not enough');

    // a second card the rule held, kept too: the rule is listed for retirement
    const r2 = s.prop(s.run, 'telemetry-export-schedule');
    assert.equal(r2.result, 'held');
    move(s.db, String(r2.fp), 'verified', { by: 'skill:dowser-verify' });
    const n2 = triageSheet(s.db, s.run).held.find((/** @type {any} */ h) => h.fp === r2.fp).n;
    applyDecisions(s.db, s.run, { by: 'human:ann', decisions: `${n2} keep` });
    const retire = offerRules(s.db).retire;
    assert.deepEqual(retire?.map((/** @type {any} */ x) => [x.id, x.overrules]), [[s.rule, 2]]);

    // only a human retires it; then it holds nothing and leaves context
    assert.throws(() => retireRule(s.db, s.rule, { by: 'agent:x' }), (e) => /** @type {any} */ (e).code === 2);
    assert.equal(retireRule(s.db, s.rule, { by: 'human:x' }).state, 'retired');
    assert.throws(() => retireRule(s.db, s.rule, { by: 'human:x' }), (e) => /** @type {any} */ (e).detail?.current === 'retired');
    assert.deepEqual(/** @type {any} */ (contextPack(s.db, { runId: s.run, lens: 'opportunity' })).rules, []);
    assert.equal(s.prop(s.run, 'telemetry-retention-window').result, 'created', 'a retired rule holds nothing');
    assert.equal(offerRules(s.db).retire, undefined);
  } finally { s.done(); }
});

test('a direction exclude holds; security-cra is flagged, never held; run finish counts held per lens', () => {
  const s = withRule();
  try {
    assert.equal(ingestDirection(s.db, { runId: s.run, doc: { lenses: { opportunity: { exclude: ['billing export'] }, 'security-cra': { exclude: ['debug flag'] } } } }).code, 0);
    const b = s.prop(s.run, 'billing-export-csv');
    assert.deepEqual([b.result, b.held_by], ['held', 'exclude:billing export']);
    assert.equal(s.prop(s.run, 'billing-portal').result, 'created', 'one token is not the whole line');
    const sec = propose(s.db, s.run, candidate({ topic: 'debug flag in prod', anchors: ['src/cfg.js'], predicted_verdict: 'accept' }), { kinds: KINDS });
    assert.deepEqual([sec.result, sec.flagged_by], ['created', 'exclude:debug flag'], 'security is flagged, never held');
    s.prop(s.run, 'telemetry-banner');
    const fin = /** @type {any} */ (runFinish(s.db, { runId: s.run, lenses: { opportunity: { state: 'ran' } } }));
    assert.deepEqual(fin.lenses.opportunity.held, { n: 2, by: [{ id: 'exclude:billing export', n: 1, about: 'billing export' }, { id: s.rule, n: 1, about: 'telemetry' }] });
    assert.equal(fin.lenses['security-cra']?.held, undefined);
  } finally { s.done(); }
});

test('the seam: a store hydrated from the inbox binds the rule by its match; a retirement in Forge reaches the skill', () => {
  const s = withRule();
  const dirB = tempDir('rules-bind-b');
  const b = openStore(join(dirB, 'dowser.db'));
  try {
    const mock = emptyBackend();
    const keep = String(s.prop(s.run, 'onboarding-tour').fp);
    move(s.db, keep, 'verified', { by: 'skill:dowser-verify' });
    ingestPush(s.db, callTool(mock, 'dowser_proposals_push', /** @type {any} */ (outbox(s.db, { projectKey: 'pk', runId: s.run }))));
    // the rule was accepted locally; Forge holds it once a person there accepts the same offer (here: offered, then decided)
    s.db.prepare("UPDATE rules SET state = 'offered', decided_at = NULL WHERE id = ?").run(s.rule);
    callTool(mock, 'dowser_reflect_sync', /** @type {any} */ (exportOffers(s.db, 'pk')));
    callTool(mock, 'mock_decide_rule', { project_key: 'pk', id: s.rule, state: 'accepted', decided_by: 'forge:bob' });
    assert.equal(ingestReflect(s.db, callTool(mock, 'dowser_reflect_sync', { project_key: 'pk', rules_json: '[]' })).out.rules_applied, 1);

    assert.equal(hydrate(b, callTool(mock, 'dowser_memory_pull', { project_key: 'pk', after: '0' })).code, 0);
    const runB = String(runStart(b, { mode: 'full' }).id);
    const r = propose(b, runB, candidate({ lens: 'opportunity', kind: 'gap', topic: 'telemetry-opt-in-banner', anchors: ['src/t.js'], predicted_verdict: 'accept' }), { kinds: KINDS });
    assert.deepEqual([r.result, r.held_by], ['held', s.rule], 'the fresh store binds the team rule');

    callTool(mock, 'mock_decide_rule', { project_key: 'pk', id: s.rule, state: 'retired', decided_by: 'forge:bob' });
    assert.equal(ingestReflect(s.db, callTool(mock, 'dowser_reflect_sync', { project_key: 'pk', rules_json: '[]' })).out.rules_applied, 1);
    assert.equal(/** @type {any} */ (s.db.prepare('SELECT state FROM rules WHERE id = ?').get(s.rule)).state, 'retired');
    assert.equal(ingestReflect(s.db, callTool(mock, 'dowser_reflect_sync', { project_key: 'pk', rules_json: '[]' })).out.rules_applied, 0, 'a replay applies nothing');
  } finally { b.close(); removeDir(dirB); s.done(); }
});
