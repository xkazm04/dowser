# Dowser data model

The store is the single source of local memory. `skill/scripts/dowser.mjs` is its only writer, and the
agent never writes SQL. Code: `skill/scripts/lib/store.mjs` is the facade over `store-core.mjs` (schema,
migrations, transactions), `proposals.mjs` (propose, moves) and `runs.mjs`; the rest of the model lives in
`skill/scripts/lib/{model,fingerprint,verify,paths,git,scan-score,predict,budget,trust,memory,triage,reflect,sync,direction,deps,share,hydrate,delivery,edges,quality,checks,proof}.mjs`.
Record schema: `skill/schema/dowser-proposal-2.schema.json` (`dowser-proposal-1.schema.json` is kept: a /1 record is
a valid /2 record). The scan-finding/1 contract the /2 fields follow is `docs/contracts/scan-finding-1.md`.

## Location

`~/.dowser/projects/<project-key>/dowser.db`. `DOWSER_HOME` replaces `~/.dowser`. The project key is the
`origin` remote URL with the protocol, credentials and `.git` stripped and the host lowercased. Every
non-alphanumeric run becomes `-`, so `git@github.com:Acme/Shop.git` gives `github-com-Acme-Shop`. A repo
with no origin gets `local-` plus the first 12 hex of sha256(realpath(repo root)).

Nothing is ever written inside the scanned repo. Paths are compared by real path, and a store path inside
the repo is refused with exit 3.

The store is SQLite through `node:sqlite` (Node >= 22.13) with WAL and `PRAGMA user_version = 14`
(`store-core.mjs` `USER_VERSION`; what each version added is under Migration). The DDL runs in one
`BEGIN IMMEDIATE` transaction that re-reads the version.

**Migration.** A new file is created at the current version. An existing file is upgraded in place, one step
at a time (1 -> 2 -> ... -> 12), inside the same `BEGIN IMMEDIATE` transaction, after re-reading
the version. Columns and tables are only ever added; no row is rewritten, and every added column starts NULL
(absent) on existing rows (or takes its declared default). Any version other than 0 (new) through 12 is refused with exit 3 (a file from a newer
Dowser included). The steps:

- 2 (forge-mcp-2): `proposals.issue_ref` and `proposals.issue_url` (`ALTER TABLE proposals ADD COLUMN ... TEXT`).
- 3: the `outcomes` table (below): `CREATE TABLE IF NOT EXISTS` plus its index and triggers.
- 4: `proposals.artifacts_json`, a card's supporting views.
- 5: `proposals.snooze_until`, the date a snoozed item wakes on.
- 6: the scan-finding/1 columns on `proposals` (`impact`, `impact_why`, `risk`, `category`, `score`,
  `score_parts_json`, `band`, `mvp`, `mvp_rule`, `mvp_why`, `predicted_verdict`, `predicted_why`, `predicted_by`,
  `pretriaged_by`; `store-core.mjs` `V6_COLUMNS`) and the `trust_state` and `trust_events` tables; every existing
  row stays unscored, unallocated and without a prediction (NULL, never 0).
- 7: the `deliveries` table (below).
- 8: the `edges` table (below).
- 9: `deliveries.keep_found` / `keep_total`, the must-stay quote counts of evidence roles (`lib/delivery.mjs`).
- 10: the `checks`, `claim_expiry` and `refutations` tables (below): done checks (`lib/checks.mjs`, `lib/proof.mjs`) and the shadow refuter (`lib/refute.mjs`).
- 11: `rules.kind` (`exclude`, the default every older rule takes, `later` or `focus`) and `rules.until` (the date a
  `later` rule stops holding on). A column added to an existing table after v8 is written in the fresh DDL as one
  line that starts with its comma and names its version (`store-core.mjs` `ADDED_COLUMN_LINE`).
