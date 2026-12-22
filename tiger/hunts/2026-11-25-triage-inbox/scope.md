# Scope - triage-inbox (2026-11-25)

**Thesis:** Turn the Jira inbox from a list you decide into a loop that answers back: Dowser's calls are scored
against your verdicts, every card is re-read against the code, and a judge closes that loop on the sample without
a coding agent.

Council: 3 live seats (codex gpt-6.2-astra, claude-opus-5-5, claude-fable-5-2), 2 rounds, 20 proposals. Judge:
claude-opus-5-5. Not approved: the operator chooses. Nothing below is built until it is ticked.

Registry: `software-engineering` declared; this area is **unmapped** (`.ai/registry-map.json` context `forge-app`
has no paths). Standards were read directly: `triage-queues` (golden path + techniques) and
`batch-undo-commit-window`.

## Core (build order)

### C1 - "Did Dowser call it?": Forge scores its predictions against people's verdicts
- **Outcome:** after deciding, a person (and a judge after six sample verdicts) sees per lens how often Dowser's
  predicted verdict matched theirs, split into overrated / underrated, with the newest misses showing Dowser's why
  beside the person's reason. Today the prediction is printed (`Detail.jsx:111-120`) and thrown away.
- **Change:** `forge/src/sql/migrations.mjs` (v036: nullable `verdicts.predicted_verdict`, one-time backfill from
  `proposals.record_json`), `forge/src/core/verdicts.mjs` (`appendVerdict` / `appendVerdicts` stamp the
  prediction at decision time, so a later re-push cannot change what was scored), `forge/src/core/reflect.mjs`
  (`reflect.data.prediction`: one grouped read; people only, `delegate:%` apart, merges out; counts, no
  percentage below n = 5), `routes/reflect/index.jsx` (section beside Trust), `components/SampleStrip.jsx` (one
  line after the last sample decision). Never shown in the decision bar; L1 ceiling unchanged.
- **Effort:** S. **Depends on:** none.
- **Verify:** core test: 6 verdicts against known predictions, 2 contrary -> `{n: 6, agreed: 4}` with both
  misses and `predicted_why`; delegate verdicts change n by 0; a re-push that changes a card's prediction after
  its verdict leaves the score unchanged. Fixture render of Learning and the sample strip. Backfill gives a figure
  for the existing dowser / bp / personas inboxes on day one.
