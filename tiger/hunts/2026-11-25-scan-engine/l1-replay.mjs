// L1 verify: done-replay over the campaign store's accepted cards (a COPY, migrated to v10), labelled checks, repo at HEAD.
import { readFileSync } from 'node:fs';
import { openStore } from 'file:///C:/t/ts/skill/scripts/lib/store.mjs';
import { doneReplay } from 'file:///C:/t/ts/skill/scripts/lib/proof.mjs';
import { headSha } from 'file:///C:/t/ts/skill/scripts/lib/git.mjs';
const db = openStore('replay.db');
const labels = JSON.parse(readFileSync('labels.json', 'utf8'));
const r = doneReplay(db, 'C:/t/ts', { head: headSha('C:/t/ts'), labels });
console.log(JSON.stringify({ head: r.head.slice(0, 7), replayed: r.replayed, contract_hit: r.contract_hit, calibrated: r.calibrated, by_rating: r.by_rating, skipped: r.skipped }, null, 1));
for (const c of r.cards) console.log([c.ref, c.contract_hit ? 'HIT ' : 'miss', c.parent, '->', c.fix, JSON.stringify(c.before), '->', JSON.stringify(c.after)].join(' '));
