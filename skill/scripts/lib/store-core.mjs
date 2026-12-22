// @ts-check
// The Dowser store's core: schema and connection. The DDL and its in-place MIGRATIONS, openStore (WAL, the DDL
// applied inside one BEGIN IMMEDIATE transaction that re-reads user_version), tx, clean, the time and run-id
// helpers, and the run lookups every other store module needs (getRun, lastDoneRun, requireRunning).
// It imports nothing from proposals.mjs or runs.mjs. lib/store.mjs is the facade; see its header for the rules.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  BANDS, CATEGORIES, CONFIDENCES, DowserError, EVIDENCE_TYPES, LENSES, MVP_RULES, REASONS, RUN_MODES, RUN_STATUSES, STATUSES, VERDICTS,
} from './model.mjs';

export const USER_VERSION = 14;
/**
 * A rule's states (lib/memory.mjs owns the logic): `offered` until a person decides it, then `accepted` or
 * `declined`; an accepted rule a person retires is `retired` (it binds no more); a `shadow` rule (L1) is a belief the
 * store is still testing against the person's calls: never shown, never binding, offered once its record earns it. Not a model.mjs enum (Forge keeps
 * rule states in its own types.mjs); the DDL's CHECK is built from it, and reconcileChecks widens an older file.
 */
export const RULE_STATES = /** @type {const} */ (['offered', 'accepted', 'declined', 'retired', 'shadow']);
/**
 * The proposal graph's edge kinds (lib/edges.mjs): `distinct-from` (S2) records a person's call that two lookalike
 * cards are different work, so neither is flagged again. The DDL's CHECK is built from it; an older file widens.
 */
export const EDGE_KINDS = /** @type {const} */ (['unblocks', 'duplicate-of', 'follow-up-of', 'conflicts-with', 'related', 'distinct-from']);
/**
 * What `rule_events` records: a person's keep of a card a rule held (`overrule`), a rule's retirement, and a rule's
 * ledger (L1): a confirmed re-wording of its seed (`support`) and a call against it (`counter`: the person judged a
 * lookalike different work, or accepted one).
 */
export const RULE_EVENT_KINDS = /** @type {const} */ (['overrule', 'retired', 'support', 'counter']);
/** The decider the store itself writes for machine moves (creation, resurfacing). */
export const SYSTEM_DECIDER = 'skill:dowser';

/**
 * The closed model.mjs enums the DDL turns into CHECK (<col> IN (...)) lists. One map, so the SQL can never be a
 * hand-typed copy that drifts from the model.
 * @typedef {{lenses: readonly string[], statuses: readonly string[], reasons: readonly string[], confidences: readonly string[],
 *   evidenceTypes: readonly string[], runModes: readonly string[], runStatuses: readonly string[], categories: readonly string[],
 *   bands: readonly string[], mvpRules: readonly string[], verdicts: readonly string[], ruleStates: readonly string[],
 *   ruleEventKinds: readonly string[], edgeKinds: readonly string[]}} Enums
 */
/** @type {Readonly<Enums>} */
export const ENUMS = Object.freeze({
  lenses: LENSES, statuses: STATUSES, reasons: REASONS, confidences: CONFIDENCES, evidenceTypes: EVIDENCE_TYPES, runModes: RUN_MODES,
  runStatuses: RUN_STATUSES, categories: CATEGORIES, bands: BANDS, mvpRules: MVP_RULES, verdicts: VERDICTS,
  ruleStates: RULE_STATES, ruleEventKinds: RULE_EVENT_KINDS, edgeKinds: EDGE_KINDS,
});
/** A SQL IN-list body: `'a','b'`. @param {readonly string[]} list */
const inList = (list) => list.map((v) => `'${v.replace(/'/g, "''")}'`).join(',');

/** The model-backed CHECKs per table: column -> ENUMS key. Order is the rebuild order. */
const CHECKED = /** @type {const} */ ([
  ['runs', { mode: 'runModes', status: 'runStatuses' }],
  ['proposals', { lens: 'lenses', confidence: 'confidences', status: 'statuses', reason: 'reasons', category: 'categories', band: 'bands',
    mvp_rule: 'mvpRules', predicted_verdict: 'verdicts' }],
  ['evidence', { type: 'evidenceTypes' }],
  ['rules', { state: 'ruleStates' }],
  ['rule_events', { kind: 'ruleEventKinds' }],
  ['edges', { kind: 'edgeKinds' }],
]);

/**
 * A DDL line of a column added to an existing table after v8: it starts with its comma and names its version
 * (`  , kind TEXT ... -- v11: ...`), so a test that builds an older file from the current DDL strips it whole.
 */
export const ADDED_COLUMN_LINE = /^[ \t]*,[^\n]*-- v\d+:[^\n]*\n/gm;

/** The proposals columns v6 added (scan-finding/1), in DDL order. */
export const V6_COLUMNS = Object.freeze(['impact', 'impact_why', 'risk', 'category', 'score', 'score_parts_json', 'band', 'mvp', 'mvp_rule',
  'mvp_why', 'predicted_verdict', 'predicted_why', 'predicted_by', 'pretriaged_by']);

/**
 * v6: per-slice trust (scan-finding/1 autonomy ladder; lib/trust.mjs owns the logic). trust_state is the current
 * level per slice and the transition id its agreement window starts after; trust_events is the append-only log of
 * every level change.
 */
