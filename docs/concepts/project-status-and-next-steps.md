# Dowser - project status and next steps

As of 2026-11-04 (week 2 of the 8-week plan in `docs/project-documentation.md`; Codegeist deadline
Dec 22, 2026, 12:00 PST). Written for a fresh session that picks the work up with no other context.
Read this first, then `AGENTS.md`, then the documents it points to.

## Changed on 2026-12-22: the Backlog check leads

The product's front door is now the **Backlog check**: it reads a public GitHub repository for each open Jira ticket and says
which tickets are already done, with quoted lines that a program found in the file. The inbox and the skill described below are
the second half: what the backlog does not name yet.

- Engine: `forge/src/core/audit/` (contract in `types.mjs`). Page: `forge/static/app/src/routes/check/`. Small surfaces (issue
  panel, issue action, gadget): `routes/presence/`. Design and limits: `docs/forge-app.md`.
- Measured once on 84 held-out cases: 75 right, 3 of 42 unfinished tickets called done. The bar was 5%, so **closing stays off**
  (`CLOSE_BAR_MET` in `apply.mjs`). What has to happen first: `tools/audit-eval/README.md`.
- The app calls GitHub, so it is no longer eligible for Runs on Atlassian. Private code cannot be read.
- Submission text: `docs/concepts/codegeist-submission.md`, last section. Film: `film/check/`.

Everything below is the state of 2026-11-04.

## Where the project stands

Dowser runs as two halves joined by one contract:

- **The local skill** (`skill/`): runs inside Claude Code or Codex against a checked-out repository,
  scans it through four lens packs, verifies every quoted evidence string, and keeps triage memory in
  `~/.dowser/`. Shipped.
- **The Forge app "Dowser for Jira"** (`forge/`): receives verified proposals over a `rovo:mcp`
  server, shows them in a Jira triage inbox, creates the Jira issue on Accept, and returns every
  verdict to the skill. Built, deployed to the development environment, and verified end to end on
  a live site.
- **The seam**: `docs/contracts/forge-mcp-2.md` (thirteen tools: the original six plus
  `dowser_reflect_sync`, `dowser_direction_get`, `dowser_memory_pull`, the work queue and `dowser_verdicts_record`,
  delegated triage for the Temper loop, refused unless a person switched it on in Settings; scalar inputs). `tools/mock-forge-mcp.mjs`
  is its executable spec for tests; `tools/forge-live-e2e.mjs` drives the live app.
- **The finding contract** `scan-finding/1` (`docs/contracts/scan-finding-1.md`, shared with the
  registry's scan-sweep and lens-scan): cards carry impact, a stored `scan-score/1` score with its
  breakdown, a budget enforced in code at `verify` (MVP per lens, 4 ranked per lens in the first
  pass, then free slots of the 16 per run to the best remaining cards of any lens, the rest in
  reserve), the lens judge's predicted verdict with its reason (quoting the closest precedent when
  there is one), and per-slice trust (technical slices start at L1, product slices earn it; the
  store pre-triages at L1; ceiling L1, acceptance stays human). Records are `dowser-proposal/2`;
  store v6; Forge SQL v019-v023. `tools/lens-eval.mjs` scores `recall_at_budget` on the ranked band
  (`budget_scope: ranked`, reserve-only finds under `reserve_hits`). Open: the 0.3.2 packs are
  unmeasured.

Gates on `master`: root `npm run typecheck` clean and `npm test` green; `npm run forge:typecheck`
clean, `npm run forge:test` green, `npm run forge:check-shared` clean, `npm run forge:build-ui` green
(test counts change every wave; `node tools/quality-snapshot.mjs` prints the current ones)). A change under `forge/static/app/` also needs
the changed screen rendered and exercised in the fixture UI (`npm --prefix forge/static/app run dev:fixture`):
`forge:typecheck` now checks `static/app` too (checkJs with `strictNullChecks`, not full strict), which catches an
undefined name or a wrong import, but neither it nor a green build catches a runtime-only failure.

The ten-wave hardening campaign, in which Dowser scanned itself and the agent played the team, is
finished (2026-10-29/30): `docs/evals/campaign/REPORT.md` is its final report, `README.md` beside it
the protocol and `wave-01.md` to `wave-10.md` the waves.

## Reconciliation against the original plan

The product plan (`docs/project-documentation.md`) assumed scanning would run on Forge. The first
design spark moved the scan to the user's machine; the second built the Forge half. The table maps
each planned item to what exists.

