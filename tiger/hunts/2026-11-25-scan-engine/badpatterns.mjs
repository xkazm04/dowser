// S2 verify: each historical bad gather pattern, put back into its declared step, must fail the gather test.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const L = 'C:/t/ts/skill/lenses';
const load = (l) => JSON.parse(readFileSync(`${L}/${l}.gather.json`, 'utf8'));
// the exact text git received in each broken version (from the pack diffs of the six fix commits)
const cases = {
  '0932a99 a11y lookahead under -E': ['ux-friction', (j) => { const s = j.steps.find((x) => x.id === 'accessibility'); s.flags = ['-E']; s.pattern = String.raw`<img(?![^>]*alt=)|onClick=\{[^}]*\}[^>]*>(?![^<]*<button)|tabIndex=\{?-1|outline: ?none|aria-hidden="true"`; }],
  'ca70b6c throw with a quote only': ['ux-friction', (j) => { j.steps.find((x) => x.id === 'errors').pattern = String.raw`(toast|alert|notify|setError|showError|flash)\(|throw new [A-Za-z]*Error\(['"]`; }],
  'd97244a brace pathspec': ['doc-drift', (j) => { const s = j.steps.find((x) => x.id === 'docs'); s.pathspecs = s.pathspecs.filter((p) => !p.includes('openapi')).concat(['openapi*.{yaml,yml,json}']); }],
  // bash turned "\$\{" into "$\{": git read an end anchor
  'c0c91d7 bash-eaten interpolation': ['security-cra', (j) => { const s = j.steps.find((x) => x.id === 'risky'); s.pattern = s.pattern.split(String.raw`[$]\{`).join(String.raw`$\{`); }],
  '9eb5f54 case-sensitive key names': ['security-cra', (j) => { const s = j.steps.find((x) => x.id === 'secrets'); s.flags = ['-I', '-E']; s.pattern = String.raw`(api[_-]?key|secret|token|passw(or)?d)\s*[:=]\s*['"][A-Za-z0-9/+_\-]{12,}['"]|-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}`; }],
  'f45e3b1 head -60 commit cap': ['doc-drift', (j) => { j.steps.find((x) => x.id === 'churn-120d').max_count = 60; }],
};
for (const [name, [lens, mutate]] of Object.entries(cases)) {
  const dir = mkdtempSync(join(tmpdir(), 'gather-bad-'));
  for (const l of ['ux-friction', 'doc-drift', 'security-cra']) {
    const j = load(l);
    const before = JSON.stringify(j);
    if (l === lens) { mutate(j); if (JSON.stringify(j) === before) throw new Error(`${name}: mutation did not apply`); }
    writeFileSync(join(dir, `${l}.gather.json`), JSON.stringify(j));
  }
  const r = spawnSync(process.execPath, ['--test', 'skill/scripts/tests/gather.test.mjs'], { cwd: 'C:/t/ts', env: { ...process.env, GATHER_DIR: dir }, encoding: 'utf8' });
  const fail = (r.stdout.match(/ℹ fail (\d+)/) ?? [])[1];
  const first = (r.stdout.match(/✖ ([^\n]+)/) ?? [])[1];
  console.log(`${name}: exit ${r.status}, fail ${fail}, first failing: ${first?.slice(0, 80)}`);
}
const r = spawnSync(process.execPath, ['--test', 'skill/scripts/tests/gather.test.mjs'], { cwd: 'C:/t/ts', encoding: 'utf8' });
console.log(`shipped steps: exit ${r.status}, ${(r.stdout.match(/ℹ pass \d+/) ?? [])[0]}`);