const TRUST_DDL = `
CREATE TABLE IF NOT EXISTS trust_state (
  slice         TEXT PRIMARY KEY,
  level         INTEGER NOT NULL,
  window_after  INTEGER NOT NULL DEFAULT 0, -- transitions.id: decisions after it count (a demotion resets the window)
  changed_at    TEXT,
  reason        TEXT
);
CREATE TABLE IF NOT EXISTS trust_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  slice       TEXT NOT NULL,
  from_level  INTEGER NOT NULL,
  to_level    INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  agreement   REAL,
  n           INTEGER NOT NULL,
  item_id     TEXT
);
CREATE TRIGGER IF NOT EXISTS trust_events_no_update BEFORE UPDATE ON trust_events BEGIN SELECT RAISE(ABORT, 'trust_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trust_events_no_delete BEFORE DELETE ON trust_events BEGIN SELECT RAISE(ABORT, 'trust_events is append-only'); END;
`;

/**
 * v7: delivery truth from the code (lib/delivery.mjs). One row each time an accepted card's re-check CHANGES: its
 * quoted evidence at the scanned commit (present / partly / resolved) and the commits that named its issue or
 * inbox item. Append-only; the newest row per fp is the card's current delivery state.
 */
const DELIVERIES_DDL = `
CREATE TABLE IF NOT EXISTS deliveries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fp            TEXT NOT NULL REFERENCES proposals (fp),
  run_id        TEXT NOT NULL REFERENCES runs (id),
  head_sha      TEXT,
  state         TEXT NOT NULL CHECK (state IN ('present','partly','resolved')),
  found         INTEGER NOT NULL,
  total         INTEGER NOT NULL,
  commits_json  TEXT,
  checked_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS deliveries_fp ON deliveries (fp, id);
CREATE TRIGGER IF NOT EXISTS deliveries_no_update BEFORE UPDATE ON deliveries BEGIN SELECT RAISE(ABORT, 'deliveries is append-only'); END;
CREATE TRIGGER IF NOT EXISTS deliveries_no_delete BEFORE DELETE ON deliveries BEGIN SELECT RAISE(ABORT, 'deliveries is append-only'); END;
`;

/**
 * v9: evidence roles (lib/delivery.mjs). A delivery row's `found` / `total` count the card's must-change quotes (role
 * `change`, or no role); `keep_found` / `keep_total` its must-stay quotes (role `keep`), NULL when it has none.
 */
const DELIVERIES_KEEP_DDL = `
ALTER TABLE deliveries ADD COLUMN keep_found INTEGER;
ALTER TABLE deliveries ADD COLUMN keep_total INTEGER;
`;

/**
 * v10: done checks (lib/checks.mjs, lib/proof.mjs). `checks`: the literal checks a propose line carried, one row each;
 * `line_no` numbers a fingerprint's check sets (1, 2, ...) and the newest set is the asserted one, so a re-propose
 * corrects a check without rewriting a row. `claim_expiry`: one row each time a pushed, undecided card's checks all
 * turn green at a scanned commit (`expired` 1: what the card asks for is already done) or stop being so (0). Both
 * append-only; the newest claim_expiry row per fp is the card's flag. `refutations` (lib/refute.mjs, shadow mode): what a
 * fresh-context refuter said about a card's evidence, one row per verdict recorded by `refute`; it moves no band.
 */
const CHECKS_DDL = `
CREATE TABLE IF NOT EXISTS checks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  fp         TEXT NOT NULL REFERENCES proposals (fp),
  run_id     TEXT NOT NULL REFERENCES runs (id),
  line_no    INTEGER NOT NULL,
  idx        INTEGER NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('exists','count','agree')),
  spec_json  TEXT NOT NULL,
  added_at   TEXT NOT NULL,
  UNIQUE (fp, line_no, idx)
);
CREATE TRIGGER IF NOT EXISTS checks_no_update BEFORE UPDATE ON checks BEGIN SELECT RAISE(ABORT, 'checks is append-only'); END;
CREATE TRIGGER IF NOT EXISTS checks_no_delete BEFORE DELETE ON checks BEGIN SELECT RAISE(ABORT, 'checks is append-only'); END;
CREATE TABLE IF NOT EXISTS claim_expiry (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  fp         TEXT NOT NULL REFERENCES proposals (fp),
  run_id     TEXT NOT NULL REFERENCES runs (id),
  head_sha   TEXT NOT NULL,
  expired    INTEGER NOT NULL CHECK (expired IN (0, 1)),
  at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS claim_expiry_fp ON claim_expiry (fp, id);
CREATE TRIGGER IF NOT EXISTS claim_expiry_no_update BEFORE UPDATE ON claim_expiry BEGIN SELECT RAISE(ABORT, 'claim_expiry is append-only'); END;
CREATE TRIGGER IF NOT EXISTS claim_expiry_no_delete BEFORE DELETE ON claim_expiry BEGIN SELECT RAISE(ABORT, 'claim_expiry is append-only'); END;
CREATE TABLE IF NOT EXISTS refutations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  fp         TEXT NOT NULL REFERENCES proposals (fp),
  run_id     TEXT NOT NULL REFERENCES runs (id),
  verdict    TEXT NOT NULL CHECK (verdict IN ('stands','refuted','cannot-tell')),
  rows_json  TEXT NOT NULL,
  cite       TEXT,
  by         TEXT NOT NULL,
  model      TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS refutations_fp ON refutations (fp, id);
CREATE TRIGGER IF NOT EXISTS refutations_no_update BEFORE UPDATE ON refutations BEGIN SELECT RAISE(ABORT, 'refutations is append-only'); END;
CREATE TRIGGER IF NOT EXISTS refutations_no_delete BEFORE DELETE ON refutations BEGIN SELECT RAISE(ABORT, 'refutations is append-only'); END;
`;

