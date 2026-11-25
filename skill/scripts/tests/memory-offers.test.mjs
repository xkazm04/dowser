// @ts-check
// C4 (tiger triage-memory 2026-11-25): steering offers from every verdict kind. One not-our-direction reject is an
// exclude offer; two snoozes on one lens and token a `later` offer that expires on the latest snooze date (an undated snooze counts
// 30 days after it was made); three
// accepts on one token over two decision days a `focus` offer. At most two new offers per run; a declined offer
// never returns; accepted offers reach `context` under `direction.learned` with their rule ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { localDate, move, openStore, propose, runStart } from '../lib/store.mjs';
import { OFFERS_PER_RUN, UNDATED_SNOOZE_DAYS, activeRules, contextPack, decideRule, offerRules } from '../lib/memory.mjs';
import { exportOffers } from '../lib/reflect.mjs';
import { KINDS, candidate, removeDir, tempDir } from './_fixture.mjs';

/** A fresh store and a running run. */
function fresh() {
  const dir = tempDir('offers');
  const db = openStore(join(dir, 'dowser.db'));
  const run = String(runStart(db, { mode: 'full', model: 'm' }).id);
  /** @param {string} topic @param {Record<string, unknown>} [over] @returns {string} */
  const verified = (topic, over = {}) => {
    const fp = String(propose(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic, anchors: [`src/${topic}.js`], title: `T ${topic}`, ...over }), { kinds: KINDS }).fp);
    move(db, fp, 'verified', { by: 'skill:dowser-verify' });
    return fp;
  };
  return { db, run, verified, done: () => { db.close(); removeDir(dir); } };
}

/** A date `n` days after today, YYYY-MM-DD (local). @param {number} n */
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDate(d); };

test('one not-our-direction reject on billing-export is one exclude offer; a second run adds nothing', () => {
  const s = fresh();
  try {
    assert.deepEqual(offerRules(s.db), { offers: [] });
    const fp = s.verified('billing-export');
    move(s.db, fp, 'rejected', { by: 'human:ann', reason: 'not-our-direction' });
    const { offers } = offerRules(s.db);
    assert.equal(offers.length, 1);
    assert.deepEqual([offers[0].kind, offers[0].lens, offers[0].cluster.fps, offers[0].text],
      ['exclude', 'opportunity', [fp], 'Do not propose opportunity items about billing export (rejected 1x as not-our-direction)']);
    assert.deepEqual(offerRules(s.db).offers, [], 'never offered twice');
    // another reason still needs three
    move(s.db, s.verified('audit-trail-export'), 'rejected', { by: 'human:ann', reason: 'not-worth-it' });
    assert.deepEqual(offerRules(s.db).offers, []);
    // the seam carries the kind
    assert.equal(JSON.parse(String(exportOffers(s.db, 'pk').rules_json))[0].kind, 'exclude');
  } finally { s.done(); }
});

test('two snoozes on one lens and token: a later offer until the latest snooze date; it leaves context on that date', () => {
  const s = fresh();
  try {
    const near = inDays(10);
    const far = inDays(30);
    move(s.db, s.verified('dark-mode-toggle'), 'snoozed', { by: 'human:ann', until: near });
    assert.deepEqual(offerRules(s.db).offers, [], 'one snooze is not a cluster');
    move(s.db, s.verified('dark-mode-schedule'), 'snoozed', { by: 'human:ann', until: far });
    const [later] = offerRules(s.db).offers;
    assert.deepEqual([later.kind, later.until, later.cluster.token, later.cluster.also_tokens], ['later', far, 'dark', ['mode']]);
    assert.equal(later.text, `Hold opportunity items about dark mode until ${far} (snoozed 2x)`);
    decideRule(s.db, later.id, 'accepted', { by: 'human:ann' });
    const ctx = /** @type {any} */ (contextPack(s.db, { runId: s.run, lens: 'opportunity' }));
    assert.deepEqual(ctx.direction.learned.map((/** @type {any} */ l) => [l.id, l.kind, l.until]), [[later.id, 'later', far]]);
    assert.deepEqual(ctx.rules.map((/** @type {any} */ r) => r.id), [later.id]);
    assert.deepEqual(activeRules(s.db, 'opportunity', inDays(29)).map((r) => r.id), [later.id], 'holds the day before');
    assert.deepEqual(activeRules(s.db, 'opportunity', far), [], 'gone on its date: it expires on its own');
  } finally { s.done(); }
});

