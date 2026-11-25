# Territory dossier - Jira triage inbox (forge/src/core, forge/static/app/src)

Commit: 9b60614 - written 2026-11-25

All paths below are repo-relative. `forge/src/core/...` is the pure backend; `forge/static/app/src/...` is the
React Custom UI. Adapters (Forge SQL, Jira REST) are in `forge/src/adapters/`, entry points in `forge/src/index.js`.

## Why this area

Dowser finds what a product should build next: a local skill scans a repository through four lens packs
(Opportunity, UX friction and wellbeing, Doc drift, Security and CRA) and pushes verified, fingerprinted
proposals over a `rovo:mcp` server into a **triage inbox inside Jira** ("Dowser for Jira"). The product plan
says it plainly: "The triage inbox is the accented stage: it is where human judgment enters and where the
product learns" and "Triage quality, not scan quality, is the moat" (`docs/project-documentation.md:26`, `:46`).
It is also the **only part of Dowser a Codegeist judge will touch**: judges install from a sharing link, have no
local skill, and judging runs Jan 5 - Feb 3 2027; submission deadline is **Dec 22 2026** (27 days from this
dossier). Judging is 20% each on Impact, Innovation, Presentation, and others; ties break on Technological
Implementation (`docs/concepts/project-status-and-next-steps.md`, "Prize rules"). The judge's first click is
"Load the sample" (`forge/static/app/src/routes/inbox/FirstRun.jsx:18-30`). Heat: 116 commits touched these two
paths in the last 90 days (`git log --since=90.days --oneline -- forge/src/core forge/static/app/src | wc -l`),
the most of any area; most were hardening fixes, so churn here reads as investment, not trouble. The operator
chose this area.

## Who uses it, for what