/**
 * v8: the proposal relationship graph (lib/edges.mjs). A typed edge between two cards of this store; append-only, one
 * row per (from, to, kind). `unblocks` feeds the run's allocation (budget.mjs lifts a prerequisite of a ranked card).
 */
const edgesDDL = (/** @type {Enums} */ e) => `
CREATE TABLE IF NOT EXISTS edges (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  from_fp   TEXT NOT NULL REFERENCES proposals (fp),
  to_fp     TEXT NOT NULL REFERENCES proposals (fp),
  kind      TEXT NOT NULL CHECK (kind IN (${inList(e.edgeKinds)})),
  by        TEXT NOT NULL,
  at        TEXT NOT NULL,
  note      TEXT,
  UNIQUE (from_fp, to_fp, kind)
);
CREATE INDEX IF NOT EXISTS edges_to ON edges (to_fp, kind);
CREATE TRIGGER IF NOT EXISTS edges_no_update BEFORE UPDATE ON edges BEGIN SELECT RAISE(ABORT, 'edges is append-only'); END;
CREATE TRIGGER IF NOT EXISTS edges_no_delete BEFORE DELETE ON edges BEGIN SELECT RAISE(ABORT, 'edges is append-only'); END;
`;

/**
 * v12: what people did with a rule's hold (lib/memory.mjs). Append-only, one row per (rule, card, kind): a replay
 * adds nothing. rule_id is a rules.id or `exclude:<line>` (a direction exclude), so it has no foreign key.
 * @param {Enums} e
 */
const ruleEventsDDL = (e) => `
CREATE TABLE IF NOT EXISTS rule_events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id  TEXT NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN (${inList(e.ruleEventKinds)})),
  fp       TEXT NOT NULL DEFAULT '',
  by       TEXT NOT NULL,
  at       TEXT NOT NULL,
  note     TEXT,
  UNIQUE (rule_id, fp, kind)
);
CREATE INDEX IF NOT EXISTS rule_events_rule ON rule_events (rule_id, kind);
CREATE TRIGGER IF NOT EXISTS rule_events_no_update BEFORE UPDATE ON rule_events BEGIN SELECT RAISE(ABORT, 'rule_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS rule_events_no_delete BEFORE DELETE ON rule_events BEGIN SELECT RAISE(ABORT, 'rule_events is append-only'); END;
`;

/**
 * v13: every sheet answer, kept (lib/triage.mjs writes, lib/trust.mjs reads). One row per numbered card a person
 * answered on a run's sheet: keep, reject, snooze or merge, `swept` for a card `rest keep` kept, with the card's slice,
 * band and prediction frozen as they were (and `judged` = the prediction was the lens judge's own). A keep moves no
 * status, so this is the only record of it. `seq` = the newest transitions.id when the mark was written: marks and
 * verdicts order on one axis (trust's window). Append-only; one row per (run, card, mark).
 */
const TRIAGE_MARKS_DDL = `
CREATE TABLE IF NOT EXISTS triage_marks (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id             TEXT NOT NULL,
  fp                 TEXT NOT NULL REFERENCES proposals (fp),
  n                  INTEGER,
  mark               TEXT NOT NULL CHECK (mark IN ('keep','reject','snooze','merge')),
  swept              INTEGER NOT NULL DEFAULT 0,
  slice              TEXT NOT NULL,
  band               TEXT,
  predicted_verdict  TEXT,
  judged             INTEGER NOT NULL DEFAULT 0,
  by                 TEXT NOT NULL,
  at                 TEXT NOT NULL,
  seq                INTEGER NOT NULL,
  UNIQUE (run_id, fp, mark)
);
CREATE INDEX IF NOT EXISTS triage_marks_slice ON triage_marks (slice, id);
CREATE TRIGGER IF NOT EXISTS triage_marks_no_update BEFORE UPDATE ON triage_marks BEGIN SELECT RAISE(ABORT, 'triage_marks is append-only'); END;
CREATE TRIGGER IF NOT EXISTS triage_marks_no_delete BEFORE DELETE ON triage_marks BEGIN SELECT RAISE(ABORT, 'triage_marks is append-only'); END;
`;

/**
 * v14: what became of an accepted card in Jira (lib/reflect.mjs, `dowser_reflect_sync` `fates`): `abandoned` (closed
 * as Won't Do, Duplicate, Obsolete and the like, or deleted) or `recurred` (delivered, and a later scan found it again),
 * with the Jira status or resolution. Append-only; unique (fp, at) makes a replayed sync a no-op. A fate never moves a
 * status or trust; a person's outcome rating outranks it. No FK on fp: a fate may name a card this store never held.
 */
const FATES_DDL = `
CREATE TABLE IF NOT EXISTS fates (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  fp      TEXT NOT NULL,
  ref     TEXT NOT NULL,
  fate    TEXT NOT NULL CHECK (fate IN ('abandoned','recurred')),
  status  TEXT,
  at      TEXT NOT NULL,
  UNIQUE (fp, at)
);
CREATE INDEX IF NOT EXISTS fates_fp ON fates (fp, id);
CREATE TRIGGER IF NOT EXISTS fates_no_update BEFORE UPDATE ON fates BEGIN SELECT RAISE(ABORT, 'fates is append-only'); END;
CREATE TRIGGER IF NOT EXISTS fates_no_delete BEFORE DELETE ON fates BEGIN SELECT RAISE(ABORT, 'fates is append-only'); END;
`;