| Planned item | Status | Notes |
| --- | --- | --- |
| Triage inbox (Jira global page) | Done, live-verified | Run-diff groups, Accept / Merge / Reject / Snooze, deep link `?ref=DW-n`, pages of 50 |
| Evidence panel (Jira issue panel) | Done, live-verified | Opened from the issue's "View app actions" menu as "Dowser evidence" |
| Doc impact (Confluence) | Done, live-verified | Byline item on every page; lists proposals whose evidence or `doc_impact` names the page |
| Opportunity map | Done, live-verified | Lens x area heat table (each non-empty cell links to the inbox filtered by area and lens; the link is fixture-verified, not yet live), churn / authors / bus-factor flag, effort vs confidence plot |
| Coding-agent tools (`rovo:mcp` + skill.md) | Done, live-verified | Claude Code connected over OAuth; push, pull and areas round trip proven |
| Rovo agent + actions + rovo:skill | Built, NOT tested live | `dowser-agent` can list, explain and record verdicts (`via:rovo`) |
| Teamwork Graph goals (read) | Built, BLOCKED | Needs Atlassian to allowlist the app id; the tool answers `unavailable` until then |
| TWG write (findings into the graph) | Not built | Non-goal of the Forge spark; the TWG bonus track accepts read OR write |
| Scan pipeline on Forge, BYOM, CI webtrigger, code access from Forge | Dropped by design | The scan runs locally through the skill (decision D1/D11 of the local-scan spark) |
| Lenses 1-4 (Opportunity, UX friction, Doc drift, Security and CRA) | Done | `skill/lenses/` |
| Lenses 5-6 (Tech debt, Decision consistency) | Not started | Planned as prompt packs on the same template engine; Dec 1 gate allows stubs |
| Lens 7 Delivery risk | Partial | Map shows churn, authors and bus factor. Every lens fills the per-proposal `delivery_risk` (`blast` always, `bus_factor` when counted; `references/cards.md`); no lens of its own yet |
| Proposal model (fingerprint, evidence, effort, confidence, provenance) | Done | `skill/scripts/lib/model.mjs`, shared with Forge as byte copies |
| Reject reasons tune the lens | Done (local) | Rule offers after 3 matching rejections; exemplars from accepted items |
| Marketplace listing by week 7 | Not started | Needs a production deploy, app sharing enabled, listing copy, review ticket |
| Category decision (Software vs Business Teams) | Decided 2026-11-04 | Apps for Software Teams |
| Judge first run (sample inbox, setup checklist) | Done, fixture-verified | Not part of the original plan; see "Judge first run" below |
| Demo video (< 5 min) and judges' setup | Film rendered 2026-12-22 (89 s, `film/check/`); not uploaded | Listen to it once, upload to YouTube as public, put the link in the form |

Week-one spikes from the plan: `rovo:mcp` limits and auth model are answered (see below); TWG
entity access is answered in part (goals readable once allowlisted); Forge egress / hosted LLM and
Bitbucket / GitHub code access are moot after the move to a local scan; Atlassian's native work-item
creation (the demo delta) and the trademark search are still open.

## Facts a new session needs

**Site and app**

- Site: `https://dowser.atlassian.net` (Jira + Confluence, Rovo active). Org admin: the operator.
- App id: `68371a5c-644f-4311-b1c8-8d9582995796`, environment `development`, one installation
  (`3321a54e-0602-4626-b9df-cb24ee6fc1f7`) with Jira required and Confluence connected
  (`app.compatibility` in `forge/manifest.yml`). `forge install list` must show ONE row.
- Inbox page: `https://dowser.atlassian.net/jira/apps/68371a5c-644f-4311-b1c8-8d9582995796/646b63dc-cbf7-4575-b2ff-dfac59ca68c6/inbox`
- Test data on the site: Jira project `DOW` ("Dowser Test", created for the smoke test; Accept target
  for the fixture inbox), issue `DOW-1`, inbox items `DW-1` (accepted), `DW-2` (snoozed), `DW-3`
  (open, names Confluence page 164004). Fixture inbox key: `github-com-xkazm04-dowser-e2e`.

**Forge CLI on this machine (Windows arm64)**

- Installed with `npm i -g @forge/cli --ignore-scripts` (14.2.0) because the `cloudflared`
  postinstall has no arm64 build. Consequence: `forge tunnel` does not work; deploy and read
  `forge logs` instead. Upgrading to 15.x needs the same flag; the CLI changelog of 2026-10-26 asks
  for Node 24.22.1+, and this machine has 24.22.0.
- Credentials: the User environment variables `FORGE_EMAIL` and `FORGE_API_TOKEN`. A shell started
  before they were set must load them first (never print the token):
  `$env:FORGE_EMAIL=[Environment]::GetEnvironmentVariable('FORGE_EMAIL','User'); $env:FORGE_API_TOKEN=[Environment]::GetEnvironmentVariable('FORGE_API_TOKEN','User')`