- **A Codegeist judge** (stranger's Jira site, no coding agent): installs, opens Apps > Dowser, loads the sample,
  must "get it" in minutes and see evidence that the proposals are not brainstorm output. Judges need not watch
  past 3 minutes of the demo video.
- **A product owner / tech lead** on a software team: a scan lands 16 ranked cards (plus reserve) per run; the job
  is to decide each quickly and correctly (accept into a Jira issue, merge into a duplicate, reject with a reason
  that teaches the next scan, snooze until a date). Goal G-1 in the product: a scan triaged in under 10 minutes,
  measured as `deciding_minutes` on the Learning tab (`docs/forge-app.md:122-127`).
- **A coding agent** (Claude Code / Codex) on the other end of the MCP seam: pushes proposals, pulls verdicts,
  takes accepted work from a queue (`dowser_work_*`), and for the Temper loop may record delegated verdicts as
  `delegate:temper` when a person switched delegation on in Settings.
- **The Rovo agent** (`dowser-agent`): can list, explain and record verdicts (`via:rovo`); built, never tested live.

"Done well" = every verdict is cheap (context in place, keys), lands exactly once, survives refresh and retry,
and teaches the next scan.

## What it does today

**Entry points.** Custom UI resolvers `RESOLVERS` (`forge/src/core/app.mjs:265-319`) behind a per-module key
allowlist `MODULE_KEYS` (`app.mjs:372-377`, enforced at `forge/src/index.js:73`); 13 MCP tools `TOOLS`
(`app.mjs:154-176`); 3 Rovo actions `ROVO` (`app.mjs:445-452`); every call wrapped by `answer()` (`app.mjs:196-206`)
which maps errors to `{error, message}` with one redaction rule. Contract: `docs/contracts/forge-mcp-2.md`.

**Push (agent -> inbox)**, `forge/src/core/push.mjs`: validates project key, repo URL, <=4 MB / <=50 records per
call (`push.mjs:28`, `:57-67`); per record re-derives the fingerprint from lens|kind|topic|anchors and refuses a
mismatch (`checkRecord`, `push.mjs:111-136`). Idempotent on (project_key, fp); new items get a block of `DW-n`
numbers (`push.mjs:244-249`). Evidence is a union keyed by evidence hash, rows never deleted
(`store.mjs:507-522`). Run diff: `change_kind` is only `new`, `grew` or `reopened` (`store.mjs:18`); an unchanged
re-push writes nothing (`push.mjs:306-319`). A snoozed/rejected item reopens on a due dated snooze or when its
evidence grows (`settle`, `push.mjs:376-405`, CAS on status); an accepted item pushed again is marked recurred
(`push.mjs:284`, `:363`). There is **no "gone" / "no longer found" classification**.

**Listing**, `forge/src/core/cards.mjs`: keyset pages of 50 (`types.mjs:42`, `cards.mjs:237-293`); sort = newest
push, then lens MVP, then ranked before reserve, then score desc, confidence, evidence count, first seen
(`cards.mjs:211-216`); filters status (default open), lens, project, pretriaged, area (area filtered in memory,
`cards.mjs:243-271`). The card carries a delta / "why it's back" line (`cards.mjs:70-88`) and code links for
GitHub/Bitbucket (`cards.mjs:35-48`).

**Verdicts**, `forge/src/core/verdicts.mjs` (Forge SQL has **no transactions**, one statement per request):
- `decide` (`verdicts.mjs:123-149`): one guarded `UPDATE ... WHERE status='open'` (compare-and-set), then append
  to the verdict log; a failed append is repaired by `repairVerdicts` (`verdicts.mjs:101-112`, grace 60 s) before
  each pull.
- Accept (`verdicts.mjs:170-238`): claim with 120 s timeout, create the Jira issue (ADF description from
  `adf.mjs:202`), stamp the issue key on the row before the decision so a retry reuses it, then write indexed
  Jira issue properties (`issue-property.mjs`) for JQL/boards/Automation.
- Merge (`verdicts.mjs:411-439`): into a Jira key (one comment, guarded by `merge_comment_on`) or into another
  item of the same inbox.
- Reject (`verdicts.mjs:362-369`): closed `REASONS` list, note required for `other`.
- Snooze (`verdicts.mjs:397-401`): optional date after today.
- Bulk: up to 200 refs, validated all-or-nothing, set-based CAS (`verdicts.mjs:246-261`, `:306-353`); 50 refs
  cost 11 statements.
- Pull to the skill (`pullVerdicts`, `verdicts.mjs:469-495`): cursor by seq, <=200 per page, stops at a gap
  younger than the grace period.
- Delegated triage (`forge/src/core/delegate.mjs`): per-UTC-day caps counted from the verdict log, <=50 per
  call, 15 s budget; decider `delegate:temper`.

**The inbox screen** (`forge/static/app/src/routes/inbox/`): reducer + hooks (`index.jsx`). One `<section>` per
push, "Push of <time>" with new/grew/reopened counts and a SHA tooltip (`InboxList.jsx:100-110`); MVPs then ranked;
reserve collapsed under "N in reserve" (`InboxList.jsx:42-50`, `:87-98`). Row: checkbox, title, lens, ref,
MVP/New/Grew/Reopened/Pre-triaged marks, score, effort, confidence pips, evidence meter (`parts.jsx:42-61`).
Reading pane with decision bar (`ReadingPane.jsx:25-46`); detail facts grid (`Detail.jsx:98-146`): score with its
breakdown `10 x impact x confidence_w / effort_div x risk_factor`, impact and why, **predicted verdict with
predicted_by and why**, effort (size, days, basis), confidence and why, evidence strength, delivery risk (blast,
bus factor), doc impact; evidence quotes as code blocks with "New" marks (`Detail.jsx:33-55`); supporting
artifacts (table / flow / before-after / matrix, `components/Artifact.jsx:28-47`); triage history fetched lazily
(`index.jsx:42-66`).
- Keyboard-only triage end to end: `j/k`, `x` check, `a` accept, `m` merge, `r` reject (bulk when checked), `s`
  snooze, `u` undo, `?` help, `1-6` reject reason, Ctrl+Enter confirm (`useInboxKeys.js:28-77`). Roving tabindex,
  selection advances after a decision (`triage.js:79-101`).
- Undo: reject and snooze wait in a client-side 6 s commit window (`components/useCommitWindow.js:8`), paused
  on hover/focus, flushed on hide/unload/unmount. Accept and Merge commit immediately
  (`InboxDialogs.jsx:1-2`). There is no server-side reversal of a verdict.
- Bulk bar: Reject (one reason for all) and Snooze (one date) only; no bulk Accept or Merge
  (`InboxList.jsx:65-81`).
- Accept dialog with project/type pre-filled and a full issue preview rendered from the same ADF builder
  (`dialogs.jsx:33-186`); Merge dialog searches every page of open and accepted cards (`dialogs.jsx:194-290`).
- Deep link `?ref=DW-n` and `?project=&lens=&area=` (`components/deeplink.js:15-50`).

**Other surfaces in the area.** Opportunity map: area x lens heat grid linking into filtered inbox, effort vs
confidence plot (`routes/map/`). Learning tab "What Dowser learned" (`routes/reflect/index.jsx`): digest, "Needs
you" (rule offers after repeated rejections, outcome ratings Right/Partly/Wrong), lens yield, reject-reason bars,
scan retro, trust slices (trust is shown, never used in a decision, `reflect.mjs:136-138`). Jira issue panel
"Dowser evidence" (`routes/panel/index.jsx`), Confluence byline and doc-drift banner with "Draft the fix"
(`doc-drift.mjs`). Settings: accept target, delegated triage, lens direction, connect-agent checklist.

**First run.** No inbox -> three cards: load the sample, connect a coding agent (SetupChecklist, counts tool calls
from the `tool_calls` table), scan your own repository (`FirstRun.jsx:44-86`). The sample is a real Dowser scan of
Dowser's own public repo (`forge/src/sample/self-scan.json`, **6 proposals**, commit 414e6ed, scanned
2026-11-04), replayed through the real push code into the reserved inbox `dowser-sample`; Accept there creates a
real issue labelled `dowser-sample` (`components/SampleStrip.jsx:64-121`).

