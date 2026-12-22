// @ts-check
// Tiger scan-engine S2: each pack's declared gather steps (lenses/<lens>.gather.json) run as code at the scanned
// commit, and every step is tested on the lens fixture here. The fixture's blind-spot seeds (fixture v4) are the
// expectations, so a gather regression fails npm test instead of silently losing a lens's findings: the six
// historical bad patterns (0932a99, ca70b6c, d97244a, c0c91d7, 9eb5f54, f45e3b1) each fail one assertion below.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather, parseSteps, runStep, stepsOf } from '../lib/gather.mjs';
import { openStore, runStart } from '../lib/store.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/lens-fixture/', import.meta.url));
/** A step list may be swapped in by the bad-pattern check (GATHER_DIR): the shipped packs by default. */
const DIR = process.env.GATHER_DIR;
/** @type {string} */ let repo;
/** @type {string} */ let head;

/** Builds the fixture as git history, as tools/lens-eval.mjs does: one commit per _history entry. */
function buildFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'dowser-gather-'));
  const g = (/** @type {string[]} */ args, /** @type {Record<string, string>} */ env = {}) => execFileSync('git', ['-C', dir, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  /** @type {string[]} */
  const final = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (d === FIXTURE.replace(/[\\/]$/, '') && e.name.startsWith('_')) continue;
      const abs = join(d, e.name);
      if (e.isDirectory()) walk(abs); else final.push(relative(FIXTURE, abs).replace(/\\/g, '/'));
    }
  };
  walk(FIXTURE.replace(/[\\/]$/, ''));
  const history = JSON.parse(readFileSync(join(FIXTURE, '_history/commits.json'), 'utf8'));
  g(['init', '-q', '-b', 'main']);
  let present = new Set();
  for (const c of history.commits) {
    const tree = new Map(final.map((p) => [p, join(FIXTURE, p)]));
    for (const [p, src] of Object.entries(c.files ?? {})) { if (src === null) tree.delete(p); else tree.set(p, join(FIXTURE, String(src))); }
    for (const p of present) if (!tree.has(p)) rmSync(join(dir, p), { force: true });
    for (const [p, src] of tree) { mkdirSync(dirname(join(dir, p)), { recursive: true }); copyFileSync(src, join(dir, p)); }
    present = new Set(tree.keys());
    const when = new Date(Date.now() - c.days_ago * 86400000).toISOString();
    g(['rm', '-r', '-q', '--cached', '--ignore-unmatch', '.']);
    g(['add', '-A']);
    g(['commit', '-q', '--no-verify', '-m', c.message], { GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@x', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@x', GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
  }
  return { dir, head: g(['rev-parse', 'HEAD']) };
}

before(() => { ({ dir: repo, head } = buildFixture()); });
after(() => rmSync(repo, { recursive: true, force: true }));

/** @param {string} lens @param {string} id */
function step(lens, id) {
  const s = (stepsOf(lens, DIR) ?? []).find((x) => x.id === id);
  assert.ok(s, `${lens}.${id} is declared`);
  const r = runStep(repo, head, s);
  assert.equal(r.status, 'ok', `${lens}.${id}: ${r.error ?? r.status}`);
  return r;
}

test('the shipped gather files parse; a step outside the closed primitives is refused', () => {
  for (const lens of ['ux-friction', 'doc-drift', 'security-cra']) assert.ok((stepsOf(lens) ?? []).length > 0, lens);
  assert.equal(stepsOf('opportunity'), undefined, 'opportunity declares none yet');
  assert.throws(() => parseSteps({ steps: [{ id: 'churn', kind: 'git-log-files', since_days: 120, max_count: 60 }] }), /unknown key max_count/,
    'a commit cap (f45e3b1, `| head -60`) cannot be declared');
  assert.throws(() => parseSteps({ steps: [{ id: 'x', kind: 'git-grep', pattern: 'a', flags: ['-P'] }] }), /flags are among/);
  assert.throws(() => parseSteps({ steps: [{ id: 'x', kind: 'shell', cmd: 'rm -rf /' }] }), /kind is one of/);
});

test('ux-friction: errors lists the template-literal throws (ca70b6c), accessibility runs and lists the checkout markup (0932a99)', () => {
  const errors = step('ux-friction', 'errors');
  for (const f of ['src/admin/prices.js', 'src/orders/store.js', 'src/receipts/email.js']) assert.ok(errors.files.includes(f), `errors lists ${f}`);
  const a11y = step('ux-friction', 'accessibility');
  assert.ok(a11y.files.includes('public/checkout.html'), 'the onclick div and the img without alt');
  assert.ok(step('ux-friction', 'ui-surface').files.includes('public/cancel.html'));
  assert.ok(step('ux-friction', 'dark-patterns').files.includes('public/cancel.html'));
});

test('doc-drift: the inventory holds the root OpenAPI spec (d97244a) and no fixture or test file; churn reads the whole 120-day window (f45e3b1)', () => {
  const docs = step('doc-drift', 'docs');
  assert.ok(docs.files.includes('openapi.yaml'), 'openapi.yaml is in the doc inventory');
  assert.ok(docs.files.includes('docs/configuration.md'));
  assert.ok(!docs.files.some((f) => f.startsWith('test/')));
  const churn = step('doc-drift', 'churn-120d');
  assert.ok(churn.files.includes('cli/pebble.js'), 'the commit 60 days back is in the window');
  assert.ok(churn.files.includes('src/checkout/guest.js'), 'and the one 25 days back');
  assert.ok(!churn.files.some((f) => f.endsWith('.md')));
  const deleted = step('doc-drift', 'deleted-120d');
  assert.deepEqual(deleted.files, ['src/jobs/orders-sync.js']);
});

test('security-cra: secrets finds the camelCase live key and the UPPER_SNAKE test key (9eb5f54); risky finds the template-literal SQL (c0c91d7)', () => {
  const secrets = step('security-cra', 'secrets');
  assert.ok(secrets.sample.some((h) => h.startsWith('src/config.js:') && h.includes('secretKey')), 'the camelCase live key');
  assert.ok(secrets.files.includes('test/payment.test.js'), 'the UPPER_SNAKE test key');
  const risky = step('security-cra', 'risky');
  assert.ok(risky.sample.some((h) => h.startsWith('src/routes/search.js:') && h.includes('SELECT')), 'the interpolated SELECT');
  assert.ok(!risky.files.some((f) => f.startsWith('test/')), 'tests are excluded');
  assert.ok(step('security-cra', 'manifests').files.includes('package-lock.json'));
});

test('dowser gather: the ledger is cached on the run; a step git refuses is `error` and the lens `partial`, never "0 hits"', () => {
  const home = mkdtempSync(join(tmpdir(), 'dowser-gather-home-'));
  const lenses = mkdtempSync(join(tmpdir(), 'dowser-gather-lenses-'));
  const db = openStore(join(home, 'dowser.db'));
  try {
    const run = String(runStart(db, { mode: 'full', headSha: head }).id);
    const ok = gather(db, repo, run, 'doc-drift', DIR ? { dir: DIR } : {});
    assert.equal(ok.state, 'ran');
    assert.equal(/** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM sources_cache WHERE run_id = ? AND type = 'gather'").get(run)).n, ok.steps.length);
    // the 0.3.2 accessibility grep: a lookahead under -E makes git grep exit 128
    writeFileSync(join(lenses, 'ux-friction.gather.json'), JSON.stringify({ steps: [
      { id: 'accessibility', kind: 'git-grep', flags: ['-E'], pattern: '<img(?![^>]*alt=)' }, { id: 'errors', kind: 'git-grep', flags: ['-E'], pattern: 'showError\\(' },
    ] }));
    const bad = gather(db, repo, run, 'ux-friction', { dir: lenses });
    assert.equal(bad.state, 'partial');
    assert.equal(bad.steps[0].status, 'error');
    assert.match(String(bad.reason), /^accessibility: git grep exited 128/);
    assert.equal(gather(db, repo, run, 'opportunity', { dir: lenses }).state, 'skipped');
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); rmSync(lenses, { recursive: true, force: true }); }
});