test('two undated snoozes: a later offer that expires UNDATED_SNOOZE_DAYS (30) after the latest snooze; a dated one keeps its date', () => {
  assert.equal(UNDATED_SNOOZE_DAYS, 30);
  /** Snooze `fp` as a person on `day` (the snooze's day is the transition's). @param {any} s @param {string} fp @param {string} day @param {string} [until] */
  const snoozeOn = (s, fp, day, until) => {
    const at = `${day}T10:00:00.000Z`;
    s.db.prepare("UPDATE proposals SET status = 'snoozed', snooze_until = ?, decided_by = 'human:ann', decided_at = ? WHERE fp = ? AND status = 'verified'").run(until ?? null, at, fp);
    s.db.prepare("INSERT INTO transitions (fp, from_status, to_status, by, at) VALUES (?, 'verified', 'snoozed', 'human:ann', ?)").run(fp, at);
  };
  const s = fresh();
  try {
    snoozeOn(s, s.verified('dark-mode-toggle'), '2026-11-10');
    assert.deepEqual(offerRules(s.db, { today: '2026-11-21' }).offers, [], 'one snooze is not a cluster');
    snoozeOn(s, s.verified('dark-mode-schedule'), '2026-11-20');
    const [later] = offerRules(s.db, { today: '2026-11-21' }).offers;
    assert.deepEqual([later.kind, later.until], ['later', '2026-12-20'], 'day 30 after the latest snooze (2026-11-20)');
    assert.equal(later.text, 'Hold opportunity items about dark mode until 2026-12-20 (snoozed 2x)');
    decideRule(s.db, later.id, 'accepted', { by: 'human:ann' });
    assert.deepEqual(activeRules(s.db, 'opportunity', '2026-12-19').map((r) => r.id), [later.id], 'holds on day 29');
    assert.deepEqual(activeRules(s.db, 'opportunity', '2026-12-20'), [], 'expires on day 30');
  } finally { s.done(); }
  // a group whose undated snooze is older than its dated one's date: the dated snooze keeps its own date
  const m = fresh();
  try {
    snoozeOn(m, m.verified('dark-mode-toggle'), '2026-11-10');
    snoozeOn(m, m.verified('dark-mode-schedule'), '2026-11-12', '2027-03-01');
    assert.equal(offerRules(m.db, { today: '2026-11-21' }).offers[0].until, '2027-03-01');
  } finally { m.done(); }
  // undated snoozes whose 30 days have passed make no offer, like a passed date
  const old = fresh();
  try {
    snoozeOn(old, old.verified('dark-mode-toggle'), '2026-09-01');
    snoozeOn(old, old.verified('dark-mode-schedule'), '2026-09-02');
    assert.deepEqual(offerRules(old.db, { today: '2026-11-21' }).offers, []);
  } finally { old.done(); }
});

test('three accepts on one token over two days give a focus offer; the same three on one day give none', () => {
  /** Accept `fp` as a person on `day` (the decision's day is the transition's). @param {any} s @param {string} fp @param {string} day */
  const acceptOn = (s, fp, day) => {
    const at = `${day}T10:00:00.000Z`;
    s.db.prepare("UPDATE proposals SET status = 'accepted', decided_by = 'human:ann', decided_at = ? WHERE fp = ? AND status = 'verified'").run(at, fp);
    s.db.prepare("INSERT INTO transitions (fp, from_status, to_status, by, at) VALUES (?, 'verified', 'accepted', 'human:ann', ?)").run(fp, at);
  };
  const one = fresh();
  try {
    for (const t of ['webhook-retry-ui', 'webhook-signing', 'webhook-replay']) acceptOn(one, one.verified(t), '2026-11-20');
    assert.deepEqual(offerRules(one.db).offers, [], 'three accepts on one day: no focus');
  } finally { one.done(); }
  const two = fresh();
  try {
    acceptOn(two, two.verified('webhook-retry-ui'), '2026-11-20');
    acceptOn(two, two.verified('webhook-signing'), '2026-11-20');
    acceptOn(two, two.verified('webhook-replay'), '2026-11-21');
    const [focus] = offerRules(two.db).offers;
    assert.deepEqual([focus.kind, focus.cluster.token, focus.cluster.days], ['focus', 'webhook', 2]);
    assert.equal(focus.text, 'Look for more opportunity work like webhook (accepted 3x over 2 days)');
    // a declined offer never returns
    decideRule(two.db, focus.id, 'declined', { by: 'human:ann' });
    acceptOn(two, two.verified('webhook-docs-link'), '2026-11-22');
    assert.deepEqual(offerRules(two.db).offers, [], 'declined: never offered again');
    assert.equal(offerRules(two.db).earlier, undefined);
  } finally { two.done(); }
});

test('at most two new offers per run; the rest come on the next run', () => {
  const s = fresh();
  try {
    for (const t of ['billing-export', 'crm-sync', 'invoice-print']) move(s.db, s.verified(t), 'rejected', { by: 'human:ann', reason: 'not-our-direction' });
    const first = offerRules(s.db);
    assert.equal(first.offers.length, OFFERS_PER_RUN);
    const second = offerRules(s.db);
    assert.equal(second.offers.length, 1, 'the third waited for the next run');
    assert.equal(second.earlier?.length, 2, 'the two unanswered ones come back as earlier');
  } finally { s.done(); }
});