**What it does unusually well** (the strengths to evolve):
1. Every card is evidence-first and verified: quotes checked against the repo by the skill, fingerprints
   re-derived on push, score shown with its full formula and inputs, and a **predicted verdict with its reason**.
2. Correctness under a database without transactions: CAS status moves, claim-before-create on Accept, append-only
   evidence and verdict logs with repair - retries never file a duplicate issue.
3. Verdicts are training signal: reasons are a closed vocabulary that the skill turns into rules; outcome ratings
   and recurrence close the loop; Jira issue properties make Dowser facts queryable by JQL/Automation.
4. A fast keyboard triage surface with run-diff grouping, MVP-per-lens ordering, reserve, undo window.
5. The MCP seam is two-way: the same inbox feeds a coding agent's work queue (`work.mjs`) and delegated triage.

## Measured state

- Forge tests: **301 pass, 0 fail** (`npm run forge:test`, run 2026-11-25 at 9b60614, 3.4 s).
- e2e coverage ratchet: **67 of 67** resolver keys / routes / ids covered, baseline empty
  (`npm run e2e:coverage`, 2026-11-25).
- Code size: forge-core 30 files / 6,926 lines, forge-ui 57 files / 6,840 lines; 39 functions over the
  long-function line repo-wide (`node tools/quality-snapshot.mjs`, 2026-11-25 at 9b60614).
- Temper stability bar (`docs/evals/temper/modules.json`, 2026-11-07): forge-core not met (live UAT specs ran
  fewer than 3 times); inbox-ui not met (`uat: unverifiable: no live results (npm run e2e:live)`).
- Statement costs (`docs/forge-app.md:77-79`): push of a card with 3 evidence ~12 statements, unchanged re-push ~7,
  an inbox page under 10.
- Dogfood signal: in the 10-wave self-scan campaign 65 of 65 cards were real; verdicts 58 accepted, 3 snoozed,
  2 merged, 2 rejected; the report notes the agent's acceptance rate is above a real team's and "rejections are
  Dowser's only negative signal" (`docs/evals/campaign/REPORT.md:12-17`, `:80-81`).
- Temper days 2026-11-05/06 ran delegated triage across three inboxes (dowser, bp, personas), hitting the daily
  accept cap each day with real cards carried over (`docs/evals/temper/2026-11-06.md:5-14`).
- Not measured: real human deciding time per card, accept rate of a real (non-agent) team, judge time-to-first-
  insight, the live Rovo path, production install (development environment only per the status doc).

## Recent history

- 2026-10-29/30 hardening campaign (10 waves) and 2026-11-04..06 Temper days produced most of the 116 commits:
  set-based push/list/bulk (perf), claim-before-create Accept, undo window, keyboard focus fixes (DOW-26), Merge
  dialog over every page, issue properties for JQL, delivery truth from Jira issue events and recurrence, agent
  work queue, delegated triage, Confluence doc-drift closure (page index, Draft the fix, banner), judge first-run
  with the sample. Since 2026-11-07 only dependency bumps (Temper paused by the operator).
- Already built - do not re-propose: undo for reject/snooze (commit window), account-id -> display names,
  markdown preview in Accept, per-call structured logs, "NEW" label only on open cards, bulk reject/snooze,
  keyboard triage, deep links, sample inbox, setup checklist, issue properties, work queue, delegated triage.
- Directions decided against: running the scan on Forge, BYOM, CI webtrigger, code access from Forge
  ("dropped by design": the scan runs locally); Atlaskit components in Custom UI (CSP risk from runtime-injected
  styles; styling uses ADS token CSS variables). A batch approve over agent recommendations was snoozed in
  Temper as "a consent design for the owner" (DW-104, bp inbox, `docs/evals/temper/2026-11-06.md:349`).
  Acceptance stays human: per-slice trust has a ceiling of L1 (status doc, "finding contract").

## Known limits and open questions

