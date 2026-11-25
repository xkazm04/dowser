// C3 follow-up (2026-11-25): the same replay as replay.mjs, against this worktree's skill (C:/t/ta), with a count of
// rows that fell back to the pack default. Runs on a COPY of the store.
//   node replay2.mjs <copy of dowser.db> <head sha> [labels.json]
// labels: [fp, ref | '*', quote prefix | '', role]; the first match wins.
import { openStore, runStart } from 'file:///C:/t/ta/skill/scripts/lib/store.mjs';
import { checkDeliveries } from 'file:///C:/t/ta/skill/scripts/lib/delivery.mjs';
import { packRoles } from 'file:///C:/t/ta/skill/scripts/lib/memory.mjs';
import { readFileSync, existsSync } from 'node:fs';
const [dbFile, head, overridesFile] = process.argv.slice(2);
const db = openStore(dbFile);
const rules = packRoles();
const labels = overridesFile && existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, 'utf8')) : [];
const quoteOf = new Map(db.prepare("SELECT fp, type, key, quote FROM evidence WHERE quote IS NOT NULL").all().map((e) => [`${e.fp}|${e.type}|${e.key}`, e.quote]));
const labelOf = (fp, x) => labels.find(([f, ref, prefix]) => f === fp && (ref === '*' || ref === x.ref) && (!prefix || String(quoteOf.get(`${fp}|${x.type}|${x.key}`) ?? '').startsWith(prefix)))?.[3];
const by = { judge: 0, pack: 0, change: 0, keep: 0 };
for (const p of db.prepare("SELECT fp, lens, asserted_json FROM proposals WHERE status = 'accepted'").all()) {
  const a = JSON.parse(p.asserted_json);
  const keys = new Set(a.map((x) => `${x.type}\u0000${x.key}`));
  for (const e of db.prepare("SELECT type, ref, key FROM evidence WHERE fp = ? AND type IN ('code','doc') AND quote IS NOT NULL").all(p.fp)) {
    if (!keys.has(`${e.type}\u0000${e.key}`)) { a.push({ type: e.type, key: e.key, ref: e.ref }); keys.add(`${e.type}\u0000${e.key}`); }
  }
  for (const x of a) {
    if (x.type !== 'code' && x.type !== 'doc') continue;
    const o = labelOf(p.fp, x);
    const role = o ?? rules[p.lens]?.[x.type];
    delete x.role; delete x.role_by;
    if (role) { x.role = role; x.role_by = o ? 'judge' : 'pack'; by[x.role_by]++; by[role]++; }
  }
  db.prepare('UPDATE proposals SET asserted_json = ? WHERE fp = ?').run(JSON.stringify(a), p.fp);
}
const run = String(runStart(db, { mode: 'full', headSha: head }).id);
const out = checkDeliveries(db, 'C:/t/ta', run);
const acc = db.prepare("SELECT COUNT(*) n FROM proposals WHERE status='accepted'").get().n;
console.log(JSON.stringify({ head, accepted: acc, rows: by, checked: out.checked, states: out.states, legacy_states: out.legacy_states,
  keep_only: out.keep_only?.length ?? 0, disagree: out.disagree?.length ?? 0 }, null, 1));
for (const c of out.changes) {
  const lens = db.prepare('SELECT lens FROM proposals WHERE fp = ?').get(c.fp);
  const legacy = out.disagree?.find((d) => d.fp === c.fp)?.legacy ?? c.to;
  console.log([c.fp, lens.lens, legacy, '->', c.to, `${c.found}/${c.total}`, c.keep_lost ? `keep_lost ${c.keep_lost}` : '', c.title.slice(0, 60)].join(' | '));
}
for (const k of out.keep_only ?? []) {
  const lens = db.prepare('SELECT lens FROM proposals WHERE fp = ?').get(k.fp);
  console.log([k.fp, lens.lens, 'keep-only', k.keep_lost ? `keep_lost ${k.keep_lost}` : '', k.title.slice(0, 60)].join(' | '));
}