- The same token works for Jira REST basic auth (used to create the `DOW` project).
- `forge register`, `forge create` and Developer Space prompts need a real terminal (not a
  non-interactive tool shell). `forge register` also reformats `manifest.yml` and broke a description
  containing a comma; check the diff after any CLI command that rewrites the manifest.

**MCP connection**

- Server URL: `https://mcp.atlassian.com/forge/68371a5c-644f-4311-b1c8-8d9582995796` (the `/forge/v1/`
  variant is 404). Registered for this project with `claude mcp add --transport http dowser <url>`;
  `/mcp` signs in over OAuth. `claude mcp list` shows the state.
- The admin switch that exposes the tools: admin.atlassian.com > organization **dowser** > Apps >
  Sites > **dowser** (expand Sites) > Connected apps > expand **Dowser** > View app details >
  Details tab > section **TOOLS** > **Enable tools**. It is enabled now. Atlassian's own guides
  still describe an older layout.
- A development install suffixes every tool name: `dowser_verdicts_pull_development`. `SKILL.md`
  matches with or without the suffix. Production names carry no suffix.
- A Claude Code session sees MCP tools only if the server existed when the session started. To call
  them from an older session, run a headless `claude -p` from this repository, as
  `tools/forge-live-e2e.mjs` does.

**Platform behaviour learned the hard way**

- Forge SQL is one database per installation, and has no transactions (one statement per request).
  Write-back is built from compare-and-set moves, UNIQUE constraints and `repairVerdicts` before
  each pull; see the WP2 notes in `forge/src/core/`.
- Separate Jira and Confluence installations get separate databases, and the MCP endpoint binds to
  one of them. That is why `app.compatibility` exists in the manifest. Verified: after the merge,
  Jira inbox, MCP and the Confluence byline read the same data.
- Custom UI runs in an iframe on `*.cdn.prod.atlassian-dev.net`; Atlaskit components were avoided
  because their runtime-injected styles risk the Custom UI CSP. Styling uses token CSS variables.

**Browser testing**

The Jira and Confluence surfaces were tested by driving a dedicated Chrome
(`chrome.exe --remote-debugging-port=9222 --user-data-dir=<temp profile>`, operator signed in once)
from `playwright-core` scripts over CDP. Two traps: the app iframe is an out-of-process frame that is
not attached after a reconnect, so do a whole flow (open dialog, click, confirm) in ONE connection;
and Jira's sidebar groups need a DOM click, not a coordinate click.

## Gaps found in the live test

Fixed since (2026-10-29 check against the code): 1 (snooze and reject wait in an undo window,
`useCommitWindow`), 2 (account ids resolved through `/rest/api/3/user/bulk`), 4 (the accept preview renders
markdown), 6 (one structured log line per tool and resolver call, `forge/src/core/observe.mjs`), 3 (the change
label is gated on open cards since 85fb5c0 in `InboxList.jsx` and `Detail.jsx`; the doc lagged
until 2026-11-04). Still open: 5.

**Live check after the security hardening (2026-10-30, 2.12.0, browser over CDP + MCP).** Passed:
- An MCP push to a new key created the inbox for the caller. Its first insert hit the missing `created_by` column,
  so the app migrated itself (v018) and retried in the same call.
- A malformed `project_key` and a `javascript:` evidence url were refused.
- Settings set the new inbox's Jira project, and the project list was read as the user.
- Accept created DOW-3 after the Create issues check, and merge into DOW-1 left the app's comment after the
  Add comments check.
- A dated snooze and a reject with a reason both reached the skill's pull, `snooze_until` included.
- The evidence panel and the Confluence byline each worked through their single allowed resolver key.
- The Map and Learning tabs loaded.

Not checked live:
- A second account being refused, which needs another user (unit-tested in `forge/test/access.test.mjs`).
- The Rovo agent, because Rovo Chat was not reachable for the account.

Fixed 2026-11-04: the inbox picker's per-inbox open counts now follow decisions (and undo) without a reload.

1. **Snooze has no confirmation and no undo**: one click moves the item. Add an undo toast (a
   verdict reversal needs a server path; today there is none) or a confirm step.
2. **Triage history shows "Jira user 5ec6bff9..."** instead of a display name. Resolve account ids
   (asApp `/rest/api/3/user/bulk`) when building the panel and inbox history.
3. **Decided cards keep the "NEW" badge** under the Accepted / Snoozed filters. The change label
   should only show on open items.
4. **Accept dialog preview shows raw markdown** (`## Summary`). The created issue is correct (ADF),
   so render the preview from the same ADF builder.
