// @ts-check
// Tiger scan-engine S1: a ticket, page or goal row that carries a `quote` must hold those words in the text the run
// fetched (sources_cache title or body, whitespace-squashed). Propose checks it before appending, so a wrong first
// quote never takes the evidence key, and verify drops the card with verify-failed:<type>:<ref>. A bare ref keeps
// its identity check alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { getProposal, openStore, propose, runStart, sourceQuote } from '../lib/store.mjs';
import { verifyRun } from '../lib/verify.mjs';
import { ingestSources } from '../lib/sync.mjs';
import { KINDS, candidate, gitRepo, removeDir, tempDir } from './_fixture.mjs';

const card = (/** @type {Record<string, unknown>[]} */ extra) => candidate({
  lens: 'doc-drift', kind: 'stale', topic: 'csv export docs', anchors: ['src/export.js'],
  evidence: [{ type: 'code', ref: 'src/export.js:1', quote: 'export function toCsv(rows) {' }, ...extra],
});

test('a page quote must be in the fetched page: the literal one verifies, a reworded one drops, a corrected re-propose passes', () => {
  const repo = tempDir('srcq-repo');
  const home = tempDir('srcq-home');
  const db = openStore(join(home, 'dowser.db'));
  try {
    gitRepo(repo, { 'src/export.js': 'export function toCsv(rows) {}\n' });
    const run = String(runStart(db, { mode: 'full' }).id);
    ingestSources(db, { runId: run, type: 'page', doc: { items: [{ ref: 'P-1', title: 'Orders runbook', url: 'https://x.atlassian.net/wiki/P-1', body: 'Owners ask for reports.\n  CSV   export is manual.\nRun it weekly.' }] } });
    ingestSources(db, { runId: run, type: 'ticket', doc: { items: [{ ref: 'SHOP-1', title: 'Export orders please', url: 'https://x.atlassian.net/browse/SHOP-1' }] } });
    assert.equal(sourceQuote(db, run, 'page', 'P-1', 'CSV export is manual.'), 'found');
    assert.equal(sourceQuote(db, run, 'ticket', 'SHOP-1', 'Export orders'), 'found', 'the title counts');
    assert.equal(sourceQuote(db, run, 'page', 'P-9', 'x'), 'not-cached');

    const good = propose(db, run, card([{ type: 'page', ref: 'P-1', quote: 'CSV export is manual.' }, { type: 'ticket', ref: 'SHOP-1' }]), { kinds: KINDS });
    const bad = propose(db, run, { ...card([{ type: 'page', ref: 'P-1', quote: 'CSV export is automatic' }]), topic: 'csv export docs 2' }, { kinds: KINDS });
    assert.equal(/** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM evidence WHERE fp = ? AND type = 'page'").get(String(bad.fp))).n, 0, 'the bad quote did not take the evidence key');
    const out = verifyRun(db, repo, run);
    const by = Object.fromEntries(out.results.map((r) => [r.fp, r]));
    assert.equal(by[String(good.fp)].result, 'verified');
    assert.deepEqual(by[String(good.fp)].sources.map((s) => [s.ref, s.quote]), [['P-1', 'found'], ['SHOP-1', undefined]], 'a bare ref is not quote-checked');
    assert.deepEqual([by[String(bad.fp)].result, by[String(bad.fp)].note], ['dropped', 'verify-failed:page:P-1']);
    assert.equal(by[String(bad.fp)].sources[0].quote, 'not-found');

    // the same fp, the quote corrected: the key is free, so the row lands, the dropped card retries and verifies
    const fixed = propose(db, run, { ...card([{ type: 'page', ref: 'P-1', quote: 'CSV export is manual.' }]), topic: 'csv export docs 2' }, { kinds: KINDS });
    assert.deepEqual([fixed.fp, fixed.result], [bad.fp, 'evidence-grew']);
    const again = verifyRun(db, repo, run).results.find((r) => r.fp === bad.fp);
    assert.equal(again?.result, 'verified');
    assert.equal(getProposal(db, String(bad.fp))?.status, 'verified');
  } finally { db.close(); removeDir(home); removeDir(repo); }
});