- 12: `proposals.held_by` (the rule, or `exclude:<line>` of the team's direction, that held a new card at `propose`),
  `rules.match_json` (`{lens, tokens}`, the cards a rule holds) and the append-only `rule_events` table (`rule_id`,
  `kind` `overrule` | `retired` | `support` | `counter` (the last two widened in place for L1's shadow ledger), `fp`, `by`, `at`, `note`; UNIQUE (`rule_id`, `fp`, `kind`)). `rules.state` gains
  `retired` through the CHECK widening (`store-core.mjs` `RULE_STATES`), not through the step.
- 13: the append-only `triage_marks` table: one row per (run, card, mark) a person answered on the sheet (`keep`,
  `reject`, `snooze`, `merge`; `swept` for `rest keep`), with the card's slice, band, prediction and `judged` frozen
  and `seq` (the newest transitions.id then), so marks and verdicts order on one axis.
- 14: the append-only `fates` table: what became of an accepted card in Jira (`abandoned` or `recurred`, its `status`, `at`), from
  `dowser_reflect_sync` `fates`; UNIQUE (`fp`, `at`). Read by `context` (exemplars, counter_exemplars) and the precedent search.

Each step ends by setting `PRAGMA user_version` to its number.

**CHECK lists.** Every enum-backed CHECK (`runs.mode`, `runs.status`; `proposals.lens`, `confidence`, `status`,
`reason`, `category`, `band`, `mvp_rule`, `predicted_verdict`; `evidence.type`) is generated from the `model.mjs`
constants (`store-core.mjs` `ENUMS`, `buildDDL`, `buildMigrations`), so a fresh file cannot disagree with the model.
`rules.state` and `outcomes.rating` are not model enums and stay literal. After the version check `openStore`
compares each stored list with the model's. A list the model grew (a new lens, status, reason, evidence type or
verdict) is widened by a table rebuild: `PRAGMA foreign_keys = OFF` outside the transaction, `BEGIN IMMEDIATE`, then
create at the target shape, copy every column, drop, rename, recreate the indexes and triggers, keep the
AUTOINCREMENT high-water, require an empty `PRAGMA foreign_key_check`, `COMMIT`, foreign keys back on. The columns do
not change, so `user_version` stays where it is and an older Dowser at the same version still opens the file. A stored row holding a value the
model no longer lists is refused with exit 3, and nothing is rebuilt. A list that already matches costs one
`sqlite_master` read.

## Tables

| table | role | keys |
|---|---|---|
| `runs` | one scan: `id`, `started_at`, `finished_at`, `head_sha`, `base_sha`, `mode` (`full\|incremental\|focused`), `focus`, `harness`, `model`, `status` (`running\|done\|failed`; `run start` closes a run still `running` after 24 h as `failed` and lists its id under `abandoned` in its output), `lenses_json` | PK `id` (`r-YYYYMMDDHHMMSS-xxxx`) |
| `proposals` | the current card: identity (`lens`, `kind`, normalized `topic`, `anchors_json`), card text, `effort_json`, `confidence`, `confidence_why`, `doc_impact_json`, `delivery_risk_json`, `provenance_json`, `asserted_json` (the evidence keys the newest propose line carried; internal, not part of the record), triage fields (`status`, `reason`, `note`, `merged_into`, `external_ref`, `external_url`, `decided_by`, `decided_at`), `issue_ref`, `issue_url` (v2: the Jira issue an `accepted` verdict carried; not part of the record), `artifacts_json` (v4), `snooze_until` (v5: `YYYY-MM-DD`, set by `move --to snoozed --until` (a date after today) or by `ingest-verdicts` from a Jira snooze with a date (a past date kept, so the next `run start` wakes it); cleared by any move out of `snoozed`), the v6 scan-finding/1 columns (below, "Proposal record"), `first_run_id`, `last_run_id` | PK `fp`; `external_ref` UNIQUE where not null |
| `trust_state` | v6: the current trust level of each slice (`<category>\|<lens>\|-\|<size>`), `window_after` (the transition id its agreement window starts after; a demotion resets it), `changed_at`, `reason`. Written only by `lib/trust.mjs` `syncTrust` | PK `slice` |
| `trust_events` | **append-only** (v6): one row per level change `{at, slice, from_level, to_level, reason, agreement, n, item_id}` | triggers refuse UPDATE and DELETE |
| `evidence` | **append-only**: `fp`, `run_id`, `type`, `ref`, `key`, `path`, `line` (hint), `quote`, `url`, `added_at`; one row per key, written when the key is first seen | UNIQUE (`fp`, `type`, `key`) |
| `transitions` | **append-only**: `fp`, `from_status` (NULL on creation), `to_status`, `by`, `at`, `reason`, `note`, `run_id`, `evidence_seq` | `evidence_seq` = max evidence id of the fp at the move |
| `rules` | steering rules offered from verdicts (`offered\|accepted\|declined\|retired`, and `shadow`: a rule formed from confirmed re-wordings, never shown or binding until its `rule_events` ledger earns an offer, L1), of a `kind` (`exclude`, `later` with its `until` date, `focus`; `lib/memory.mjs` `offerRules`). `cluster_json` keeps the source fingerprints, who decided (`decided_by`: a human at the prompt, or `forge:<account>`) and, when the wording was edited, the original as `draft_text` | PK `id` |
| `outcomes` | **append-only** (v3): how an accepted item turned out once built, as a person rated it in Forge. `fp`, `ref` (the inbox item `DW-n`), `rating` (`right|partly|wrong`), `note`, `issue_ref`, `decided_by` (`forge:<account>`), `recorded_at`. Written only by `reflect ingest`. No foreign key on `fp`: an outcome may name an item this store never saw (it is kept, and not counted in `context`) | UNIQUE (`fp`, `recorded_at`), so a replayed sync adds nothing |
| `deliveries` | **append-only** (v7): delivery truth from the code. One row each time `delivery --run` finds an accepted card's state CHANGED: `fp`, `run_id`, `head_sha`, `state` (`present` = every quoted code/doc line still at the run's commit, `partly`, `resolved` = none left), `found` / `total` quotes, `commits_json` (`[{sha, at}]`, commits since the decision whose message names its Jira issue or inbox ref; NULL when none), `checked_at`. The newest row per fp is the current state. Written only by `delivery` (`lib/delivery.mjs`) | index (`fp`, `id`) |
| `edges` | **append-only** (v8): the proposal relationship graph. `from_fp`, `to_fp` (both cards of this store), `kind` (`unblocks` = from is a prerequisite of to; `duplicate-of`, `follow-up-of`, `conflicts-with`, `related`, `distinct-from` = a person judged a lookalike pair different work; enum-backed `store-core.mjs` `EDGE_KINDS`, widened in place), `by`, `at`, `note`. Written by `link` (`lib/edges.mjs`) and by `triage apply` on a lookalike row (`duplicate-of`, `distinct-from`; sync_state `known_work:<run>` tallies the run's known work; `filed:<fp>` marks a local decision `reflect export` sent in `decided_json` and the inbox answered, C2); read by `show`, `links` and the allocation, which lifts a reserve card that `unblocks` a ranked card of the run over the weakest plain ranked card (`lifted`) | UNIQUE (`from_fp`, `to_fp`, `kind`); index (`to_fp`, `kind`) |
| `checks` | **append-only** (v10): a card's literal done checks (`exists`, `count`, `agree`; `references/cards.md` "Done checks"). One row per check of a propose line: `fp`, `run_id`, `line_no` (the fp's check-set number; the newest set is asserted, so a re-propose corrects a check), `idx`, `kind`, `spec_json`, `added_at`. Written only by `propose`; read by `verify` (each must be red at the scan), `delivery` (the contract beside the quote state) and `done-replay` | UNIQUE (`fp`, `line_no`, `idx`) |
| `claim_expiry` | **append-only** (v10): one row each time a pushed, undecided card's checks all turn green at a run's head (`expired` 1: what it asks for is already done) or stop being so (0); `fp`, `run_id`, `head_sha`, `at`. The newest row per fp is the flag `show` prints as `claim_expired`. Written only by `delivery` | index (`fp`, `id`) |
| `refutations` | **append-only** (v10): what the shadow refuter said about a card's evidence (`references/refuter.md`): `fp`, `run_id`, `verdict` (`stands`, `refuted`, `cannot-tell`), `rows_json` (`[{n, label}]`, each excerpt row `supports`, `context`, `filler` or `contradicts`), `cite`, `by`, `model`, `at`. Written only by `refute`; read by `quality` (accept rate by verdict). It moves no band, score or status | index (`fp`, `id`) |
| `sources_cache` | what a run fetched: tickets, pages and goals (`ingest-sources`), dependency advisories (`deps`) and the team's lens direction (`ingest-direction`). `verify` checks ticket, page, goal and dep refs against it. Ticket, page and goal text is dropped when the run ends; the direction rows (focus, exclude, notes, spaces) are kept as long as the store exists, until deleted (`SECURITY.md` says how) | PK (`run_id`, `type`, `ref`) |
| `sync_state` | Forge sync bookkeeping: `verdicts_cursor`; `trust_through` (the last transition id the trust replay read); `push_seq:<fp>` (evidence id at last push); `outbox:last` (ids actually sent); `rechecked:<fp>` (evidence ids `verify` re-checked and found on a verified or pushed card); `verdict:<fp>@<decided_at>` (idempotency); `check_calibration` (the per-kind contract_hit tally `done-replay --record` stored, which delivery reads before it lets a kind's contract decide a state). See `docs/contracts/forge-mcp-2.md` | PK `key` |

Append-only is enforced twice. Triggers abort any UPDATE or DELETE on `evidence`, `transitions`, `outcomes`, `deliveries`, `edges`, `checks`,
`claim_expiry`, `refutations` and `trust_events`, and a test greps the sources for such statements on the first two.

## Reflection (`reflect`)

The seam is the `dowser_reflect_sync` Forge tool (additive tool 7 of forge-mcp-2; wire types in
`forge/src/core/types.mjs`). Like every Forge tool the skill never calls it: the agent does, and the CLI prints and
reads the payloads.

- `reflect export` prints `{project_key, rules_json, trust_json?, more?}`, the tool's arguments: `trust_json` is the
  per-slice trust (`trust` below) with its newest 50 events, omitted when no slice has history; the rules in state `offered`,
  oldest first, at most 50, each `{id, lens, text, titles?, offered_at}` with at most 10 titles. It writes nothing. It
  does not create offers (`rules offer` does, in the triage dialog; it also returns the offers still `offered` from earlier runs under
  `earlier`, each marked `earlier: true`), so run `rules offer` first. `rules_json` is
  `"[]"` when nothing is offered (always sent: without it, a transport with no tool name would route the call to the
  verdict pull); the call is still made, because decisions and outcomes come back in its answer.
  `more: true` means over 50 are offered; the agent does not pass it on.
- `reflect ingest --file <json>` applies the answer `{rules, outcomes}` and prints
  `{rules_applied, rules_skipped, outcomes_added, outcomes_seen}` (plus `invalid` and exit 1 for a malformed entry;
  the rest is applied). Each rule decision is a compare-and-set `offered -> accepted|declined` that records the
  Forge decider (a bare account id is stored as `forge:<id>`) and the decision time; Forge-edited wording replaces the
  draft on accept. A rule that is unknown or no longer `offered` is skipped, so a replay and a late decision for a rule
  the runner already settled change nothing. Each outcome is one `outcomes` row; `outcomes_seen` counts the response's
  outcomes, `outcomes_added` the new ones.
- `context` gains `outcomes: {right, partly, wrong, notes?}` per lens: the latest rating of each of the lens's items
  that has one, and up to 5 of those ratings' notes (`{title, rating, note}`, newest first, each clipped to 300
  characters). It is omitted when the lens has none. `near` holds the open and held-back items (`candidate`, `verified`, `pushed`, `snoozed`, `rejected`; at most 40) and
  then the accepted ones (at most 20, newest decision first), each with `fp`, `title`, `topic`, `anchors` and `status`;
  `near` rows carry the person's `reason` and `note` (clipped). `exemplars` (the 5 newest accepted) carry their `fp`. `show <fp>` lists the item's outcome rows (omitted when none).
  `status` is unchanged.
- A verdict `note` on an `accepted` or `snoozed` verdict is stored on the transition and on the card, like any other.

`runs.lenses_json` holds one record per lens:
`{state: ran|skipped|partial, reason?, emitted?, verified?, dropped?, truncated?, ranked?, reserve?, reserve_titles?}`.
A skipped or partial lens needs a reason. `ranked`, `reserve` and `reserve_titles` are the store's own slot
allocation, which `run finish` writes (the agent never counts them). When `reserve > 0`, `status` reports "top N of
M" with N = `ranked` and M = `ranked + reserve`; a record from before v6 that only has `truncated > 0` keeps the old
reading (N = `emitted`, M = `emitted + truncated`).

**Where a run stands** (`run status --run <id>`, read-only; `store.runProgress`). Every stage is derived from rows
already in the store, and a stage not reached is omitted, never 0: `direction` (the lenses with a cached
`sources_cache` direction row), `sources` (`{<type>: n}` of the run's other cache rows), `proposed` (`{<lens>: n}`
proposals whose `last_run_id` is the run), `not_reached` (the other lenses in lens order, while running),
`verify` (`pending` while one of those is `candidate`, else `{state: done, verified, dropped}` from the run's
`candidate ->` transitions), `pretriage` (`{pretriaged: n}` marked `pretriaged_by`), `push` (`{pending?, pushed?}`:
`pending` is exactly the set `outbox` would send now, store-wide like the outbox; `pushed` the run's cards with a
`pushed` transition). `next` lists literal CLI lines for a running run and is `[]` once it ended. `status` adds
`open: [{run_id, started_at, next}]` and `run start` adds `open_runs: [run_id]` for runs still `running` (keys
absent when none); `run start` neither closes nor refuses them (only the 24 h rule in `runs` above closes a run).

## Budget, score and trust (scan-finding/1)

- **Score.** `propose` fills `effort.score` from `size` (XS 1, S 2, M 4, L 7, XL 10) unless the judge set it, `risk`
  from `delivery_risk.blast` (low 2, medium 5, high 8) unless the judge set it, `category` from the lens
  (`model.mjs` `LENS_CATEGORY`; the judge may move a `technical` card to `product`, never a product lens's card to
  `technical`: `predict.mjs` `categoryOf` stores the lens default and the result carries `clamped: {category: {asked,
  stored}}`, counted as `clamped` in the summary), then `score` and `score_parts` with `scan-score/1`
  (`lib/scan-score.mjs`, a copy of the registry's helper). A card without `impact` is unscored: `score` absent.
- **Prediction.** `propose` records `predicted_verdict`, `predicted_why` and `predicted_by` before anyone sees the
  card (`lib/predict.mjs`): the judge's verdict, which every propose line must carry and the store never replaces.
  Only a line without one (flagged `warning: no-predicted-verdict`, counted as `unpredicted`) falls back to the
  closest decided precedent's (same lens, a shared anchor or two topic tokens; accepted -> accept, rejected ->
  reject, snoozed -> defer); with no precedent either the card has no prediction (absent; an older store's
  `:memory` `defer` with "no recorded decision on similar work" is read as absent by trust and `quality`, which
  report `coverage` beside the agreement). `predicted_why` names
  that precedent with its reason and note. The judge's own `predicted_why` gets it appended only when the text names
  no precedent (no 16-hex fp, not the found one's title), labelled `closest precedent` when its decision matches the
  verdict and `counter-precedent` when it contradicts it; `predicted_by` is `dowser-<lens>@<lens_version>:<model>` (`:memory` when
  the store derived it). Refreshed only while the card is a `candidate`, like the card text.
- **Budget.** `verify` ends with `lib/budget.mjs` `allocateRun` over the run's verified cards: each lens's top card is
  its MVP (`mvp` 1, `mvp_rule` `top-score`), the remaining slots go by score across lenses with at most the pack's
  `budget` (4) per lens and 16 per run (`--per-lens`, `--per-run`); run slots still free after that pass go to the
  highest-scored remaining cards of any lens, past the per-lens cap; every other card is `band` `reserve`. Order
  (in every pass): score desc (unscored last), confidence, evidence count, fp. A re-verify re-allocates.
- **Trust.** `lib/trust.mjs` replays the person's signals (`human:`/`forge:` moves to accepted, rejected, snoozed,
  never a `delegate:` verdict, and `triage_marks` sheet answers) per slice `<category>|<lens>|-|-`: every slice starts
  at L0; L0 -> L1 when 18 of the last 20 ranked cards the judge predicted `accept` were kept or accepted, at least 5 of
  them explicit (a verdict outranks a mark per card); a person's reject
  of a card `pretriaged_by: machine:dowser` drops the slice one level and resets its window. Ceiling L1 for every
  slice. Each change is a `trust_events` row. `ingest-verdicts` and `move` sync it and print `trust_events`;
  `trust [--slice]` reports it; `pretriage --run` is the L1 gate (marks ranked cards predicted `accept` in L1 slices,
  no status move). `model.DECIDER_GUARDS` is unchanged: `verified -> accepted` stays human-only.

## Proposal record (`dowser-proposal/2`)

- **Identity:** `fp`, `lens` (`opportunity|ux-friction|doc-drift|security-cra`), `kind`, `topic`, and
  `anchors[]`.
- **Card:** `title` (at most 80 chars), `rationale`, and `body`. The body is Markdown with `## Summary`,
  `## Description`, `## Flow`, `## Expected impact` and `## Evaluation`.
- **Evidence:** `evidence[]` of `{type: code|doc|git|ticket|page|goal|dep|sarif, ref, quote?, url?}`.
  `quote` is required for `code` and `doc`. A `url` must be an absolute `https://` URL.
- **Caps:** every free-text and list field has a length cap (`FIELD_LIMITS` in `skill/scripts/lib/model.mjs`,
  `maxLength`/`maxItems` in the schema; the table is in `docs/contracts/forge-mcp-2.md`). A line over a cap is
  refused with the field named, the same as `title`.
- **Sizing:** `effort{size: XS|S|M|L|XL, days_low?, days_high?, basis?[]}`, plus `confidence`
  (`low|medium|high`) and `confidence_why`.
- **Risk:** `doc_impact?[]` and `delivery_risk?{blast: low|medium|high, bus_factor?}`.
- **Supporting views:** `artifacts?[]`, at most 3, each `{kind: table|flow|before-after|matrix, message, alt,
  refs[], data}`. `refs` must name evidence refs on the same card. The kind-specific `data` shapes and
  caps are in `skill/references/cards.md` and the schema. The store keeps them in `artifacts_json`
  (store v4). A re-propose replaces them, the same as the other card fields.
- **Provenance:** `provenance{lens_version, model?, harness?, run_id?, focus?}`. `propose` always stamps
  `run_id` from `--run`, so the agent may omit it. A line carrying a different `run_id` is overwritten, not
  refused, and that line's output gets a `note`. `model`, `harness` and `focus` default from the run.
- **scan-finding/1 (judge):** `impact?` (1-10) with `impact_why`, `risk?` (1-10), `category?`
  (`technical|product`), `predicted_verdict?` (`accept|reject|defer`) with `predicted_why?`, `effort.score?` (1-10).
- **scan-finding/1 (store):** `score?`, `score_parts?` (`{impact, confidence_w, effort_div, risk_factor, formula}`),
  `band?` (`ranked|reserve`), `mvp?` (`true`, else omitted), `mvp_rule?`, `mvp_why?`, `predicted_by?`,
  `pretriaged_by?` (`machine:dowser`). Store-computed: a propose line that carries one is refused
  (`store-computed-field:<key>`); a pushed record carries them (wire mode).
- **Triage:** `status`, `reason?`, `note?`, `merged_into?`, `external_ref?`, `external_url?`,
  `decided_by` and `decided_at`. These are store-owned, so a propose line that carries one is
  invalid. `external_ref` is the Dowser inbox item (`DW-12`) and `external_url` links to it.

`issue_ref` and `issue_url` are store columns, not record fields. `ingest-verdicts` sets them from an
`accepted` verdict (an accepted verdict without them is `invalid`). The push never sends them, and `show`
prints them beside `external_ref` when present.

**Evidence key.** A `code` or `doc` item is identified by its path plus its whitespace-normalized quote,
as `<path>\n<quote>`. The path has forward slashes, no leading `./`, and no `:line` or `#L12`. The line is
only a hint, so a line shift is not new evidence. Every other type is identified by its trimmed `ref`.
"New evidence" anywhere in this document means a `(type, key)` the fingerprint never had.

**Absent values:** omit the key. `null` is never written, and `0` is never written for something
unmeasured. A missing `bus_factor` means it was not computed. A count of 0 is a real measurement.

## Statuses and transitions

```
(new) --propose--> candidate --verify--> verified --triage--> rejected(reason) | snoozed | merged(into) | pushed
                       \--verify--> dropped (note verify-failed:<ref> | ref-not-ingested:<type>:<ref> | no-checkable-evidence)
                                                                               pushed --Forge--> accepted | rejected | merged | snoozed
verified --> accepted (offline acceptance; decider kind human only)
snoozed  --> verified (unsnooze; or run start once snooze_until <= today, by skill:dowser) | candidate (resurfaced)
rejected --> candidate (resurfaced)
dropped  --> candidate (retry: propose added a new evidence key)
merged, accepted: terminal
```

Every move is a compare-and-set: `UPDATE proposals ... WHERE fp = ? AND status = ? RETURNING *`. It is
checked against `model.TRANSITIONS`, and each move appends one `transitions` row.

An illegal move, a stale `--from`, or an unknown fp is refused with exit 2. Stdout then carries
`{"error":"refused","fp","current","to"}`.

**Deciders** are `kind:name`:

- `human:<name>` for a person's call.
- `agent:<harness>` for the scanning agent, such as a same-work merge.
- `forge:<jira-user>` for verdicts pulled from Jira.
- `delegate:<name>` (`delegate:temper`) for a delegate's verdicts pulled from Jira: recorded by
  `dowser_verdicts_record` while a person had switched on delegated triage for the inbox in Dowser Settings. Not a
  person's decision: `show` marks its transitions `delegate: true`, and trust never counts it.
- `skill:dowser` and `skill:dowser-verify` for the store's own moves (creation, resurfacing, verify);
  `skill:dowser-sync` for moves the Forge ingest makes on its own (push results).
- `machine:dowser` decides no move: it is only the `pretriaged_by` mark of the L1 gate.
- A decider name may contain `:` so raw Atlassian account ids (`forge:712020:uuid`) pass; the kind is the text before the FIRST colon.

`model.DECIDER_GUARDS` restricts some moves by decider kind. `verified -> accepted` is allowed only for
`human:`. `pushed -> accepted` is open to every kind, because Forge verdicts arrive as `forge:` (or `delegate:`).
`verified -> rejected | snoozed` take `human:` or `forge:`; `pushed -> rejected | snoozed` also take `delegate:`,
which only ever arrives by `ingest-verdicts`. A guarded
move with the wrong kind is refused like an illegal one: exit 2, with the current status.

A reject needs a reason code: `false-positive`, `already-known`, `not-our-direction`, `not-worth-it`,
`wrong-size` or `other`. `other` also needs a note. A merge needs `--into <existing fp>`.

## Fingerprint (exact tier)

```
fp = sha256(lens | kind | normTopic | sortedUniqueNormAnchors.join(',')).hex[0:16]
```

- `kind` must be one of the lens's kinds, which come from the lens pack frontmatter: the CLI reads them from the
  packs (`propose`, `outbox`; a `--kinds <lens>=<k1,k2>` may only narrow them) and they are never hardcoded.
- `normTopic` is lowercase kebab with diacritics folded and quotes dropped. Every other non-alphanumeric
  run becomes one `-`.
- An anchor is normalized to forward slashes with no leading `./`. `:line[:col]` suffixes and `#L12`
  fragments are stripped, and `#symbol` is kept.
- Title and body wording never enter the fingerprint.

The near tier (`similar`, merge judgement) is WP2's: same-lens items sharing an anchor or two topic tokens (the
generic words in `GENERIC_TOKENS`, such as `docs`, `md`, `lens`, never count as shared tokens), and other-lens items
sharing a **symbol** anchor `path#symbol` (`cross_lens: true`); a shared whole-file anchor (`SKILL.md`) never makes a
cross-lens hit.

