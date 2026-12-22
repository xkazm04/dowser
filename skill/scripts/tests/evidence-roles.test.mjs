// @ts-check
// Evidence roles (tiger scan-engine C3): a code/doc row is `change` (done = its line is gone) or `keep` (done = its
// line is still there). The pack's frontmatter `roles` gives the default per type, the judge may override a row, and
// the role lives in asserted_json so a re-propose corrects it. Delivery computes its state over change rows and
// counts keep rows apart (keep-lost); for one shadow week the old all-quotes state prints beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { markRechecked, move, openStore, propose, rolesOfCard, runStart } from '../lib/store.mjs';
import { checkDeliveries, readingOf } from '../lib/delivery.mjs';
import { packRoles, rolesOf } from '../lib/memory.mjs';
import { proposalRecord } from '../lib/sync.mjs';
import { validateCandidate } from '../lib/model.mjs';
import { KINDS, candidate, gitRepo, removeDir, tempDir, writeFiles } from './_fixture.mjs';

const git = (/** @type {string} */ root, /** @type {string[]} */ ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const ROLES = { 'doc-drift': { doc: 'change', code: 'keep' }, opportunity: { code: 'keep' } };

const docDrift = (/** @type {Record<string, unknown>} */ over = {}) => candidate({
  lens: 'doc-drift', kind: 'stale', topic: 'cart limit default', anchors: ['docs/config.md', 'src/config.js#MAX_CART'],
  evidence: [
    { type: 'doc', ref: 'docs/config.md:3', quote: 'MAX_CART defaults to 50.' },
    { type: 'code', ref: 'src/config.js:1', quote: 'export const MAX_CART = 20;' },
  ],
  ...over,
});

let refs = 0;
/** @param {import('../lib/store.mjs').Db} db @param {string} run @param {Record<string, unknown>} c */
function accept(db, run, c) {
  const fp = String(propose(db, run, c, { kinds: KINDS, roles: ROLES }).fp);
  move(db, fp, 'verified', { by: 'skill:dowser-verify' });
  move(db, fp, 'pushed', { by: 'skill:dowser-sync' });
  db.prepare('UPDATE proposals SET external_ref = ? WHERE fp = ?').run(`DW-${9 + refs++}`, fp);
  move(db, fp, 'accepted', { by: 'forge:jane' });
  return fp;
}

test('the role is validated: change|keep, on code/doc rows only', () => {
  const ok = validateCandidate(docDrift({ evidence: [{ type: 'doc', ref: 'docs/a.md:1', quote: 'x', role: 'keep' }] }));
  assert.equal(ok.ok, true);
  const bad = validateCandidate(docDrift({ evidence: [{ type: 'doc', ref: 'docs/a.md:1', quote: 'x', role: 'stay' }] }));
  assert.match(bad.ok ? '' : bad.why, /evidence\[0\]\.role:must be one of change\|keep/);
  const onTicket = validateCandidate(docDrift({ evidence: [{ type: 'code', ref: 'a.js:1', quote: 'x' }, { type: 'ticket', ref: 'S-1', role: 'keep' }] }));
  assert.match(onTicket.ok ? '' : onTicket.why, /evidence\[1\]\.role:only on code\|doc/);
  assert.equal(validateCandidate(docDrift({ evidence: [{ type: 'doc', ref: 'docs/a.md:1', quote_sha: '0123456789abcdef', role: 'change' }] }), { wire: true }).ok, true);
});

test('pack frontmatter roles: the shipped packs parse, and a malformed entry names the pack', () => {
  const r = packRoles();
  assert.deepEqual(r['doc-drift'], { doc: 'change', code: 'keep' });
  assert.deepEqual(r.opportunity, { code: 'keep' });
  assert.deepEqual(r['ux-friction'], { code: 'change', doc: 'change' });
  assert.deepEqual(r['security-cra'], { code: 'change', doc: 'change' });
  assert.throws(() => rolesOf('doc-drift', ['doc=gone']), /doc-drift\.md: roles entry "doc=gone"/);
  assert.throws(() => rolesOf('doc-drift', ['page=keep']), /roles entry "page=keep"/);
});

test('propose asserts the pack default, keeps a judge override, and a re-propose corrects a role', () => {
  const home = tempDir('roles-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full' }).id);
    const first = propose(db, run, docDrift(), { kinds: KINDS, roles: ROLES });
    assert.equal(first.roles_defaulted, 2, 'both rows left their role to the pack: counted, not refused');
    assert.equal(first.result, 'created');
    const fp = String(first.fp);
    const asserted = JSON.parse(String(/** @type {any} */ (db.prepare('SELECT asserted_json FROM proposals WHERE fp = ?').get(fp)).asserted_json));
    assert.deepEqual(asserted.map((/** @type {any} */ a) => [a.type, a.role, a.role_by]), [['doc', 'change', 'pack'], ['code', 'keep', 'pack']]);
    // the doc is right and the code wrong: the judge flips both rows on a re-propose of the same fp
    const flipped = docDrift({ evidence: [
      { type: 'doc', ref: 'docs/config.md:3', quote: 'MAX_CART defaults to 50.', role: 'keep' },
      { type: 'code', ref: 'src/config.js:1', quote: 'export const MAX_CART = 20;', role: 'change' },
    ] });
    const again = propose(db, run, flipped, { kinds: KINDS, roles: ROLES });
    assert.deepEqual([again.fp, again.result], [fp, 'duplicate'], 'same evidence keys: no new row');
    assert.equal('roles_defaulted' in again, false, 'every row carries a role of its own: nothing defaulted');
    const half = propose(db, run, docDrift({ evidence: [flipped.evidence[0], { type: 'code', ref: 'src/config.js:1', quote: 'export const MAX_CART = 20;' }] }), { kinds: KINDS, roles: ROLES });
    assert.equal(half.roles_defaulted, 1, 'only the row without a role counts');
    propose(db, run, flipped, { kinds: KINDS, roles: ROLES });
    assert.deepEqual([...rolesOfCard(db, fp).values()], ['keep', 'change']);
    assert.equal(/** @type {any} */ (db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE fp = ?').get(fp)).n, 2, 'evidence stays append-only');
    // the pushed record carries the roles on its evidence
    db.prepare("UPDATE proposals SET status = 'verified' WHERE fp = ?").run(fp);
    markRechecked(db, fp, /** @type {any[]} */ (db.prepare('SELECT id FROM evidence WHERE fp = ?').all(fp)).map((r) => Number(r.id)));
    assert.deepEqual(proposalRecord(db, fp).evidence.map((/** @type {any} */ e) => e.role), ['keep', 'change']);
    // no roles option and no role on the line: no role asserted (the old rule)
    const plain = String(propose(db, run, candidate(), { kinds: KINDS }).fp);
    assert.equal(rolesOfCard(db, plain).size, 0);
  } finally { db.close(); removeDir(home); }
});