/**
 * The DDL a fresh store gets, its model-backed CHECK lists built from `e` (default ENUMS, so a fresh store can never
 * disagree with model.mjs). `rules.state` and `outcomes.rating` are not model enums and stay literal.
 * @param {Enums} [e]
 * @returns {string}
 */
export function buildDDL(e = ENUMS) {
  return `
PRAGMA user_version = ${USER_VERSION};

CREATE TABLE IF NOT EXISTS runs (
  id           TEXT PRIMARY KEY,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  head_sha     TEXT,
  base_sha     TEXT,
  mode         TEXT NOT NULL CHECK (mode IN (${inList(e.runModes)})),
  focus        TEXT,
  harness      TEXT,
  model        TEXT,
  status       TEXT NOT NULL DEFAULT 'running' CHECK (status IN (${inList(e.runStatuses)})),
  lenses_json  TEXT
);
CREATE INDEX IF NOT EXISTS runs_status_finished ON runs (status, finished_at);

CREATE TABLE IF NOT EXISTS proposals (
  fp                  TEXT PRIMARY KEY,
  lens                TEXT NOT NULL CHECK (lens IN (${inList(e.lenses)})),
  kind                TEXT NOT NULL,
  topic               TEXT NOT NULL,
  anchors_json        TEXT NOT NULL,
  title               TEXT NOT NULL,
  rationale           TEXT NOT NULL,
  body                TEXT NOT NULL,
  effort_json         TEXT NOT NULL,
  confidence          TEXT NOT NULL CHECK (confidence IN (${inList(e.confidences)})),
  confidence_why      TEXT NOT NULL,
  doc_impact_json     TEXT,
  delivery_risk_json  TEXT,
  provenance_json     TEXT NOT NULL,
  asserted_json       TEXT NOT NULL DEFAULT '[]', -- [{type, key, ref, line?}] the newest propose line carried: what verify checks
  status              TEXT NOT NULL CHECK (status IN (${inList(e.statuses)})),
  reason              TEXT CHECK (reason IN (${inList(e.reasons)})),
  note                TEXT,
  merged_into         TEXT REFERENCES proposals (fp),
  external_ref        TEXT,
  external_url        TEXT,
  issue_ref           TEXT, -- v2: the Jira issue an accepted verdict created (forge-mcp-2), else NULL
  issue_url           TEXT, -- v2: a link to that issue
  artifacts_json      TEXT, -- v4: the card's supporting views (model.mjs ARTIFACT_KINDS), else NULL
  snooze_until        TEXT, -- v5: YYYY-MM-DD a snoozed item wakes on (run start); NULL = no date, and NULL once it leaves snoozed
  impact              INTEGER, -- v6 (scan-finding/1): 1-10 as the judge set it; NULL = not judged (the card is unscored)
  impact_why          TEXT,
  risk                INTEGER, -- v6: 1-10 risk of making the change (judge's, else from delivery_risk.blast); NULL = unknown
  category            TEXT CHECK (category IN (${inList(e.categories)})),
  score               REAL,    -- v6: scan-score/1, computed by propose; NULL = unscored, never 0
  score_parts_json    TEXT,
  band                TEXT CHECK (band IN (${inList(e.bands)})), -- v6: the slot allocation of the card's last verify
  mvp                 INTEGER, -- v6: 1 on each lens's top card of that allocation, else NULL
  mvp_rule            TEXT CHECK (mvp_rule IN (${inList(e.mvpRules)})),
  mvp_why             TEXT,
  predicted_verdict   TEXT CHECK (predicted_verdict IN (${inList(e.verdicts)})),
  predicted_why       TEXT,
  predicted_by        TEXT,
  pretriaged_by       TEXT,    -- v6: machine:dowser when an L1 slice skipped the person's pre-triage (pretriage)
  decided_by          TEXT,
  decided_at          TEXT,
  first_run_id        TEXT NOT NULL REFERENCES runs (id),
  last_run_id         TEXT NOT NULL REFERENCES runs (id),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
  , held_by           TEXT -- v12: the rule (or exclude:<line> of the team's direction) that held the card at propose; NULL = not held
);
CREATE UNIQUE INDEX IF NOT EXISTS proposals_external_ref ON proposals (external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS proposals_lens_status ON proposals (lens, status);
CREATE INDEX IF NOT EXISTS proposals_last_run ON proposals (last_run_id, status);

-- append-only. key = the evidence identity: code/doc '<path>' + newline + '<whitespace-normalized quote>' (the
-- line is only a hint, kept in column line, so a line shift is not new evidence); every other type the trimmed
-- ref. One row per (fp, type, key), written the first time the key is seen. "New evidence" means a new key.
CREATE TABLE IF NOT EXISTS evidence (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  fp        TEXT NOT NULL REFERENCES proposals (fp),
  run_id    TEXT NOT NULL REFERENCES runs (id),
  type      TEXT NOT NULL CHECK (type IN (${inList(e.evidenceTypes)})),
  ref       TEXT NOT NULL,
  key       TEXT NOT NULL,
  path      TEXT,
  line      INTEGER,
  quote     TEXT,
  url       TEXT,
  added_at  TEXT NOT NULL,
  UNIQUE (fp, type, key)
);
CREATE TRIGGER IF NOT EXISTS evidence_no_update BEFORE UPDATE ON evidence BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;
CREATE TRIGGER IF NOT EXISTS evidence_no_delete BEFORE DELETE ON evidence BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;

-- append-only. evidence_seq = max(evidence.id) of the fp when the move happened: the evidence snapshot the
-- resurfacing rule compares against ("refs at rejection time").
CREATE TABLE IF NOT EXISTS transitions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fp            TEXT NOT NULL REFERENCES proposals (fp),
  from_status   TEXT,
  to_status     TEXT NOT NULL,
  by            TEXT NOT NULL,
  at            TEXT NOT NULL,
  reason        TEXT,
  note          TEXT,
  run_id        TEXT,
  evidence_seq  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS transitions_fp ON transitions (fp, id);
CREATE TRIGGER IF NOT EXISTS transitions_no_update BEFORE UPDATE ON transitions BEGIN SELECT RAISE(ABORT, 'transitions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS transitions_no_delete BEFORE DELETE ON transitions BEGIN SELECT RAISE(ABORT, 'transitions is append-only'); END;

-- WP2 (memory) owns the logic
CREATE TABLE IF NOT EXISTS rules (
  id            TEXT PRIMARY KEY,
  lens          TEXT NOT NULL,
  text          TEXT NOT NULL,
  cluster_json  TEXT,
  state         TEXT NOT NULL CHECK (state IN (${inList(e.ruleStates)})),
  offered_at    TEXT NOT NULL,
  decided_at    TEXT
  -- columns added after v8 lead with their comma and carry their version, one per line (ADDED_COLUMN_LINE)
  , kind        TEXT NOT NULL DEFAULT 'exclude' -- v11: exclude | later | focus (memory.mjs RULE_KINDS)
  , until       TEXT -- v11: YYYY-MM-DD a later rule stops holding on; NULL otherwise
  , match_json  TEXT -- v12: {lens, tokens}: the cards the rule holds (every token among a card's topic tokens)
);

-- WP4 (sync) owns the logic
CREATE TABLE IF NOT EXISTS sources_cache (
  run_id      TEXT NOT NULL,
  type        TEXT NOT NULL,
  ref         TEXT NOT NULL,
  title       TEXT,
  url         TEXT,
  body        TEXT,
  fetched_at  TEXT NOT NULL,
  PRIMARY KEY (run_id, type, ref)
);
CREATE TABLE IF NOT EXISTS sync_state (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

-- v3: what a person said about an accepted item once it was built (dowser_reflect_sync). Append-only; unique
-- (fp, recorded_at) makes a replayed sync a no-op. No FK on fp: an outcome may name an item this store never saw.
CREATE TABLE IF NOT EXISTS outcomes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fp           TEXT NOT NULL,
  ref          TEXT NOT NULL,
  rating       TEXT NOT NULL CHECK (rating IN ('right','partly','wrong')),
  note         TEXT,
  issue_ref    TEXT NOT NULL,
  decided_by   TEXT NOT NULL,
  recorded_at  TEXT NOT NULL,
  UNIQUE (fp, recorded_at)
);
CREATE INDEX IF NOT EXISTS outcomes_fp ON outcomes (fp, id);
CREATE TRIGGER IF NOT EXISTS outcomes_no_update BEFORE UPDATE ON outcomes BEGIN SELECT RAISE(ABORT, 'outcomes is append-only'); END;
CREATE TRIGGER IF NOT EXISTS outcomes_no_delete BEFORE DELETE ON outcomes BEGIN SELECT RAISE(ABORT, 'outcomes is append-only'); END;
${TRUST_DDL}
${DELIVERIES_DDL}
${DELIVERIES_KEEP_DDL}
${edgesDDL(e)}
${CHECKS_DDL}
${ruleEventsDDL(e)}
${TRIAGE_MARKS_DDL}
${FATES_DDL}`;
}