## propose outcomes

| outcome | when |
|---|---|
| `created` | new fp, inserted as `candidate` |
| `evidence-grew` | known fp and at least one new evidence key appended. The status is unchanged unless the item resurfaced (`resurfaced: {from, rule}`, now `candidate`). A `dropped` item with a new key always resurfaces |
| `suppressed` | fp is `snoozed` or `rejected` and the resurfacing rule did not fire (evidence is still appended) |
| `duplicate` | known fp, no new key; a re-asserted key or a line shift is a duplicate. A `dropped` item stays dropped |
| `invalid:<why>` | the line failed validation or fingerprinting; nothing written. Unparseable JSON is `invalid:json` |

A line may also carry `note` (the `provenance.run_id` overwrite). Card text is refreshed only while the item is a `candidate`, because a verified or pushed card is what a
person already saw.

## Resurfacing rule (D4)

`store.resurfaces(status, then, now)` is pure. `then` is the evidence snapshot when the item entered its
status, taken from that transition's `evidence_seq`. `now` is the snapshot after this proposal's refs were
appended.

`refs` counts distinct evidence keys.

- **snoozed:** any new evidence key (`now.refs > then.refs`) moves it to `candidate`.
- **dropped:** any new evidence key moves it to `candidate`, as a retry after a failed verify.
- **rejected:** a new evidence type AND `now.refs >= 2 * then.refs` moves it to `candidate`.
- Otherwise a snoozed or rejected item is `suppressed`.

