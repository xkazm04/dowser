// C3 verify: replay this repo's accepted cards at a commit, old rule vs evidence roles. Runs on a COPY of the store.
import { openStore, runStart, rolesOfCard } from 'file:///C:/t/ts/skill/scripts/lib/store.mjs';
import { checkDeliveries } from 'file:///C:/t/ts/skill/scripts/lib/delivery.mjs';
import { packRoles } from 'file:///C:/t/ts/skill/scripts/lib/memory.mjs';
import { readFileSync, existsSync } from 'node:fs';
const [dbFile, head, overridesFile] = process.argv.slice(2);
const db = openStore(dbFile);
const rules = packRoles();
const labels = overridesFile && existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, 'utf8')) : [];
const quoteOf = new Map(db.prepare("SELECT fp, type, key, quote FROM evidence WHERE quote IS NOT NULL").all().map((e) => [`${e.fp}|${e.type}|${e.key}`, e.quote]));
const labelOf = (fp, x) => labels.find(([f, ref, prefix]) => f === fp && (ref === '*' || ref === x.ref) && (!prefix || String(quoteOf.get(`${fp}|${x.type}|${x.key}`) ?? '').startsWith(prefix)))?.[3];
let labelled = 0;
for (const p of db.prepare("SELECT fp, lens, asserted_json FROM proposals WHERE status = 'accepted'").all()) {
  const a = JSON.parse(p.asserted_json);
  // asserted rows get the pack rule; quoted rows an older line carried are added to asserted with the rule too
  const keys = new Set(a.map((x) => `${x.type}\u0000${x.key}`));
  for (const e of db.prepare("SELECT type, ref, key FROM evidence WHERE fp = ? AND type IN ('code','doc') AND quote IS NOT NULL").all(p.fp)) {
    if (!keys.has(`${e.type}\u0000${e.key}`)) { a.push({ type: e.type, key: e.key, ref: e.ref }); keys.add(`${e.type}\u0000${e.key}`); }
  }
  for (const x of a) {
    const o = labelOf(p.fp, x);
    const role = o ?? rules[p.lens]?.[x.type];
    if ((x.type === 'code' || x.type === 'doc') && role) { x.role = role; x.role_by = o ? 'judge' : 'pack'; labelled++; }
  }
  db.prepare('UPDATE proposals SET asserted_json = ? WHERE fp = ?').run(JSON.stringify(a), p.fp);
}
const run = String(runStart(db, { mode: 'full', headSha: head }).id);
const out = checkDeliveries(db, 'C:/t/ts', run);
const acc = db.prepare("SELECT COUNT(*) n FROM proposals WHERE status='accepted'").get().n;
console.log(JSON.stringify({ head, accepted: acc, labelled_rows: labelled, checked: out.checked, states: out.states, legacy_states: out.legacy_states,
  keep_only: out.keep_only?.length ?? 0, disagree: out.disagree?.length ?? 0 }, null, 1));
const byFp = Object.fromEntries(out.changes.map((c) => [c.fp, c]));
for (const c of out.changes) {
  const lens = db.prepare('SELECT lens, external_ref FROM proposals WHERE fp = ?').get(c.fp);
  const legacy = out.disagree?.find((d) => d.fp === c.fp)?.legacy ?? c.to;
  console.log([c.fp, lens.external_ref ?? '-', lens.lens, legacy, '->', c.to, `${c.found}/${c.total}`, c.keep_lost ? `keep_lost ${c.keep_lost}` : '', c.commits ? `commits ${c.commits.length}` : 'no commit', c.title.slice(0, 60)].join(' | '));
}
for (const k of out.keep_only ?? []) {
  const lens = db.prepare('SELECT lens, external_ref FROM proposals WHERE fp = ?').get(k.fp);
  console.log([k.fp, lens.external_ref ?? '-', lens.lens, 'keep-only', k.keep_lost ? `keep_lost ${k.keep_lost}` : '', k.title.slice(0, 60)].join(' | '));
}
