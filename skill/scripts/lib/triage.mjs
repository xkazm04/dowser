// @ts-check
// The pre-triage sheet and its one-line decisions (`triage sheet`, `triage apply`). Reads the store and moves cards
// through store.move only: the same compare-and-set, transition table, decider guard and append-only transitions as
// `move`. Data only; the wording the runner sees lives in SKILL.md and references/.
//
// Numbering: every card the run's verify allocated (band set, last_run_id = the run), in pretriage's for_person
// order (lens, score desc, fp): ranked cards for the person first, then the reserve, then the machine pre-triaged,
// then the cards a team rule held back at propose (`held`, lens then fp; never allocated). A `keep` on a held card
// is an overrule: one append-only rule_events row, and the card goes out with the next outbox. `rest keep` never
// overrules: only a keep the person names does.
// It does not depend on a card's current status, so a sheet's numbers still name the same cards after moves.
//
// apply's guarantee: (1) every line is validated (row number, verb, and the move path's own input rules, via
// moveProblem) before the first move - one bad line refuses the whole sheet (exit 2) and nothing moves; (2) the moves
// run inside ONE BEGIN IMMEDIATE transaction, so no other writer interleaves with the batch and an unexpected error
// rolls every move back; (3) a card whose status is no longer `verified` (decided elsewhere after the sheet was
// read) is refused by the CAS and reported with its current status, and the other lines still apply (exit 1).
import { DowserError, MoveRefused } from './model.mjs';
import { clean, move, moveProblem, now, tx } from './store.mjs';
import { replayShadow, similar } from './memory.mjs';
import { sliceOf, syncTrust } from './trust.mjs';

/** @import { Db, Row } from './store-core.mjs' */

const MACHINE = 'machine:dowser';
const FP_RE = /^[0-9a-f]{16}$/;

/**
 * The run's numbered cards, without lookalikes: `{n, row}` in sheet order, split into its three sections.
 * @param {Db} db
 * @param {string} runId
 */
function numbered(db, runId) {
  if (!db.prepare('SELECT 1 FROM runs WHERE id = ?').get(runId)) throw new DowserError(`run ${runId} does not exist`, 2, { error: 'not-found', run_id: runId });
  const all = /** @type {Row[]} */ (db.prepare(`SELECT fp, lens, category, title, score, effort_json, confidence, mvp, band, predicted_verdict,
      predicted_why, predicted_by, pretriaged_by, status FROM proposals WHERE last_run_id = ? AND band IS NOT NULL ORDER BY lens, score DESC, fp`).all(runId));
  const person = all.filter((r) => r.pretriaged_by !== MACHINE);
  const held = /** @type {Row[]} */ (db.prepare(`SELECT p.fp, p.lens, p.category, p.title, p.score, p.effort_json, p.confidence, p.status, p.held_by,
      p.band, p.predicted_verdict, p.predicted_by,
      EXISTS (SELECT 1 FROM rule_events re WHERE re.rule_id = p.held_by AND re.fp = p.fp AND re.kind = 'overrule') AS overruled
    FROM proposals p WHERE p.last_run_id = ? AND p.held_by IS NOT NULL AND p.band IS NULL AND p.status NOT IN ('candidate', 'dropped')
    ORDER BY p.lens, p.fp`).all(runId));
  const sections = {
    rows: person.filter((r) => r.band === 'ranked'),
    reserve: person.filter((r) => r.band !== 'ranked'),
    pretriaged: all.filter((r) => r.pretriaged_by === MACHINE),
    held,
  };
  let n = 0;
  /** @type {Map<number, Row>} */
  const byN = new Map();
  const out = /** @type {Record<keyof typeof sections, {n: number, row: Row}[]>} */ ({});
  for (const [k, list] of /** @type {[keyof typeof sections, Row[]][]} */ (Object.entries(sections))) {
    out[k] = list.map((row) => { n++; byN.set(n, row); return { n, row }; });
  }
  return { sections: out, byN };
}

/**
 * The nearest rejected or snoozed `similar` hit: the "looks like" fact of SKILL.md section 6, for the agent to judge.
 * @param {Db} db
 * @param {string} fp
 */
function lookalike(db, fp) {
  const hit = /** @type {Row[]} */ (similar(db, fp).similar).find((h) => h.status === 'rejected' || h.status === 'snoozed');
  return hit ? clean({ fp: hit.fp, title: hit.title, status: hit.status, decided_at: hit.decided_at, reason: hit.reason, lens: hit.lens }) : undefined;
}