## Verify (D8)

`verify --run <id>` checks every `candidate` whose `last_run_id` is the run. It checks only the evidence
the fingerprint's newest propose line carried (`store.assertedEvidence`), with that line's ref and line hint.
A quote an earlier line carried and the newest line no longer does is stale and is never re-checked. Every
such `code`/`doc` quote must be a whitespace-normalized substring of the file at the ref's path **at the run's
head commit** (the commit the pushed links point at), when the run has one git can read; otherwise (a root that is
not a git repo, or a head sha git no longer has) the current working tree is read. A quote found only in the
working tree, an uncommitted edit, fails as `uncommitted`: the card's links would show a file without it.

- With a `:line` hint, the result is `near-line` (within ±30 lines) or `in-file` (anywhere in the file). Each
  check's `line` is the line the quote was **found** on (the occurrence nearest the hint), `claimed_line` is the
  hint when it differs, and `drift` (the distance) flags a hint more than 3 lines off.
- If all quotes are found, the item becomes `verified`, and its bus factor is measured from git: the distinct
  author e-mails of the non-merge commits on its anchor paths in the 90 days before the run's head commit, written
  into `delivery_risk.bus_factor` (a measured value wins over the card's; no commit in the window keeps the card's).
  After the moves, `verify` allocates the run's slots ("Budget, score and trust" above) and prints the result as
  `allocation`, beside `per_lens`: `{<lens>: {emitted, verified, dropped}}` for the candidates this call checked.