- No server-side reversal of a verdict: Accept and Merge cannot be undone at all (`InboxDialogs.jsx:1-2`).
- No "gone" signal: an item the latest scan no longer finds stays open forever; only snooze/reject/merge exits.
- The predicted verdict is displayed but never used to order, group or pre-decide anything in the UI.
- No free-text search of the queue; the only search is inside the Merge dialog (`dialogs.jsx:220-225`).
- Toolbar counts ignore lens/area/pretriaged filters ("Counts: whole inbox", `Toolbar.jsx:44-46`).
- Bulk covers reject/snooze only, one reason for all.
- The sample is 6 cards from one scan; the judge sees no second push, so run-diff (New/Grew/Reopened), recurrence
  and the Learning tab start nearly empty.
- Trust slices are display-only (`reflect.mjs:136-138`).
- Live gap 5 still open: `decided_by` from Rovo and merge into an existing Jira key not exercised live.
- The status doc's next steps still list production deploy, a clean second site, live Rovo test and a demo video.
- Shape inference for MCP tool calls is ambiguous without `rules_json` / `lens` (`app.mjs:483-488`).
- Open question: what does a judge need to see in the first 3 minutes to believe the product, and does the inbox
  as built show it?

## Knowledge registry (the standard this repo subscribes to)

`.ai/registry-map.json` has a context `forge-app` with **no paths** (stats: `deadContexts: 1`): this area is
**declared but unmapped**, so no pair states exist. The governing subjects, from a direct registry query:

- **software-engineering/triage-queues** (golden path; techniques `source-normalization`,
  `queue-ordering-and-identity`, `verdict-writeback`, `focus-mode`, `bulk-triage`, `queue-lifecycle`). Its four
  walls: one item contract; the actionable predicate ("admit an item only if a human decision changes its
  outcome", and it must arrive with the context to judge it); ordering is policy and identity survives mutation;
  the verdict must land. Hygiene: "a queue must tend toward empty" - every item has a named exit at entry
  (verdict, dedup merge, or expiry to a safe terminal state). Economics: "let resolution feed back - a source
  whose items are dismissed at 95% for a month is failing the predicate; record verdicts per source". Bulk: the
  confirmation "count carries its predicate" and bulk-accept earns more friction than bulk-dismiss. Lifecycle: a
  recurrence of a resolved item must reopen visibly or open new, never fold silently. Focus mode: one item at a
  time, full context, verdicts on keys, the verdict targets what the operator saw.
- **software-engineering/batch-undo-commit-window** (techniques `deferred-write-window`,
  `single-pending-batch-invariant`, `freeze-refresh-during-window`, `flush-on-teardown`, `bounded-fanout-commit`,
  `partial-failure-reselect`): the 6 s window here is this pattern.
- Also relevant: `hitl-approval` (review queues; delegated triage is a gate-like path), `keyboard-shortcuts`,
  `async-ui-states`, `undo-history`, `agent-memory/memory-governance` (who may make the agent believe a rule).
Known deviations recorded in the map: none (the context is unmapped). Seats may name the technique a proposal
serves.

## Constraints

From `AGENTS.md` Rules (binding):
- Plain ESM `.mjs` with `// @ts-check` and JSDoc. Zero runtime dependencies beyond what is installed: the Forge
  backend has only `@forge/api`, `@forge/resolver`, `@forge/sql`; the Custom UI only `@forge/bridge`, `react`,
  `react-dom`. Node 22.13+.
- A scan never writes into the scanned repository. Store writes (skill side) go through `skill/scripts/dowser.mjs`
  only. **Every status move is compare-and-set. `evidence` and `transitions` are append-only.**
- Absent values: omit the key. Never write `null`, never write `0` for something unmeasured.
- Strings are English only. Card copy lives in the lens packs and `SKILL.md`, not in scripts.
- `forge/src/shared/` holds byte copies of the skill's pure modules (`npm run forge:check-shared` enforces).
- Gates: `npm run forge:typecheck`, `npm run forge:test`, `npm run forge:check-shared`, `npm run forge:build-ui`
  and a fixture render of any changed screen (`npm --prefix forge/static/app run dev:fixture`).

Platform: Forge SQL has no transactions (one statement per request; design with CAS, UNIQUE, repair). Custom UI
runs in an iframe under a CSP; no Atlaskit (use ADS token CSS variables). Forge invocations have time limits;
resolvers must stay within a few statements. The MCP contract `forge-mcp-2` may only change additively. Acceptance
stays human (trust ceiling L1); delegated triage is refused unless a person enabled it in Settings.

Schedule: 27 days to the Dec 22 submission; the last week is freeze, video and clean-site install. Prefer moves a
small team can land and verify in days to two weeks.

Out of scope for this hunt (sibling hunts own them): the skill's lenses, scan quality and ranking (`scan-engine`);
the skill-side verdict -> memory -> next-scan loop in `skill/scripts/lib/` (`triage-memory`). Proposals may
consume what those produce through the existing contract, but should change the Forge app.