test('readingOf: state over change rows, keep rows counted apart, the old state beside it', () => {
  assert.deepEqual(readingOf([{ role: 'change', found: false }, { role: 'keep', found: true }]),
    { state: 'resolved', found: 0, total: 1, keep_found: 1, keep_total: 1, legacy: 'partly' });
  assert.deepEqual(readingOf([{ found: true }, { found: false }]), { state: 'partly', found: 1, total: 2, legacy: 'partly' }, 'no role: the old rule');
  assert.deepEqual(readingOf([{ role: 'keep', found: true }]), { found: 0, total: 0, keep_found: 1, keep_total: 1, legacy: 'present' }, 'keep only: no state');
});

test('delivery: a doc-drift card reads resolved after its doc line changes while its code quote stays (old rule: partly)', () => {
  const repo = tempDir('roles-repo');
  const home = tempDir('roles-home2');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'docs/config.md': '# Config\n\nMAX_CART defaults to 50.\n', 'src/config.js': 'export const MAX_CART = 20;\nexport const PORT = 8080;\n' });
    const run1 = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const fp = accept(db, run1, docDrift());
    const lost = accept(db, run1, docDrift({ topic: 'port default', anchors: ['docs/config.md#port'], evidence: [
      { type: 'doc', ref: 'docs/config.md:3', quote: 'MAX_CART defaults to 50.' },
      { type: 'code', ref: 'src/config.js:2', quote: 'export const PORT = 8080;' },
    ] }));
    assert.deepEqual(checkDeliveries(db, repo, run1).states, { present: 2 });

    // the doc is corrected (the code line stays), and in the same commit the PORT line moves to another file
    writeFiles(repo, { 'docs/config.md': '# Config\n\nMAX_CART defaults to 20.\n', 'src/config.js': 'export const MAX_CART = 20;\n', 'src/port.js': 'export const PORT = 8080;\n' });
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'DW-9: document the cart limit');
    const run2 = String(runStart(db, { mode: 'incremental', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const out = checkDeliveries(db, repo, run2);
    const by = Object.fromEntries(out.changes.map((c) => [c.fp, c]));
    assert.deepEqual([by[fp].to, by[fp].found, by[fp].total, 'keep_lost' in by[fp]], ['resolved', 0, 1, false]);
    assert.deepEqual([by[lost].to, by[lost].keep_lost], ['resolved', 1], 'its keep line vanished from src/config.js: keep-lost');
    assert.deepEqual(out.states, { resolved: 2, 'keep-lost': 1 });
    assert.deepEqual(out.legacy_states, { partly: 1, resolved: 1 }, 'the old rule reads the first card partly');
    assert.deepEqual(out.disagree?.map((d) => [d.fp, d.state, d.legacy]), [[fp, 'resolved', 'partly']]);
    const row = /** @type {any} */ (db.prepare('SELECT state, found, total, keep_found, keep_total FROM deliveries WHERE fp = ? ORDER BY id DESC LIMIT 1').get(lost));
    assert.deepEqual({ ...row }, { state: 'resolved', found: 0, total: 1, keep_found: 0, keep_total: 1 });
    assert.equal(checkDeliveries(db, repo, run2).changes.length, 0, 'nothing changed: no new row');
  } finally { db.close(); removeDir(home); removeDir(repo); }
});

test('delivery: a card whose quotes are all keep has no state and is listed under keep_only', () => {
  const repo = tempDir('roles-repo3');
  const home = tempDir('roles-home3');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'src/csv.js': 'export function toCsv(rows) {}\n' });
    const run = String(runStart(db, { mode: 'full', headSha: git(repo, 'rev-parse', 'HEAD') }).id);
    const fp = accept(db, run, candidate({ lens: 'opportunity', kind: 'gap', topic: 'csv export', anchors: ['src/csv.js#toCsv'],
      evidence: [{ type: 'code', ref: 'src/csv.js:1', quote: 'export function toCsv(rows) {}' }] }));
    const out = checkDeliveries(db, repo, run);
    assert.deepEqual([out.checked, out.changes.length, out.keep_only?.map((k) => k.fp)], [0, 0, [fp]]);
    assert.deepEqual(out.legacy_states, { present: 1 });
  } finally { db.close(); removeDir(home); removeDir(repo); }
});