export const DDL = buildDDL();

/**
 * In-place upgrades, keyed by the version they start from. Each runs inside openStore's BEGIN IMMEDIATE after
 * user_version was re-read, and ends by setting the next version. Columns are only ever added (no rewrite); a
 * CHECK list that grew is widened after them, by reconcileChecks's table rebuild, without a version bump.
 * @param {Enums} [e]
 * @returns {Record<number, string>}
 */
export function buildMigrations(e = ENUMS) {
  return {
  1: `
ALTER TABLE proposals ADD COLUMN issue_ref TEXT;
ALTER TABLE proposals ADD COLUMN issue_url TEXT;
PRAGMA user_version = 2;
`,
  2: `
-- v3: what a person said about an accepted item once it was built (dowser_reflect_sync). Append-only; unique
-- (fp, recorded_at) makes a replayed sync a no-op. No FK on fp: an outcome may name an item this store never saw.
CREATE TABLE IF NOT EXISTS outcomes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fp           TEXT NOT NULL,
  ref          TEXT NOT NULL,
  rating       TEXT NOT NULL CHECK (rating IN ('right','partly','wrong')),
  note         TEXT,
  issue_ref    TEXT NOT NULL,
  decided_by   TEXT NOT NULL,
  recorded_at  TEXT NOT NULL,
  UNIQUE (fp, recorded_at)
);
CREATE INDEX IF NOT EXISTS outcomes_fp ON outcomes (fp, id);
CREATE TRIGGER IF NOT EXISTS outcomes_no_update BEFORE UPDATE ON outcomes BEGIN SELECT RAISE(ABORT, 'outcomes is append-only'); END;
CREATE TRIGGER IF NOT EXISTS outcomes_no_delete BEFORE DELETE ON outcomes BEGIN SELECT RAISE(ABORT, 'outcomes is append-only'); END;
PRAGMA user_version = 3;
`,
  3: `
-- v4: supporting views (tables, flows, before/after, matrices) a card may carry.
ALTER TABLE proposals ADD COLUMN artifacts_json TEXT;
PRAGMA user_version = 4;
`,
  4: `
-- v5: an optional date a snoozed item wakes on (move --to snoozed --until YYYY-MM-DD).
ALTER TABLE proposals ADD COLUMN snooze_until TEXT;
PRAGMA user_version = 5;
`,
  5: `
-- v6: the scan-finding/1 fields (docs/contracts/scan-finding-1.md) and per-slice trust. Rows from v5 keep NULL in
-- every new column: unscored, unallocated, no prediction - never 0.
ALTER TABLE proposals ADD COLUMN impact INTEGER;
ALTER TABLE proposals ADD COLUMN impact_why TEXT;
ALTER TABLE proposals ADD COLUMN risk INTEGER;
ALTER TABLE proposals ADD COLUMN category TEXT CHECK (category IN (${inList(e.categories)}));
ALTER TABLE proposals ADD COLUMN score REAL;
ALTER TABLE proposals ADD COLUMN score_parts_json TEXT;
ALTER TABLE proposals ADD COLUMN band TEXT CHECK (band IN (${inList(e.bands)}));
ALTER TABLE proposals ADD COLUMN mvp INTEGER;
ALTER TABLE proposals ADD COLUMN mvp_rule TEXT CHECK (mvp_rule IN (${inList(e.mvpRules)}));
ALTER TABLE proposals ADD COLUMN mvp_why TEXT;
ALTER TABLE proposals ADD COLUMN predicted_verdict TEXT CHECK (predicted_verdict IN (${inList(e.verdicts)}));
ALTER TABLE proposals ADD COLUMN predicted_why TEXT;
ALTER TABLE proposals ADD COLUMN predicted_by TEXT;
ALTER TABLE proposals ADD COLUMN pretriaged_by TEXT;
${TRUST_DDL}
PRAGMA user_version = 6;
`,
  6: `
-- v7: delivery truth from the code (lib/delivery.mjs).
${DELIVERIES_DDL}
PRAGMA user_version = 7;
`,
  7: `
-- v8: the proposal relationship graph (lib/edges.mjs).
${edgesDDL(e)}
PRAGMA user_version = 8;
`,
  8: `
-- v9: evidence roles: a delivery's must-stay quote counts (lib/delivery.mjs).
${DELIVERIES_KEEP_DDL}
PRAGMA user_version = 9;
`,
  9: `
-- v10: done checks, the claim-expired flag and shadow refutations (lib/checks.mjs, lib/proof.mjs, lib/refute.mjs).
${CHECKS_DDL}
PRAGMA user_version = 10;
`,
  10: `
-- v11: steering offers from every verdict kind (memory.mjs offerRules). A rule's kind: exclude (every rule before v11
-- was one: "do not propose <lens> items about <token>"), later (hold until a date, then it expires on its own) or
-- focus; until = the date a later rule stops holding on.
ALTER TABLE rules ADD COLUMN kind TEXT NOT NULL DEFAULT 'exclude';
ALTER TABLE rules ADD COLUMN until TEXT;
PRAGMA user_version = 11;
`,
  11: `
-- v12: accepted rules and team excludes bind in the store (proposals.mjs propose, memory.mjs). The card's hold, the
-- rule's predicate, and the append-only log of overrules and retirements. rules.state gains 'retired' through the
-- CHECK widening that runs after every open (reconcileChecks), not here.
ALTER TABLE proposals ADD COLUMN held_by TEXT;
ALTER TABLE rules ADD COLUMN match_json TEXT;
${ruleEventsDDL(e)}
PRAGMA user_version = 12;
`,
  12: `
-- v13: every sheet answer kept, a keep included (lib/triage.mjs), so trust grades L1 on what it automates.
${TRIAGE_MARKS_DDL}
PRAGMA user_version = 13;
`,
  13: `
-- v14: the Jira fate of accepted cards (abandoned, recurred), returned by dowser_reflect_sync (lib/reflect.mjs).
${FATES_DDL}
PRAGMA user_version = 14;
`,
  };
}

