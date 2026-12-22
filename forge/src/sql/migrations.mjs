// @ts-check
// Forge SQL schema, as an ordered list of one-statement migrations. `migrate` (index.js) enqueues them on
// @forge/sql's `migrationRunner`, which records each name in `__migrations` and runs only the new ones; the
// tests run the same statements on node:sqlite. Append only: never edit a migration that has shipped.
//
// The DDL is portable between MySQL/TiDB and SQLite on purpose:
//  - no AUTO_INCREMENT (the Forge SQL docs advise against it - hotspots - and TiDB does not promise
//    monotonic values across nodes, which a verdict cursor needs). Ids come from the `counters` table (CAS);
//  - UNIQUE is declared as `CONSTRAINT <name> UNIQUE (...)`, valid in both. The Forge SQL docs show UNIQUE in a
//    schema example but do not promise it, so every insert is also check-then-insert (core);
//  - timestamps are ISO 8601 strings (VARCHAR(32)): the wire format, and sortable as text;
//  - indexed VARCHARs stay under TiDB's 3072-byte key limit at utf8mb4 (4 bytes a char);
//  - no foreign keys (Forge SQL does not support them).
// SQL NULL is an absent value; the core maps it to an omitted key.

/** @type {readonly {name: string, statement: string}[]} */
export const MIGRATIONS = Object.freeze([
  {
    name: 'v001_counters',
    // `ref` -> the last DW number issued (one row per installation); `seq:<project_key>` -> the last verdict seq.
    statement: `CREATE TABLE IF NOT EXISTS counters (
  name VARCHAR(255) NOT NULL,
  value BIGINT NOT NULL,
  PRIMARY KEY (name)
)`,
  },
  {
    name: 'v002_inboxes',
    statement: `CREATE TABLE IF NOT EXISTS inboxes (
  project_key VARCHAR(191) NOT NULL,
  repo_url TEXT,
  jira_project_key VARCHAR(255),
  issue_type_id VARCHAR(64),
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (project_key)
)`,
  },
  {
    name: 'v003_proposals',
    // id = the DW number of `ref`. record_json = the dowser-proposal/1 record without evidence and without the
    // store-owned triage fields. The decision stamp (status + reason/note/merged_into/decided_by/decided_at/via)
    // is written by the status CAS, so a verdict row that failed to land can be rebuilt from it. change_kind =
    // what the push in last_run_id did to the item: new | grew | reopened (the Card's `change`).
    statement: `CREATE TABLE IF NOT EXISTS proposals (
  id BIGINT NOT NULL,
  ref VARCHAR(32) NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  fp CHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL,
  lens VARCHAR(32) NOT NULL,
  title VARCHAR(255) NOT NULL,
  confidence VARCHAR(16) NOT NULL,
  record_json MEDIUMTEXT NOT NULL,
  evidence_count INT NOT NULL,
  evidence_types VARCHAR(255) NOT NULL,
  refs_at_status INT,
  types_at_status VARCHAR(255),
  first_run_id VARCHAR(255) NOT NULL,
  last_run_id VARCHAR(255) NOT NULL,
  first_seen VARCHAR(32) NOT NULL,
  last_push_at VARCHAR(32) NOT NULL,
  reopened TINYINT NOT NULL DEFAULT 0,
  change_kind VARCHAR(16) NOT NULL,
  issue_ref VARCHAR(64),
  issue_url TEXT,
  reason VARCHAR(32),
  note TEXT,
  merged_into VARCHAR(64),
  decided_by VARCHAR(255),
  decided_at VARCHAR(32),
  via VARCHAR(16),
  accept_claim VARCHAR(32),
  PRIMARY KEY (id),
  CONSTRAINT uq_proposals_ref UNIQUE (ref),
  CONSTRAINT uq_proposals_fp UNIQUE (project_key, fp)
)`,
  },
  { name: 'v004_proposals_status_ix', statement: 'CREATE INDEX ix_proposals_status ON proposals (project_key, status, last_push_at)' },
  { name: 'v005_proposals_issue_ix', statement: 'CREATE INDEX ix_proposals_issue ON proposals (issue_ref)' },
  {
    name: 'v006_evidence',
    // One row per evidence key (shared evidenceKey); ekey_hash = sha256(ekey) keeps the key short enough to
    // index. head_sha = the commit of the push that added the row, so a code link points at the revision the
    // quote was verified against (F2). pos = the item's position in that push (card order). Append-only: a re-push never deletes or rewrites a row.
    statement: `CREATE TABLE IF NOT EXISTS evidence (
  proposal_id BIGINT NOT NULL,
  ekey_hash CHAR(64) NOT NULL,
  ekey TEXT NOT NULL,
  type VARCHAR(16) NOT NULL,
  ref TEXT NOT NULL,
  quote TEXT,
  url TEXT,
  head_sha VARCHAR(64),
  added_run_id VARCHAR(255) NOT NULL,
  added_at VARCHAR(32) NOT NULL,
  pos INT NOT NULL,
  PRIMARY KEY (proposal_id, ekey_hash)
)`,
  },
  { name: 'v007_evidence_type_ix', statement: 'CREATE INDEX ix_evidence_type ON evidence (type)' },
  {
    name: 'v008_verdicts',
    // Append-only verdict log. seq is per project_key (counter `seq:<project_key>`); the pull cursor is the
    // last seq returned. One row per decision: UNIQUE (project_key, fp, decided_at).
    statement: `CREATE TABLE IF NOT EXISTS verdicts (
  seq BIGINT NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  fp CHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL,
  reason VARCHAR(32),
  note TEXT,
  merged_into VARCHAR(64),
  decided_by VARCHAR(255) NOT NULL,
  decided_at VARCHAR(32) NOT NULL,
  external_ref VARCHAR(32) NOT NULL,
  issue_ref VARCHAR(64),
  issue_url TEXT,
  via VARCHAR(16) NOT NULL,
  PRIMARY KEY (project_key, seq),
  CONSTRAINT uq_verdicts_decision UNIQUE (project_key, fp, decided_at)
)`,
  },
  {
    name: 'v009_pushes',
    statement: `CREATE TABLE IF NOT EXISTS pushes (
  id CHAR(36) NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  run_id VARCHAR(255) NOT NULL,
  head_sha VARCHAR(64),
  repo_url TEXT,
  at VARCHAR(32) NOT NULL,
  created INT NOT NULL,
  updated INT NOT NULL,
  PRIMARY KEY (id)
)`,
  },
  { name: 'v010_pushes_run_ix', statement: 'CREATE INDEX ix_pushes_run ON pushes (project_key, run_id)' },
  {
    name: 'v011_areas',
    statement: `CREATE TABLE IF NOT EXISTS areas (
  project_key VARCHAR(191) NOT NULL,
  path VARCHAR(512) NOT NULL,
  files INT NOT NULL,
  churn_90d INT NOT NULL,
  authors_90d INT,
  last_change VARCHAR(32),
  run_id VARCHAR(255) NOT NULL,
  PRIMARY KEY (project_key, path)
)`,
  },
  {
    name: 'v012_rules',
    // Rules the skill offered (dowser_reflect_sync). text/titles refresh while state = offered; a decided rule
    // (accepted|declined, by a person in Forge) is never reverted by a later push. decided_by = forge:<accountId>.
    statement: `CREATE TABLE IF NOT EXISTS rules (
  project_key VARCHAR(191) NOT NULL,
  id VARCHAR(64) NOT NULL,
  lens VARCHAR(32) NOT NULL,
  text TEXT NOT NULL,
  titles_json TEXT,
  state VARCHAR(16) NOT NULL,
  offered_at VARCHAR(32) NOT NULL,
  decided_by VARCHAR(255),
  decided_at VARCHAR(32),
  PRIMARY KEY (project_key, id)
)`,
  },
  {
    name: 'v013_outcomes',
    // One outcome per accepted item (PK ref): how the person who owns the issue rates it. Append-only.
    statement: `CREATE TABLE IF NOT EXISTS outcomes (
  ref VARCHAR(32) NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  fp CHAR(16) NOT NULL,
  rating VARCHAR(16) NOT NULL,
  note TEXT,
  issue_ref VARCHAR(64) NOT NULL,
  decided_by VARCHAR(255) NOT NULL,
  recorded_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (ref)
)`,
  },
  { name: 'v014_outcomes_project_ix', statement: 'CREATE INDEX ix_outcomes_project ON outcomes (project_key, recorded_at)' },
  {
    name: 'v015_directions',
    // Lens direction set in Settings: one row per (inbox, lens). direction_json = a LensDirection with at least one
    // key (no row = no direction; a clear deletes the row). Last writer wins; updated_by = forge:<accountId>.
    statement: `CREATE TABLE IF NOT EXISTS directions (
  project_key VARCHAR(191) NOT NULL,
  lens VARCHAR(32) NOT NULL,
  direction_json TEXT NOT NULL,
  updated_by VARCHAR(128) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (project_key, lens)
)`,
  },
  // A dated snooze (DW-42): the day (YYYY-MM-DD) the item comes back, set only with status = snoozed. On the
  // proposal as part of the decision stamp (so repairVerdicts can rebuild it) and on the verdict the pull returns.
  { name: 'v016_proposals_snooze_until', statement: 'ALTER TABLE proposals ADD COLUMN snooze_until VARCHAR(10)' },
  { name: 'v017_verdicts_snooze_until', statement: 'ALTER TABLE verdicts ADD COLUMN snooze_until VARCHAR(10)' },
  // Inbox access (core/access.mjs): the decider (forge:<accountId>) whose first push created the inbox. It may
  // see the inbox until a Jira project is configured for it. NULL on inboxes created before v018: until a Jira
  // project is configured, only Jira admins see those.
  { name: 'v018_inboxes_created_by', statement: 'ALTER TABLE inboxes ADD COLUMN created_by VARCHAR(191)' },
  // scan-finding/1 (dowser-proposal/2): the columns the inbox sorts and filters by, copied from the pushed record on
  // every push; record_json carries every other new field (impact, score_parts, predicted verdict, ...). NULL on rows
  // pushed before v019 and on unscored or unallocated cards: they sort after every scored, ranked card. One statement
  // each: SQLite (the tests and the local core) has no multi-column ALTER TABLE.
  { name: 'v019_proposals_score', statement: 'ALTER TABLE proposals ADD COLUMN score DOUBLE' },
  { name: 'v020_proposals_band', statement: 'ALTER TABLE proposals ADD COLUMN band VARCHAR(16)' },
  { name: 'v021_proposals_mvp', statement: 'ALTER TABLE proposals ADD COLUMN mvp TINYINT' },
  // machine:dowser when the skill's L1 trust gate skipped the person's pre-triage (the inbox's marker and filter)
  { name: 'v022_proposals_pretriaged_by', statement: 'ALTER TABLE proposals ADD COLUMN pretriaged_by VARCHAR(64)' },
  {
    name: 'v023_trust',
    // The skill's per-slice trust as its last dowser_reflect_sync sent it (trust_json): the Learning tab's Trust
    // section. One row per inbox, replaced whole on every sync; the skill's store keeps the append-only event log.
    statement: `CREATE TABLE IF NOT EXISTS trust (
  project_key VARCHAR(191) NOT NULL,
  trust_json MEDIUMTEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (project_key)
)`,
  },
  {
    name: 'v024_tool_calls',
    // Which tool calls have reached the app (the setup checklist: "calls seen", never "enabled"): one row per
    // `<surface>:<tool>` (surface mcp | rovo), upserted once per call at the dispatch door (core/app.mjs).
    statement: `CREATE TABLE IF NOT EXISTS tool_calls (
  name VARCHAR(96) NOT NULL,
  calls INT NOT NULL,
  last_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (name)
)`,
  },
  // The sample inbox's scan time (core/sample.mjs): when the scan the sample replays ran, set only on the pushes
  // `sample.load` writes; NULL on every scan push (its `at` is the scan's own push time).
  { name: 'v025_pushes_scanned_at', statement: 'ALTER TABLE pushes ADD COLUMN scanned_at VARCHAR(32)' },
  // When the Jira issue property `dowser` last landed for an accepted or Jira-merged item (core/issue-property.mjs);
  // NULL = not yet written, which the daily backfill picks up.
  { name: 'v026_proposals_issue_prop_at', statement: 'ALTER TABLE proposals ADD COLUMN issue_prop_at VARCHAR(32)' },
  {
    name: 'v027_deliveries',
    // Delivery truth per inbox item (core/delivery.mjs): the Jira fate from issue events, the skill's code re-check
    // from reflect_sync, and when a delivered item was found again. NULL = that signal has not arrived.
    statement: `CREATE TABLE IF NOT EXISTS deliveries (
  proposal_id BIGINT NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  jira_state VARCHAR(16),
  jira_status VARCHAR(255),
  jira_at VARCHAR(32),
  code_state VARCHAR(16),
  code_found INT,
  code_total INT,
  code_commits INT,
  code_at VARCHAR(32),
  recurred_at VARCHAR(32),
  PRIMARY KEY (proposal_id)
)`,
  },
  {
    name: 'v028_work_reports',
    // The agent work queue (core/work.mjs): what a coding agent reported about accepted work, append-only; the newest
    // row per item is its work status. by_who = the caller as a decider (forge:<account>); id from counter `work_reports`.
    statement: `CREATE TABLE IF NOT EXISTS work_reports (
  id BIGINT NOT NULL,
  proposal_id BIGINT NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  status VARCHAR(16) NOT NULL,
  note TEXT,
  url TEXT,
  by_who VARCHAR(255) NOT NULL,
  at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id)
)`,
  },
  { name: 'v029_work_reports_proposal_ix', statement: 'CREATE INDEX ix_work_reports_proposal ON work_reports (proposal_id, id)' },
  {
    name: 'v030_page_links',
    // Which inbox items name which Confluence page (core/doc-drift.mjs): page evidence and numeric doc_impact entries.
    // The byline and the page banner read it instead of scanning record_json.
    statement: `CREATE TABLE IF NOT EXISTS page_links (
  page_id VARCHAR(32) NOT NULL,
  proposal_id BIGINT NOT NULL,
  project_key VARCHAR(191) NOT NULL,
  PRIMARY KEY (page_id, proposal_id)
)`,
  },
  {
    name: 'v031_page_edits',
    // The newest edit of a page some item names (the page-updated trigger); NULL version / edited_by when unknown.
    statement: `CREATE TABLE IF NOT EXISTS page_edits (
  page_id VARCHAR(32) NOT NULL,
  edited_at VARCHAR(32) NOT NULL,
  version INT,
  edited_by VARCHAR(255),
  PRIMARY KEY (page_id)
)`,
  },
  // Delegated triage (core/delegate.mjs), set only by `settings.set`: the last day (YYYY-MM-DD, UTC) a delegate may
  // record verdicts, and its per-UTC-day caps. NULL = no delegation; the three are written together.
  { name: 'v032_inboxes_delegate_until', statement: 'ALTER TABLE inboxes ADD COLUMN delegate_until VARCHAR(10)' },
  { name: 'v033_inboxes_delegate_accepts', statement: 'ALTER TABLE inboxes ADD COLUMN delegate_accepts_per_day INT' },
  { name: 'v034_inboxes_delegate_rejects', statement: 'ALTER TABLE inboxes ADD COLUMN delegate_rejects_per_day INT' },
  // The Jira issue a merge of this open item already commented on, so a retry after a failed record posts no second copy.
  { name: 'v035_proposals_merge_comment_on', statement: 'ALTER TABLE proposals ADD COLUMN merge_comment_on VARCHAR(255)' },
  {
    name: 'v036_audit_runs',
    // The backlog check (core/audit/types.mjs). `repo` is owner/name; the *_json columns hold Counts, CheckUsage, Gap[] and the error.
    statement: `CREATE TABLE IF NOT EXISTS audit_runs (
  id VARCHAR(64) NOT NULL,
  source VARCHAR(8) NOT NULL,
  jira_project VARCHAR(64),
  repo VARCHAR(191) NOT NULL,
  head_sha VARCHAR(64),
  status VARCHAR(16) NOT NULL,
  started_by VARCHAR(255) NOT NULL,
  started_at VARCHAR(32) NOT NULL,
  beat_at VARCHAR(32),
  finished_at VARCHAR(32),
  tickets INT NOT NULL,
  counts_json TEXT,
  usage_json TEXT,
  gaps_json TEXT,
  error_json TEXT,
  PRIMARY KEY (id)
)`,
  },
  {
    name: 'v037_audit_items',
    statement: `CREATE TABLE IF NOT EXISTS audit_items (
  run_id VARCHAR(64) NOT NULL,
  ticket_key VARCHAR(64) NOT NULL,
  ord INT NOT NULL,
  title TEXT NOT NULL,
  body MEDIUMTEXT,
  url TEXT,
  verdict VARCHAR(16),
  confidence VARCHAR(8),
  headline TEXT,
  quotes_json MEDIUMTEXT,
  struck INT,
  checked_at VARCHAR(32),
  applied_as VARCHAR(16),
  applied_at VARCHAR(32),
  applied_issue VARCHAR(64),
  PRIMARY KEY (run_id, ticket_key)
)`,
  },
  { name: 'v038_audit_items_ticket_ix', statement: 'CREATE INDEX ix_audit_items_ticket ON audit_items (ticket_key, checked_at)' },
  {
    name: 'v039_audit_events',
    statement: `CREATE TABLE IF NOT EXISTS audit_events (
  run_id VARCHAR(64) NOT NULL,
  seq INT NOT NULL,
  at_ms INT NOT NULL,
  type VARCHAR(24) NOT NULL,
  data_json MEDIUMTEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
)`,
  },
  // 1 = this run may speak to people who did not start it (core/audit/runs.mjs trustOf); NULL = only to its starter, also every run before v040
  { name: 'v040_audit_runs_trusted', statement: 'ALTER TABLE audit_runs ADD COLUMN trusted INT' },
  // the inbox the starter could open when the run began, for the gaps it finds; NULL = none
  { name: 'v041_audit_runs_gaps_to', statement: 'ALTER TABLE audit_runs ADD COLUMN gaps_to VARCHAR(255)' },
  // Code state on every card (core/delivery.mjs storeCodeDeliveries): the evidence keys of the quoted lines the skill's
  // re-check no longer found (a JSON array), and the commit it read. NULL = not reported.
  { name: 'v042_deliveries_code_gone', statement: 'ALTER TABLE deliveries ADD COLUMN code_gone TEXT' },
  { name: 'v043_deliveries_code_sha', statement: 'ALTER TABLE deliveries ADD COLUMN code_sha VARCHAR(64)' },
  // "Did Dowser call it?" (core/reflect.mjs predictionOf): the card's predicted verdict (accept | reject | defer) and its
  // why, stamped on the verdict at decision time, so a later re-push that changes the card's prediction cannot change
  // what was scored. NULL = the card carried no prediction then (or a verdict from before v044 the backfill could not read).
  { name: 'v044_verdicts_predicted_verdict', statement: 'ALTER TABLE verdicts ADD COLUMN predicted_verdict VARCHAR(8)' },
  { name: 'v045_verdicts_predicted_why', statement: 'ALTER TABLE verdicts ADD COLUMN predicted_why TEXT' },
  // The issue panel (core/cards.mjs panelForIssue) reads the findings merged into a Jira key by `merged_into` on every view.
  { name: 'v046_proposals_merged_ix', statement: 'CREATE INDEX ix_proposals_merged ON proposals (merged_into)' },
  // "Ask for proof" (core/work.mjs): the question a reviewer asked when snoozing a card as an ask. On the proposal while
  // the ask stands (cleared by the next decision; kept through a reopen, so the card shows the answer), and on the verdict.
  { name: 'v047_proposals_ask', statement: 'ALTER TABLE proposals ADD COLUMN ask TEXT' },
  { name: 'v048_verdicts_ask', statement: 'ALTER TABLE verdicts ADD COLUMN ask TEXT' },
  // Blind verdicts (core/reflect.mjs predictionOf): a per-inbox setting (1 = the inbox seals Dowser's predicted verdict
  // until the person shows it or decides; NULL = off), and on each verdict whether it was made with the prediction sealed
  // (1) or seen (0). NULL on a verdict = not known (Rovo, a delegate, older verdicts): in neither axis.
  { name: 'v049_inboxes_blind_verdicts', statement: 'ALTER TABLE inboxes ADD COLUMN blind_verdicts TINYINT' },
  { name: 'v050_verdicts_blind', statement: 'ALTER TABLE verdicts ADD COLUMN blind TINYINT' },
  // Steering offers from every verdict kind (skill memory.mjs offerRules): a rule's kind (exclude | later | focus;
  // NULL = exclude, every rule before kinds was one) and the date a `later` rule stops holding on (YYYY-MM-DD).
  { name: 'v051_rules_kind', statement: 'ALTER TABLE rules ADD COLUMN kind VARCHAR(16)' },
  { name: 'v052_rules_until', statement: 'ALTER TABLE rules ADD COLUMN until_date VARCHAR(10)' },
  // The predicate a rule holds cards with ({lens, tokens} JSON, from the skill's offer), so a store hydrated from the
  // inbox binds the rule too. NULL = none sent (the rule binds through the lens prompt only).
  { name: 'v053_rules_match', statement: 'ALTER TABLE rules ADD COLUMN match_json TEXT' },
  // A decision made on a runner's local sheet before the card was ever pushed, filed by dowser_reflect_sync as a
  // decided item (never open, no Jira issue): 1, else NULL.
  { name: 'v054_proposals_decided_before_push', statement: 'ALTER TABLE proposals ADD COLUMN decided_before_push TINYINT' },
]);