- If any quote is missing (`quote-not-found`, `file-missing`, `uncommitted`, ...), the item becomes `dropped` with
  note `verify-failed:<ref>`.
- `ticket`, `page`, `goal` and `dep` refs must have been fetched by this run: each is looked up in the run's
  `sources_cache` (written by `ingest-sources` and `deps`). A ref that is not there drops the item with note
  `ref-not-ingested:<type>:<ref>`, so an unconnected run can never verify a card citing a ticket. When several
  refs fail, the first in evidence order names the note.
- A `verified` or `pushed` card the run re-proposed with new evidence is not moved (a person may have seen it).
  Only its new rows (newer than its verify move, not re-checked yet) are checked, by the same rules, and listed
  under `rechecked` as `checked` or `held` (with the note a drop would carry). `outbox` sends only checked
  evidence (`store.checkedEvidenceOf`), so a row that is held, or not checked yet, never reaches the inbox.
- `git` and `sarif` evidence is passed through as `unchecked`; the agent judges it. A card whose evidence is only
  `git`/`sarif` has nothing verify can check and is `dropped` with note `no-checkable-evidence`.

## Areas (`areas --run <id> [--top 40]`)

`areas` prints the `dowser_areas_push` arguments `{project_key, run_id, areas_json}`. It reads git and the
run row only, and writes nothing: not the store and not the repo.