export const MIGRATIONS = buildMigrations();

/**
 * @typedef {import('node:sqlite').DatabaseSync} Db
 * @typedef {Record<string, any>} Row
 * @typedef {import('./model.mjs').Candidate} Candidate
 * @typedef {import('./model.mjs').Proposal} Proposal
 * @typedef {{refs: number, types: string[]}} EvidenceSnapshot
 * @typedef {'created' | 'held' | 'evidence-grew' | 'suppressed' | 'duplicate'} ProposeOutcome
 * @typedef {{result: ProposeOutcome | `invalid:${string}`, fp?: string, added?: number, resurfaced?: {from: string, rule: string}, status?: string, note?: string, warning?: 'no-predicted-verdict', roles_defaulted?: number, clamped?: {category: {asked: string, stored: string}}, held_by?: string, flagged_by?: string, near_held?: string[]}} ProposeResult
 * @typedef {{state: 'ran'|'skipped'|'partial', reason?: string, emitted?: number, verified?: number, dropped?: number, truncated?: number,
 *   ranked?: number, reserve?: number, reserve_titles?: string[], held?: {n: number, by: {id: string, n: number, about: string}[]},
 *   known_work?: {emitted: number, suppressed: number, near_held: number, judged_same: number, judged_distinct: number, unjudged: number}}} LensRecord
 *   ranked / reserve / reserve_titles are the store's slot allocation, and held what the team's rules held back at
 *   propose (run finish writes them; the agent does not).
 */