- **Sources:** P06 (lead), P17. **standard:** triage-queues/queue-lifecycle (resolution recording; "let resolution
  feed back").

### C3 - Code state on every card: which quotes are no longer in the code
- **Outcome:** any card with a code re-check (not only accepted ones) says "k of n quoted lines still in the code
  at <sha7>", and each quote that is gone is marked "Not in the code at <sha>" the way new evidence is marked
  "New". No automatic close, no "fixed" word.
- **Change:** `forge/src/core/delivery.mjs` (`storeCodeDeliveries` drops the `status = 'accepted'` filter at
  `:116`; accepts an optional per-entry `gone` list of evidence keys, additive to forge-mcp-2),
  `docs/contracts/forge-mcp-2.md` (the optional key), migration (nullable `deliveries.code_gone`),
  `forge/src/core/cards.mjs` (one `IN` read of the page's delivery rows; card gains code_found / code_total /
  code_at and evidence items gain `gone`, omitted when absent), `routes/inbox/Detail.jsx`, `parts.jsx` (row mark
  "Code changed"), `dev/fixture.js`.
- **Effort:** M. **Depends on:** none (real inboxes show it for accepted cards until the skill exports re-checks
  for open cards: triage-memory hunt).
- **Verify:** core tests: a deliveries entry with `gone` for an open fp is stored; `inbox.list` returns found /
  total on that card and `gone` on exactly those evidence items; an inbox page stays under 10 statements
  (statement-count test). Fixture: a card shows the line and the marked quotes.
- **Sources:** P15 (lead, slice 1), P09, P17. **standard:** triage-queues/focus-mode (full context in place).

### C2 - The sample's second act: "Run the next scan" replays a later real scan onto the judge's verdicts
- **Outcome:** after deciding sample cards, a judge presses "Run the next scan" and a second push group arrives
  that reacts to their own decisions: rejections hold, a snoozed card whose evidence grew comes back Reopened with
  its why-it-is-back line, new cards arrive with New counts, every run-1 card shows its code state (C3), and
  Learning draws the two-push retro trend and C1's score. Copy says plainly: "a later real scan of the same
  repository, recorded on <date> at <sha>, before your decisions".
- **Change:** `tools/sample-capture.mjs` (bundle `dowser-sample/2`: ordered runs; run 2 always carries
  `deliveries_json` with per-quote `gone` for all six run-1 fps, computed with the skill's findQuote at run 2's
  head; refuses to write when that re-check does not cover every run-1 fp, and reports fp overlap),
  `forge/src/sample/self-scan.json` (re-captured), `forge/src/core/sample.mjs` (`sample.load` keeps run 1; new
  inbox resolver `sample.next` replays the next run whose run_id is not in `pushes`, budgeted and resumable, then
  `reflectSync({deliveries_json})`; a repeat answers `already`), `forge/src/core/app.mjs` (`RESOLVERS`,
  `MODULE_KEYS`), `components/SampleStrip.jsx` and `routes/inbox/states.jsx` (button and one-line summary built
  from push results), e2e coverage tag for the new key.
- **Effort:** M (needs one real scan of the public repo from the same dogfood store, about $5-7 at the
  campaign's incremental cost). **Depends on:** C3 (code state on non-accepted cards), C1 (strip score).
- **Verify:** e2e local project on the real core: load the sample; reject A, snooze B, accept C; call
  `sample.next`. A stays rejected with no new group; a second "Push of" header appears with counts; each of the
  six run-1 cards carries code_found / code_total / code_at; `reflect.data` returns two pushes so the retro shows
  a trend; B is Reopened with a delta line if scan 2 grew it. A second `sample.next` answers `already` and writes
  no row. Number: behaviours a judge reaches without a coding agent (second push group, code state on a
  non-accepted card, retro trend, agreement figure) go from 0 of 4 to 4 of 4. Re-measure the quote re-check at
  the captured commit before building (seats measured 4 partly / 2 present / 0 resolved at 9b60614).
- **Sources:** P01 (lead), P07, P17, P15 step 5. **standard:** triage-queues/queue-lifecycle (a recurrence
  reopens visibly, never folds silently).

## Supporting

### S3 - Show what the scan checked and what would change its verdict
- **Outcome:** the reading pane shows the card's Method and Falsified-if lines in the producer's words, labelled
  "What the scan checked" and "What would change this verdict", before the predicted verdict; today they sit in
  the collapsed Full write-up (`Detail.jsx:155-160`).
- **Change:** `components/labels.js` (pure `evaluationLines(body)` beside `bodyParts`), `routes/inbox/Detail.jsx`,
  a unit test. Cards without the lines keep today's layout.
- **Effort:** S. **Depends on:** none.
- **Verify:** all six sample cards show both lines without opening Full write-up (fixture); a body without an
  Evaluation section renders unchanged; the installer card's "no write failure was reproduced" is shown verbatim.
- **Sources:** P11 (lead). **standard:** triage-queues/focus-mode (an item arrives with the context to judge it).

### S2 - Merged findings reach the Jira issue's Dowser panel
- **Outcome:** a teammate opening an existing Jira issue that cards were merged into sees those findings and their
  evidence (including evidence added by later scans) in the "Dowser evidence" panel; today `panelForIssue` reads
  only `issue_ref` (`cards.mjs:347-353`), so merged cards are invisible there.
- **Change:** `forge/src/core/cards.mjs` (`panelForIssue` also reads `merged_into = ?`, filtered by inbox access
  before titles or counts), `forge/src/core/app.mjs` (`panel.forIssue` access filter over several cards),
  `routes/panel/index.jsx` (list of findings).
- **Effort:** S. **Depends on:** none.
- **Verify:** core test: merge two cards into SHOP-17, push a new quote on one fp; `panel.forIssue` returns both
  findings and the new quote; a caller who may open only one inbox sees exactly one. Live: closes status-doc gap
  5 (merge into an existing Jira key) on the dev site.
- **Sources:** P19 (lead). **standard:** triage-queues/verdict-writeback (the decision must land where the owner
  looks).

### S1 - "Possibly already in Jira": look-alike issues on the card, merge in one key
- **Outcome:** while reading a card the person sees up to three issues from the inbox's Jira project (open, or
  resolved in the last 90 days) that look like the same work, plus ticket evidence the card cites; `m` then `1-3`
  merges into one through the existing exactly-once merge path. Today a Jira target is a typed key from memory.
- **Change:** new read-only inbox resolver `jira.related {ref}` in `forge/src/core/sources.mjs` + `app.mjs`
  (terms from title/topic, `textClause`, scoped JQL, run as the user through `deps.sources.tickets`, a pure
  ranking with a two-shared-term floor, at most 3), `routes/inbox/index.jsx` (lazy fetch like history, 180 ms,
  cached), `ReadingPane.jsx`, `dialogs.jsx` (Merge lists them with an explicit Jira target type, so `DW-17` is
  never ambiguous), `useInboxKeys.js`.
- **Effort:** M. **Depends on:** S2 (a merge into Jira must then be visible on the issue).
- **Verify:** core test with the fake Jira: a card titled like SHOP-7 returns SHOP-7 first; an unrelated card
  returns none; an issue in a project the caller cannot browse never appears. Fixture: `m` `1` sends
  `verdict.merge` with SHOP-7. Live on the dev site with seeded tickets: of 10 seeded duplicates at least 8 show
  their issue in the top 3; of 10 unrelated cards at most 2 show any.
- **Sources:** P03 (lead), P08, P19. **standard:** triage-queues/queue-lifecycle (a dedup merge is a named exit).

### S4 - Accept creates the issue the owner previewed
- **Outcome:** if a push revised the card while the Accept preview was open, confirming shows what changed and
  asks again instead of filing different content; an identical re-push needs no reconfirmation.
- **Change:** `forge/src/core/cards.mjs` (a content revision derived from title, body and evidence keys, not
  timestamps or badges), `forge/src/core/verdicts.mjs` (`accept` takes the revision and refuses a mismatch
  before the claim with a `bad-input` naming the change), `routes/inbox/dialogs.jsx` (keeps project, type and
  note; shows the change).
- **Effort:** M. **Depends on:** none.
- **Verify:** core test: read card at title A, push the same fp at title B, accept with revision A -> zero issues
  created and the change named; accept with revision B -> one issue titled B; an identical re-push between read
  and accept creates one issue with no reconfirmation; existing retry tests (stamped issue key reused) still pass.
- **Sources:** P13 (lead). **standard:** triage-queues/focus-mode ("the verdict targets what the operator saw").

## Leaps

### L1 - Ask for proof: a doubt becomes an MCP task and comes back as an answer
- **Outcome:** a reviewer presses `q` on a plausible but unproven card; it is snoozed as an ask whose question is
  pre-filled from the card's falsifier (S3). A connected coding agent lists open asks over MCP, runs the check in
  the repository, and answers with new evidence on the same fp or a `dowser_work_report` (done: answered, or
  blocked: cannot check locally). The card reopens with "Answer to your check: ...", labelled as the agent's word
  unless evidence was pushed. The two-way MCP use the bonus track rewards.
- **Change:** migration (nullable `ask` on proposals and verdicts), `verdicts.mjs` (`snooze` with `ask`, note
  required), `work.mjs` (`queue: 'questions'`; `workGet` serves an ask; `workReport` on an ask reopens it by CAS
  on `status = 'snoozed'`), `push.mjs` (unrelated growth reopens as today; the ask stays attached), `labels.js`
  (`deltaLine` ask variant), `dialogs.jsx`, `useInboxKeys.js`, `docs/contracts/forge-mcp-2.md` (additive keys),
  `tools/mock-forge-mcp.mjs` (the seam's executable spec). The skill-side procedure paragraph belongs to the
  triage-memory / scan-engine hunts.
- **Effort:** M. **Depends on:** S3.
- **Verify:** core tests: ask + note -> `dowser_work_list {queue: 'questions'}` lists it with the falsifier;
  `dowser_work_report {ref, status: 'blocked', note}` reopens it with change_kind reopened and a delta naming
  question and answer, and the queue no longer lists it; a second identical report changes nothing; an ask
  without a note is `bad-input`. local-forge e2e: the loop through HTTP (person) and stdio MCP (scripted agent).
- **Sources:** P18 (lead), P04, P20. **standard:** none.

### L2 - Seal the prediction until you decide, and score blind against seen
- **Outcome:** on an open card the Predicted row reads "Dowser has a call on this card" with Show on one key;
  verdicts carry a blind flag; C1's score splits blind and seen agreement (and by checking method), so the
  inbox measures calibration rather than anchoring. A per-inbox setting; off by default.
- **Change:** `Detail.jsx`, `useVerdicts.js` and the four verdict resolvers (optional `blind`), migration
  (nullable `verdicts.blind`, omitted for Rovo / delegate / older verdicts), `reflect.mjs` (C1 gains the blind
  axis and method axis), `verdicts_pull` optional key (additive), Settings toggle.
- **Effort:** M. **Depends on:** C1, S3 (the two test lines replace the context the seal removes).
- **Verify:** core test: three of six verdicts sent blind -> calls report blind 3 and agreement per axis; Rovo
  and delegate verdicts never carry `blind`. Live: after 20 human verdicts on a dogfood inbox both figures exist
  and median `deciding_minutes` per push has not risen by more than 20%. Note: sealing deliberately removes
  context, in tension with triage-queues focus-mode; that is why it is a setting and a leap.
- **Sources:** P02 (lead), P16. **standard:** none.

## Dependency order

C1 -> C3 -> C2 (core); S3 -> S2 -> S1 -> S4 (supporting, S3/S2/S4 are independent); L1 after S3; L2 after C1
and S3. Hot files shared by several items: `Detail.jsx` (C3, S3, L2), `cards.mjs` (C3, S2, S4),
`verdicts.mjs` (C1, S4, L1, L2), migrations (C1, C3, L1, L2): one builder lane per hot file.

## Left out

- **P05 capacity cut line / P12 compare plans:** planning judgments the inbox does not own; evidence is only the
  agent's own over-acceptance. Revisit with a real team's accept rate.
- **P09 / P15 `fixed` status:** 0 of 6 sample cards measured `resolved` at 9b60614; a new terminal status widens the
  status vocabulary for no exits on today's data. Backlog until real inboxes export re-checks of open cards.
- **P10 decision ledger / CRA register:** L effort, compliance overclaim risk, and it stands on C3. Post-Dec-22.
- **P14 curated past fix:** a staged one-off; C2/C3 show the same on the judge's own cards with real data.
- **Skill-side halves** (exporting re-checks of open cards; the agent procedure for answering asks): belong to the
  triage-memory and scan-engine hunts.