- **Areas** are the directories at depth 1 and 2 (`src`, `src/checkout`) in the tree of the run's
  `head_sha`. A top-level file belongs to no area.
- **`files`** is the number of files under the path in that tree (`git ls-tree -r <head_sha>`), so it is
  always at least 1.
- **`churn_90d`** is the number of non-merge commits reachable from `head_sha` that touched the path, with
  a committer date in the 90 days before the head commit's own date (not the wall clock).
- **`authors_90d`** is the number of distinct author e-mails (case-insensitive) in those commits. It is
  omitted when `churn_90d` is 0, because nothing was measured.
- **`last_change`** is the committer date of the newest commit that touched the path. It is omitted when
  there is none.

One `git log <head_sha> --since=<head date - 90d> --name-only` pass over the whole repo gives churn,
authors and in-window `last_change` for every area. Only a kept area with no churn costs one more
`git log -1 <head_sha> -- <path>`, for its `last_change`. Areas are ranked by `churn_90d` (descending), then
`files` (descending), then path, and capped at `--top` (default 40, at most 200). A run without a head commit
is refused with exit 2 (`no-head`).

## Exit codes (every script)

| code | meaning |
|---|---|
| 0 | ok |
| 1 | partial: part of the input was invalid, refused or skipped, and the rest was applied (each item is reported, never dropped silently). `propose` (invalid lines), `ingest-push` (refused results), `ingest-verdicts` (unapplied verdicts), `ingest-sources` (skipped items), `ingest-direction` (skipped lenses) and `reflect ingest` (malformed entries) |
| 2 | bad input, or a refused move (stdout names the current status) |
| 3 | store or connection unavailable (`{"error":"unavailable"}`, an unwrapped SQLite error included), the command is not implemented yet (`{"error":"not-implemented","package":"WP2\|WP4"}`), or a Dowser bug: any other unexpected exception is `{"error":"internal"}` with its stack on stderr |