export const now = () => new Date().toISOString();
const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
/** The local calendar date `YYYY-MM-DD`: snooze dates are the runner's days, not UTC days. */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** A run id: `r-YYYYMMDDHHMMSS-xxxx` (UTC). */
export const newRunId = (d = new Date()) =>
  `r-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-${randomBytes(2).toString('hex')}`;

/**
 * The row without NULL/undefined columns: absent is omitted, never null.
 * @param {Row | undefined} row
 * @returns {Row | undefined}
 */
export function clean(row) {
  if (!row) return row;
  /** @type {Row} */
  const out = {};
  for (const [k, v] of Object.entries(row)) if (v !== null && v !== undefined) out[k] = v;
  return out;
}

/** @param {unknown} v @returns {import('node:sqlite').SQLInputValue} */
export const sql = (v) => (v === undefined ? null : /** @type {import('node:sqlite').SQLInputValue} */ (v));

/**
 * Opens (and on first use creates) the store at `path`: WAL, busy timeout, the DDL in one BEGIN IMMEDIATE
 * transaction that re-reads user_version. An older known version (1 through USER_VERSION - 1) is upgraded in place, one step at a time, inside that same
 * transaction (MIGRATIONS); a file with any other version is refused. Then reconcileChecks widens any stored CHECK
 * list the model grew (a table rebuild, user_version unchanged). Any failure is a DowserError with exit 3 (store
 * unavailable).
 * @param {string} path
 * @param {OpenOptions} [opts]
 * @returns {Db}
 */
export function openStore(path, opts = {}) {
  const enums = { ...ENUMS, ...opts.enums };
  /** @type {Db | undefined} */
  let db;
  try {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    db = new DatabaseSync(path);
    db.exec('PRAGMA busy_timeout = 5000');
    for (let i = 0; ; i++) {
      try { db.exec('PRAGMA journal_mode = WAL'); break; } catch (e) {
        if (/** @type {any} */ (e).errcode !== 5 || i >= 100) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + Math.random() * 30);
      }
    }
    db.exec('PRAGMA foreign_keys = ON');
    const before = version(db);
    if (before === 0 || (before < USER_VERSION && MIGRATIONS[before] !== undefined)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        // re-read under the write lock: another process may have created or upgraded the file meanwhile
        let v = version(db);
        if (v === 0) db.exec(buildDDL(enums));
        const migrations = buildMigrations(enums);
        while ((v = version(db)) < USER_VERSION && migrations[v] !== undefined) db.exec(migrations[v]);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    const v = version(db);
    if (v !== USER_VERSION) throw new Error(`${path} has user_version ${v}; this Dowser knows ${USER_VERSION}`);
    reconcileChecks(db, enums, opts.hooks);
    return db;
  } catch (e) {
    try { db?.close(); } catch { /* already closed */ }
    if (e instanceof DowserError) throw e;
    throw new DowserError(`store unavailable: ${/** @type {Error} */ (e).message}`, 3);
  }
}

/**
 * @typedef {{enums?: Partial<Enums>, hooks?: {afterCopy?: (db: Db, table: string) => void}}} OpenOptions
 *   enums overrides model lists (tests: a lens the model does not ship yet); hooks.afterCopy is a test seam that
 *   runs inside the rebuild transaction after a table's rows were copied (a throw there must roll everything back).
 * @typedef {{table: string, sql: string, widen: {col: string, list: readonly string[]}[]}} RebuildPlan
 */

