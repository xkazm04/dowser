// @ts-check
// L1 (tiger triage-memory 2026-11-25): rules form from confirmed re-wordings and earn their standing. After one
// snooze, each later re-wording the person confirms on the sheet supports a shadow rule whose predicate narrows to
// what the re-wordings share; at 2 support and 0 counter the team gets one offer with its record. A keep (distinct)
// counts against it. Replaying adds no ledger rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { move, openStore, propose, runFinish, runStart } from '../lib/store.mjs';
import { allocateRun } from '../lib/budget.mjs';
import { decideRule, offerRules, replayShadow, shadowId } from '../lib/memory.mjs';
import { linksOf } from '../lib/edges.mjs';
import { applyDecisions, triageSheet } from '../lib/triage.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

function fresh() {
  const dir = tempDir('shadow');
  const db = openStore(join(dir, 'dowser.db'));
  /** A new run proposing `topic` on `anchor`, verified and allocated; returns its run and fp. @param {string} topic @param {string} anchor */
  const runWith = (topic, anchor) => {
    const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
    const fp = String(propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic, anchors: [anchor], title: `T ${topic}`, predicted_verdict: 'accept' }), { kinds: KINDS }).fp);
    move(db, fp, 'verified', { by: 'skill:dowser-verify' });
    allocateRun(db, run);
    return { run, fp };
  };
  /** Answer the one row of a run's sheet. @param {string} run @param {string} verb */
  const answer = (run, verb) => {
    const { n } = triageSheet(db, run).rows[0];
    const out = applyDecisions(db, run, { by: 'human:ann', decisions: `${n} ${verb}` });
    runFinish(db, { runId: run, lenses: {} });
    return out;
  };
  const events = () => Number(/** @type {any} */ (db.prepare('SELECT COUNT(*) AS n FROM rule_events').get()).n);
  return { db, runWith, answer, events, done: () => { db.close(); removeDir(dir); } };
}

test('a snooze, then two confirmed re-wordings: one shadow rule narrowing to what they share, then one offer {support 2, counter 0}', () => {
  const s = fresh();
  try {
    const seed = s.runWith('expose-capability-api', 'src/api.js#list');
    s.answer(seed.run, 'snooze');
    assert.deepEqual(offerRules(s.db), { offers: [] }, 'one undated snooze makes no offer');

    const r2 = s.runWith('api-capability-exposure', 'src/api.js#list');
    s.answer(r2.run, 'snooze');
    assert.deepEqual(linksOf(s.db, r2.fp).map((l) => [l.kind, l.fp, l.by]), [['duplicate-of', seed.fp, 'human:ann']], 'one human duplicate-of edge');
    const rule = /** @type {any} */ (s.db.prepare('SELECT * FROM rules WHERE id = ?').get(shadowId(seed.fp)));
    assert.equal(rule.state, 'shadow');
    assert.deepEqual(JSON.parse(rule.match_json), { lens: 'opportunity', tokens: ['capability', 'api'], anchors: ['src/api.js#list'] });
    // two undated snoozes on one lens and token make the C4 `later` offer (30 days after the latest snooze, the
    // operator's default since the 2026-11-25 follow-up); the shadow rule itself is not offered on one support
    const two = offerRules(s.db);
    assert.deepEqual(two.offers.map((/** @type {any} */ o) => o.kind), ['later'], 'one support is not a record: only the later offer');
    assert.equal(s.db.prepare("SELECT state FROM rules WHERE id = ?").get(shadowId(seed.fp))?.state, 'shadow');

    const r3 = s.runWith('capability-api-listing', 'src/api.js#list');
    s.answer(r3.run, 'snooze');
    const { offers } = offerRules(s.db);
    assert.equal(offers.length, 1);
    assert.deepEqual([offers[0].id, offers[0].state, offers[0].record.support, offers[0].record.counter], [shadowId(seed.fp), 'offered', 2, 0]);
    assert.match(offers[0].record.why, /^re-proposed what you snoozed 2x in 3 runs; would hold 3; spares nothing you accepted$/);
    assert.deepEqual(offerRules(s.db).offers, [], 'offered once');

    // replaying twice adds no rows
    const before = s.events();
    s.db.prepare("DELETE FROM sync_state WHERE key = 'rules_through'").run();
    replayShadow(s.db);
    replayShadow(s.db);
    assert.equal(s.events(), before);

    // accepted, it binds like any rule: a fourth re-wording on that anchor is held
    decideRule(s.db, offers[0].id, 'accepted', { by: 'human:ann' });
    const run5 = String(runStart(s.db, { mode: 'full' }).id);
    const held = propose(s.db, run5, candidate({ lens: 'opportunity', kind: 'gap', topic: 'api-capability-docs-page', anchors: ['src/api.js#list'], predicted_verdict: 'accept' }), { kinds: KINDS });
    assert.deepEqual([held.result, held.held_by], ['held', offers[0].id]);
    const elsewhere = propose(s.db, run5, candidate({ lens: 'opportunity', kind: 'gap', topic: 'api-capability-docs-page', anchors: ['src/other.js#x'], predicted_verdict: 'accept' }), { kinds: KINDS });
    assert.equal(elsewhere.result, 'created', 'the anchor is part of the predicate');
  } finally { s.done(); }
});

test('keeping the re-wording instead is one counter and no offer', () => {
  const s = fresh();
  try {
    const seed = s.runWith('expose-capability-api', 'src/api.js#list');
    s.answer(seed.run, 'snooze');
    const r2 = s.runWith('api-capability-exposure', 'src/api.js#list');
    s.answer(r2.run, 'keep');
    const ledger = /** @type {any[]} */ (s.db.prepare('SELECT kind, fp FROM rule_events WHERE rule_id = ?').all(shadowId(seed.fp)));
    assert.deepEqual(ledger.map((e) => [e.kind, e.fp]), [['counter', r2.fp]]);
    assert.deepEqual(offerRules(s.db), { offers: [] });
    assert.equal(s.db.prepare('SELECT 1 FROM rules WHERE id = ?').get(shadowId(seed.fp)), undefined, 'no support: no rule formed');
  } finally { s.done(); }
});