/**
 * `triage sheet --run <id>` (read-only): `{run_id, rows, reserve, pretriaged, held?}`, each row
 * `{n, fp, lens, mvp?, title, score?, size, confidence, predicted_verdict?, predicted_why?, status, lookalike?}`; a held
 * row is `{n, fp, lens, title, status, held_by, overruled?}` (`held` omitted when the rules held nothing).
 * @param {Db} db
 * @param {string} runId
 * @returns {Row}
 */
export function triageSheet(db, runId) {
  const { sections } = numbered(db, runId);
  /** @param {{n: number, row: Row}} x */
  const row = ({ n, row: r }) => clean({
    n, fp: r.fp, lens: r.lens, mvp: r.mvp ? true : undefined, title: r.title, score: r.score ?? undefined,
    size: JSON.parse(String(r.effort_json)).size, confidence: r.confidence, predicted_verdict: r.predicted_verdict ?? undefined,
    predicted_why: r.predicted_why ?? undefined, status: r.status, lookalike: lookalike(db, String(r.fp)),
  });
  const held = sections.held.map(({ n, row: r }) => clean({ n, fp: r.fp, lens: r.lens, title: r.title, status: r.status, held_by: r.held_by, overruled: r.overruled ? true : undefined }));
  return { run_id: runId, rows: sections.rows.map(row), reserve: sections.reserve.map(row), pretriaged: sections.pretriaged.map(row), ...(held.length ? { held } : {}) };
}

/**
 * @typedef {{line: number, text: string, ns: number[], to?: 'rejected' | 'snoozed' | 'merged', reason?: string, note?: string,
 *   until?: string, into?: string, rest?: true}} Decision
 */