5. **`decided_by` from the Rovo path and `merge` into an existing Jira key** were not exercised live.
6. **No local `forge logs` output for resolver calls**: logs showed only the migrate function. Add a
   structured log line per tool call and per resolver error so live failures are diagnosable.

## Prize rules that shape the plan (official rules, read 2026-11-04)

- One submission wins at most **one grand prize and one bonus prize**. Aim the bonus at **Best app with Atlassian
  MCP** (`rovo:mcp` plus the open-source skill); Rovo and Teamwork Graph work counts toward Technological
  Implementation, not toward extra prizes. Category: **Apps for Software Teams**.
- Judges install from a sharing link and have no local skill, and judging runs Jan 5 - Feb 3, 2027: the app must
  work in a stranger's site from the first click and stay up on production through February.
- Judges need not watch past 3 minutes of the video; ties break on Technological Implementation first.

## Judge first run (shipped 2026-11-04)

A user with no inbox gets a first-run panel (`routes/inbox/FirstRun.jsx`): load the sample, connect a coding agent
(`SetupChecklist`, also in Settings: "N tool calls have reached Dowser", from the v024 `tool_calls` table; whether
an admin enabled the tools cannot be read), or scan your own repository. The sample is a real Dowser scan of
Dowser's own public repository, bundled as `forge/src/sample/self-scan.json` (built by `tools/sample-capture.mjs`;
re-capture after a later self-scan) and replayed through the real push code into the reserved inbox `dowser-sample`
in budgeted steps. It is marked on every surface, MCP writes to the key are refused, All inboxes leaves it out, an
Accept creates a real issue labelled `dowser-sample`, and Remove deletes it. Details: `docs/forge-app.md`.
`npm run forge:typecheck` now also checks `static/app` (noImplicitAny still off: 510 errors of debt).

## Next steps, in order

The 48-day plan of 2026-11-04 (weeks 1-2: production path and judge path; 3-4: real-repo quality, scheduled
scans, the shipped loop; 5-6: polish, gates, graph connector, skill repo, Marketplace; 7: freeze and video).

1. **Production deploy and sharing link now, not in week 7:** `forge deploy -e production`, enable sharing in the
   developer console (operator), install on a second clean site with a second account (also covers the untested
   second-account refusal), and walk the first-run panel there as a judge would. Live-test gap 5 rides along.
2. **First real `/dowser` run on a real repository** (open follow-up of the local-scan spark):
   install the skill into a project, run the four lenses against a mid-size repo, push to the live
   inbox, and measure the duplicate rate across three reruns (the fingerprint risk). This is the
   first test of scan QUALITY; everything so far tested plumbing.
3. **Test the Rovo agent live**: ask it to list the inbox, explain `DW-3`, and accept or reject one
   item; confirm the verdict reaches the skill on the next pull with `via:rovo`.
4. **File the Teamwork Graph allowlist request** with Atlassian (app id above). Until it lands, the
   goals source answers `unavailable` and the Opportunity lens runs without goals. Decide whether the
   TWG bonus track needs more than goal reads.
5. **Test the two remaining source tools live** (`dowser_sources_tickets`, `dowser_sources_pages`)
   with real tickets and pages on the site; seed the site with demo data that tells the demo story
   (user tickets that the code almost supports, a stale Confluence page).
6. **Category: Apps for Software Teams** (decided 2026-11-04; confirm on the Devpost form).
7. **Lenses 5-7** after the Dec 1 gate, or as stubs if the gate is at risk: Tech debt and
   architecture, Decision consistency, and a lens (or a skill step) that fills `delivery_risk` per
   proposal from the areas data.
8. **Judges' setup and the Marketplace (by Dec 14; production itself is step 1):** write the
   install link and judges' setup (they must enable tools themselves under Connected apps), Marketplace
   listing as "Dowser for Jira", trademark search before any commercial launch.
9. **Demo and video (last week):** curated demo repository and site data, the arc from the plan
    (a scan surfaces an opportunity no PM had found, it ships, the docs update).

## Open follow-ups carried from the design sparks

- Byline count in the byline title via `dynamicProperties` (today the count shows only in the popup).
- Error codes `not-found` / `conflict` in the contract (additive, so still forge-mcp-2).

## Where things are

| What | Where |
| --- | --- |
| Product plan, scoring and timeline | `docs/project-documentation.md` |
| Forge install, MCP setup, surfaces | `docs/forge-app.md` |
| The seam | `docs/contracts/forge-mcp-2.md` |
| Local memory model | `docs/data-model.md` |
| Live end-to-end driver | `tools/forge-live-e2e.mjs` |
| Design decisions and retros (local only, gitignored) | `.spark/Spark/ideas/{local-scan-skill,forge-app}.md` |