/** The CHECK (<col> IN (...)) lists of a stored CREATE TABLE, by column. @param {string} sql */
function storedChecks(sql) {
  /** @type {Map<string, string[]>} */
  const out = new Map();
  for (const m of sql.matchAll(/CHECK \((\w+) IN \(([^)]*)\)\)/g)) out.set(m[1], [...m[2].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'")));
  return out;
}

/**
 * Which tables need a wider CHECK. Throws DowserError 3 when a stored row holds a value the model's list lacks
 * (widening may never lose a row, and narrowing is refused). Read-only.
 * @param {Db} db
 * @param {Enums} enums
 * @returns {RebuildPlan[]}
 */
function checkPlan(db, enums) {
  /** @type {RebuildPlan[]} */
  const plans = [];
  for (const [table, cols] of CHECKED) {
    const row = /** @type {Row | undefined} */ (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
    if (!row) continue;
    const stored = storedChecks(String(row.sql));
    /** @type {RebuildPlan['widen']} */
    const widen = [];
    for (const [col, key] of Object.entries(cols)) {
      const have = stored.get(col);
      const want = enums[/** @type {keyof Enums} */ (key)];
      if (!have) continue;
      if (have.some((x) => !want.includes(x))) {
        const bad = /** @type {Row[]} */ (db.prepare(`SELECT DISTINCT ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL AND ${col} NOT IN (${inList(want)}) ORDER BY 1`).all());
        if (bad.length) {
          throw new DowserError(`store unavailable: ${table}.${col} holds ${col} ${bad.map((b) => b.v).join(', ')}, which this Dowser does not know; `
            + 'refusing to rebuild (a newer Dowser wrote it)', 3);
        }
      }
      if (want.some((x) => !have.includes(x))) widen.push({ col, list: want });
    }
    if (widen.length) plans.push({ table, sql: String(row.sql), widen });
  }
  return plans;
}

/**
 * Widens every stored CHECK list the model grew, by the table-rebuild pattern (registry technique
 * migrations/transactional-ddl): foreign keys off OUTSIDE the transaction (the pragma is a no-op inside one),
 * BEGIN IMMEDIATE, the plan re-read under the lock, then per table: dependents read from sqlite_master, CREATE at the
 * target shape under a temp name, copy every column, DROP, RENAME, dependents recreated, the AUTOINCREMENT high-water
 * kept; PRAGMA foreign_key_check must be empty before COMMIT; foreign keys back on whatever happened. Columns do not
 * change, so user_version stays. A store whose lists already match does nothing (one sqlite_master read per table).
 * @param {Db} db
 * @param {Enums} enums
 * @param {OpenOptions['hooks']} [hooks]
 */
function reconcileChecks(db, enums, hooks = {}) {
  if (!checkPlan(db, enums).length) return;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const plan of checkPlan(db, enums)) rebuild(db, plan, hooks);
      const orphans = /** @type {Row[]} */ (db.prepare('PRAGMA foreign_key_check').all());
      if (orphans.length) throw new Error(`table rebuild left ${orphans.length} foreign key violation(s), first in ${orphans[0].table}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  if (Number(/** @type {Row} */ (db.prepare('PRAGMA foreign_keys').get()).foreign_keys) !== 1) throw new Error('foreign keys did not turn back on');
}

/**
 * One table's rebuild, inside reconcileChecks's transaction.
 * @param {Db} db
 * @param {RebuildPlan} plan
 * @param {NonNullable<OpenOptions['hooks']>} hooks
 */
function rebuild(db, { table, sql, widen }, hooks) {
  const temp = `${table}__dowser_rebuild`;
  let target = sql.replace(/^CREATE TABLE\s+(?:"[^"]+"|\w+)/, `CREATE TABLE "${temp}"`);
  if (target === sql) throw new Error(`cannot read the CREATE TABLE of ${table}`);
  for (const { col, list } of widen) target = target.replace(new RegExp(`CHECK \\(${col} IN \\([^)]*\\)\\)`), `CHECK (${col} IN (${inList(list)}))`);
  const dependents = /** @type {Row[]} */ (db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name").all(table));
  const seq = /** @type {Row | undefined} */ (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get())
    ? /** @type {Row | undefined} */ (db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table)) : undefined;
  const cols = /** @type {Row[]} */ (db.prepare(`PRAGMA table_info("${table}")`).all()).map((c) => `"${c.name}"`).join(', ');
  const count = (/** @type {string} */ t) => Number(/** @type {Row} */ (db.prepare(`SELECT count(*) AS n FROM "${t}"`).get()).n);
  db.exec(target);
  db.exec(`INSERT INTO "${temp}" (${cols}) SELECT ${cols} FROM "${table}"`);
  if (count(temp) !== count(table)) throw new Error(`table rebuild of ${table} copied a different row count`);
  hooks.afterCopy?.(db, table);
  db.exec(`DROP TABLE "${table}"`);
  db.exec(`ALTER TABLE "${temp}" RENAME TO "${table}"`);
  for (const d of dependents) db.exec(String(d.sql));
  if (seq) db.prepare('UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?').run(seq.seq, table);
}

/** @param {Db} db @returns {number} */
const version = (db) => Number(/** @type {Row} */ (db.prepare('PRAGMA user_version').get()).user_version);

/** @type {WeakSet<Db>} */
const inTx = new WeakSet();
/**
 * Runs `fn` in one BEGIN IMMEDIATE transaction (re-entrant: a nested call joins the outer one).
 * @template T
 * @param {Db} db
 * @param {() => T} fn
 * @returns {T}
 */
export function tx(db, fn) {
  if (inTx.has(db)) return fn();
  db.exec('BEGIN IMMEDIATE');
  inTx.add(db);
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    inTx.delete(db);
  }
}

// ------------------------------------------------------------------------------------------------ runs

/**
 * A run row as JSON (lenses parsed), or undefined.
 * @param {Db} db
 * @param {string} id
 * @returns {Row | undefined}
 */
export function getRun(db, id) {
  const r = clean(/** @type {Row | undefined} */ (db.prepare('SELECT * FROM runs WHERE id = ?').get(id)));
  if (r && r.lenses_json) { r.lenses = JSON.parse(r.lenses_json); delete r.lenses_json; }
  return r;
}

/**
 * The most recent run with status `done`, or undefined.
 * @param {Db} db
 * @returns {Row | undefined}
 */
export function lastDoneRun(db) {
  // a hydrate run (lib/hydrate.mjs) scanned nothing: it is never the base of an incremental run
  const r = /** @type {Row | undefined} */ (db.prepare("SELECT id FROM runs WHERE status = 'done' AND (harness IS NULL OR harness <> 'dowser-hydrate') ORDER BY finished_at DESC, id DESC LIMIT 1").get());
  return r ? getRun(db, r.id) : undefined;
}

/**
 * The running run `id`, or a DowserError (exit 2).
 * @param {Db} db
 * @param {string | undefined} id
 * @returns {Row}
 */
export function requireRunning(db, id) {
  if (!id) throw new DowserError('--run <id> is required', 2);
  const r = getRun(db, id);
  if (!r) throw new DowserError(`run ${id} does not exist`, 2);
  if (r.status !== 'running') throw new DowserError(`run ${id} is ${r.status}, not running`, 2);
  return r;
}