/** @param {string} s */
const unquote = (s) => s.replace(/^(["'])(.*)\1$/s, '$2');

/**
 * The entries of a decision line: split on `;` and newlines outside double quotes, so a quoted note keeps its `;`.
 * @param {string} text
 * @returns {string[]}
 */
export function splitEntries(text) {
  /** @type {string[]} */
  const out = [];
  let cur = '';
  let quoted = false;
  for (const ch of String(text)) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && (ch === ';' || ch === '\n')) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((e) => e.trim()).filter(Boolean);
}

/**
 * Parses a decision line: `;`- or newline-separated entries (a `;` inside a double-quoted note stays in it) `<n>[,<n>...] keep | reject <code> [note] | snooze
 * [YYYY-MM-DD] | merge <n | fp>`, and `rest keep`. Returns the entries and the problems (line, text, problem).
 * @param {string} text
 */
export function parseDecisions(text) {
  /** @type {Decision[]} */
  const out = [];
  /** @type {{line: number, text: string, problem: string}[]} */
  const problems = [];
  splitEntries(text).forEach((entry, i) => {
    const line = i + 1;
    const bad = (/** @type {string} */ problem) => problems.push({ line, text: entry, problem });
    const m = /^(\S+)\s*(\S*)\s*(.*)$/s.exec(entry);
    const [head, verb, args] = m ? [m[1], m[2], m[3].trim()] : ['', '', ''];
    if (head === 'rest') {
      if (verb !== 'keep' || args) return bad('rest only takes keep (rest keep)');
      out.push({ line, text: entry, ns: [], rest: true });
      return;
    }
    if (!/^\d+(,\d+)*$/.test(head)) return bad('starts with a card number (or rest)');
    const ns = head.split(',').map(Number);
    if (verb === 'keep') {
      if (args) return bad('keep takes nothing after it');
      out.push({ line, text: entry, ns });
    } else if (verb === 'reject') {
      const [code, ...note] = args.split(/\s+/);
      out.push({ line, text: entry, ns, to: 'rejected', reason: code || undefined, note: note.length ? unquote(note.join(' ')) : undefined });
    } else if (verb === 'snooze') {
      if (args.includes(' ')) return bad('snooze takes one date YYYY-MM-DD, or none');
      out.push({ line, text: entry, ns, to: 'snoozed', until: args || undefined });
    } else if (verb === 'merge') {
      if (args.includes(' ')) return bad('merge takes one card number or fp');
      out.push({ line, text: entry, ns, to: 'merged', into: args || undefined });
    } else bad(`${verb ? JSON.stringify(verb) : 'nothing'} after the number: each card is keep, reject, snooze or merge`);
  });
  return { decisions: out, problems };
}

/**
 * `triage apply --run <id> --by human:<name> --decisions '<line>' [--dry-run]` (guarantee in the header).
 * @param {Db} db
 * @param {string} runId
 * @param {{by: string, decisions: string, dryRun?: boolean, today?: string}} o
 * @returns {{code: number, out: Row}}
 */
export function applyDecisions(db, runId, { by, decisions, dryRun = false, today }) {
  if (!/^human:/.test(by)) throw new DowserError(`--by is the person who made these decisions, human:<name> (got ${JSON.stringify(by)})`, 2);
  const { byN } = numbered(db, runId);
  const parsed = parseDecisions(decisions);
  const problems = [...parsed.problems];
  /** @type {Map<number, number>} card number -> the line that decided it */
  const seen = new Map();
  /** @type {{n: number, fp: string, to: string, reason?: string, note?: string, until?: string, into?: string}[]} */
  const moves = [];
  /** @type {{n: number, fp: string, rule: string}[]} */
  const overrules = [];
  const exists = db.prepare('SELECT 1 FROM proposals WHERE fp = ?');
  for (const d of parsed.decisions) {
    const bad = (/** @type {string} */ problem) => problems.push({ line: d.line, text: d.text, problem });
    for (const n of d.ns) {
      const row = byN.get(n);
      if (!row) { bad(`no card numbered ${n} on this run's sheet (1-${byN.size})`); continue; }
      if (seen.has(n)) { bad(`card ${n} is decided twice (line ${seen.get(n)} and line ${d.line})`); continue; }
      seen.set(n, d.line);
      // a named keep of a card a rule held is the person overruling the rule (rest keep is not: it names no card)
      if (!d.to && row.held_by && !row.overruled) overrules.push({ n, fp: String(row.fp), rule: String(row.held_by) });
      if (!d.to) continue;
      const fp = String(row.fp);
      /** @type {string | undefined} */
      let into = d.into;
      if (into !== undefined && /^\d+$/.test(into)) {
        const target = byN.get(Number(into));
        if (!target) { bad(`merge target ${into} is not a card on this run's sheet`); continue; }
        into = String(target.fp);
      } else if (into !== undefined && (!FP_RE.test(into) || !exists.get(into))) { bad(`--into ${into} is not a known proposal`); continue; }
      const problem = moveProblem(fp, d.to, { by, reason: d.reason, note: d.note, into, until: d.until, today });
      if (problem) { bad(problem); continue; }
      moves.push(/** @type {any} */ (clean({ n, fp, to: d.to, reason: d.reason, note: d.note, until: d.until, into })));
    }
  }
  for (const m of moves) {
    const target = m.into && moves.find((x) => x.fp === m.into && x.to === 'merged');
    if (target) problems.push({ line: /** @type {number} */ (seen.get(m.n)), text: `${m.n} merge`, problem: `card ${target.n} is merged by this sheet too; merge into the card it goes to` });
  }
  if (problems.length) {
    problems.sort((a, b) => a.line - b.line);
    throw new DowserError(`nothing moved; ${problems.map((p) => `line ${p.line} (${p.text}): ${p.problem}`).join('; ')}`, 2, { error: 'bad-input', problems });
  }
  const kept = [...byN.keys()].filter((n) => !moves.some((m) => m.n === n));
  const status = db.prepare('SELECT status FROM proposals WHERE fp = ?');
  if (dryRun) {
    const current = (/** @type {string} */ fp) => String(/** @type {Row} */ (status.get(fp)).status);
    const wouldRefuse = moves.filter((m) => current(m.fp) !== 'verified').map((m) => ({ n: m.n, fp: m.fp, to: m.to, current: current(m.fp) }));
    const wouldApply = moves.filter((m) => current(m.fp) === 'verified');
    return { code: wouldRefuse.length ? 1 : 0, out: { run_id: runId, by, dry_run: true, would_apply: wouldApply, would_refuse: wouldRefuse, kept,
      ...(overrules.length ? { would_overrule: overrules } : {}) } };
  }
  /** @type {Row[]} */
  const applied = [];
  /** @type {Row[]} */
  const refused = [];
  const rest = parsed.decisions.some((d) => d.rest);
  // the lookalike each answered row showed (read before any move: the sheet the person answered)
  /** @type {Map<number, string>} */
  const lookalikes = new Map();
  for (const n of seen.keys()) {
    const look = lookalike(db, String(/** @type {Row} */ (byN.get(n)).fp));
    if (look?.fp) lookalikes.set(n, String(look.fp));
  }
  /** @type {number} */
  let marked = 0;
  tx(db, () => {
    const at = now();
    const ins = db.prepare("INSERT OR IGNORE INTO rule_events (rule_id, kind, fp, by, at, note) VALUES (?, 'overrule', ?, ?, ?, ?)");
    for (const o of overrules) ins.run(o.rule, o.fp, by, at, `kept on the sheet of ${runId}`);
    for (const m of moves) {
      try {
        const row = move(db, m.fp, m.to, { from: 'verified', by, reason: m.reason, note: m.note, into: m.into, until: m.until, runId, today });
        applied.push(/** @type {Row} */ (clean({ n: m.n, fp: m.fp, to: row.status, reason: row.reason, note: row.note, merged_into: row.merged_into, snooze_until: row.snooze_until })));
      } catch (e) {
        if (!(e instanceof MoveRefused)) throw e;
        refused.push({ n: m.n, fp: m.fp, to: m.to, current: e.current, message: e.message });
      }
    }
    // a person's call on a lookalike row is kept (S2): a reject or snooze says same work (duplicate-of the lookalike),
    // a keep the person named says different work (distinct-from); `rest keep` judges nothing
    const link = db.prepare('INSERT OR IGNORE INTO edges (from_fp, to_fp, kind, by, at, note) VALUES (?, ?, ?, ?, ?, ?)');
    for (const [n, look] of lookalikes) {
      const decided = applied.find((a) => a.n === n);
      const kind = decided ? (decided.to === 'rejected' || decided.to === 'snoozed' ? 'duplicate-of' : undefined) : seen.has(n) && !moves.some((m) => m.n === n) ? 'distinct-from' : undefined;
      if (kind) link.run(String(/** @type {Row} */ (byN.get(n)).fp), look, kind, by, at, `judged on the sheet of ${runId}`);
    }
    // every answer on the sheet is kept as a mark (a keep moves no status, so this is its only record): the moves that
    // applied, the keeps the person named, and the cards `rest keep` swept
    const seq = Number(/** @type {Row} */ (db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM transitions').get()).m);
    const MARK = /** @type {Record<string, string>} */ ({ rejected: 'reject', snoozed: 'snooze', merged: 'merge' });
    for (const a of applied) marked += markRow(db, { runId, n: Number(a.n), row: /** @type {Row} */ (byN.get(Number(a.n))), mark: MARK[String(a.to)], swept: false, by, at, seq });
    for (const n of byN.keys()) {
      if (moves.some((m) => m.n === n)) continue;
      const named = seen.has(n);
      if (!named && !rest) continue;
      // a keep answers for a card still open on the sheet; one decided meanwhile (here or in Jira) is not kept again
      if (String(/** @type {Row} */ (status.get(String(/** @type {Row} */ (byN.get(n)).fp))).status) !== 'verified') continue;
      marked += markRow(db, { runId, n, row: /** @type {Row} */ (byN.get(n)), mark: 'keep', swept: !named, by, at, seq });
    }
  });
  const events = syncTrust(db);
  // the person's same/distinct calls feed the shadow rule ledger now (L1), not only at the next `rules offer`
  const shadow = replayShadow(db);
  return { code: refused.length ? 1 : 0, out: { run_id: runId, by, applied, refused, kept, marks: marked, ...(shadow.length ? { shadow_rules: shadow } : {}), ...(overrules.length ? { overruled: overrules } : {}),
    ...(events.length ? { trust_events: events } : {}) } };
}

/**
 * Appends one sheet answer to triage_marks (append-only; a second identical answer on the same run adds nothing), the
 * card's slice, band and prediction frozen as they are now. Returns 1 when a row landed.
 * @param {Db} db
 * @param {{runId: string, n?: number, row: Row, mark: string, swept: boolean, by: string, at: string, seq: number}} m
 * @returns {number}
 */
export function markRow(db, { runId, n, row, mark, swept, by, at, seq }) {
  const judged = typeof row.predicted_verdict === 'string' && typeof row.predicted_by === 'string' && !row.predicted_by.endsWith(':memory') ? 1 : 0;
  const r = db.prepare(`INSERT OR IGNORE INTO triage_marks (run_id, fp, n, mark, swept, slice, band, predicted_verdict, judged, by, at, seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(runId, String(row.fp), n ?? null, mark, swept ? 1 : 0, sliceOf({ category: row.category, lens: String(row.lens) }),
    row.band ?? null, row.predicted_verdict ?? null, judged, by, at, seq);
  return Number(r.changes);
}

/**
 * A dialog move (`move` from verified by a person) kept as a sheet answer on the card's run, like `triage apply` does.
 * @param {Db} db
 * @param {string} fp
 * @param {string} to  rejected | snoozed | merged
 * @param {string} by
 */
export function markMove(db, fp, to, by) {
  const MARK = /** @type {Record<string, string>} */ ({ rejected: 'reject', snoozed: 'snooze', merged: 'merge' });
  if (!MARK[to] || !/^human:/.test(by)) return 0;
  const row = /** @type {Row | undefined} */ (db.prepare('SELECT fp, lens, category, band, predicted_verdict, predicted_by, last_run_id FROM proposals WHERE fp = ?').get(fp));
  if (!row) return 0;
  const seq = Number(/** @type {Row} */ (db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM transitions').get()).m);
  return markRow(db, { runId: String(row.last_run_id), row, mark: MARK[to], swept: false, by, at: now(), seq });
}
