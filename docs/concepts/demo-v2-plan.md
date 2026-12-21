# Demo v2 plan (2026-12-20): presentation, app UI, scenarios

Take 3 (2:27, local core) was judged too weak "from start to end" by the operator. This plan says why, what to change in
the video and in the app overnight, and which scenarios to show. Its audience is a viewer with no prior knowledge of
Dowser, so every choice is tested against one question: **would someone who has never heard of Dowser understand,
in 10 seconds, why this matters to them?**

Deadline: Dec 22, 12:00 PST (21:00 CET). Judges may stop watching at 3:00. Criteria: Tech, Design, Impact, Innovation and
Presentation, each 20%.

## 1. Why take 3 is weak (frame review)

| # | What a viewer sees | Why it fails |
| --- | --- | --- |
| 1 | 18 s of white text on flat navy before any product | No hook. The first image is an abstract claim, not something happening. Many viewers decide in 10 s. |
| 2 | Captions that are restatements ("Every card says what to build...") | They describe the UI instead of what the viewer gets. No stakes, no person, no consequence. |
| 3 | Captions over the content (step 3 of the first-run page, the evidence table) | The overlay hides the thing it talks about. |
| 4 | A dense 1440-wide dashboard, unzoomed | A viewer can't tell where to look. At YouTube size, 13 px labels can't be read. |
| 5 | A terminal with five lines on a black screen | Most of the frame is empty. It does not look like a product. |
| 6 | Jargon on screen: `scan-score/1`, `dowser-security-cra@0.3.4:claude-opus-5-5`, "MVP of Security and CRA", "bus factor 1", "Machine pre-triaged" | These are insider words. A newcomer reads them as noise; a judge reads them as unfinished. |
| 7 | A tour: inbox, terminal, accept, reject, pull, panel, settings, map, learning | Nine screens with no arc. Nothing is resolved at the end. |
| 8 | No payoff | The best fact in the story is missing: the bypass card was created at 19:57 CET and the fix was committed at 20:09 CET the same evening, 12 minutes later, as a 3-line change (commit `e65d50b`; times from the store and git). |
| 9 | No Jira around the app (local core), no voice, no music, soft 1 Mbit/s video | Without the Jira header and sidebar it does not read as "Atlassian". Silence makes it feel unfinished. |

## 2. The story: one problem, one person, one resolution

Principle: **show one finding travel all the way from code to a merged fix**, and let the features appear as steps on
that path. A feature that is not on the path goes in the 15-second "and also" montage or stays out.

Who the viewer meets is a role, not a feature: *a team lead with a backlog nobody trusts*. Every team has one. The pain
is relatable without any Dowser knowledge: "we don't know what to work on next, and the important things aren't in
Jira at all."

### Recommended arc (about 2:30)

| Time | Beat | On screen | Says (voice-over gist) |
| --- | --- | --- | --- |
| 0:00 | **Hook** | Real Jira. One card zooms in: "Any signed-in account could overwrite a closed team backlog." | "This security hole was in our app. No one had filed it. No ticket, no bug report." |
| 0:08 | **Pain** | A Jira backlog with 200 vague tickets, scrolling (a static, believable board) | "Backlogs fill with guesses. The real problems live in the code, and nobody reads all of it." |
| 0:18 | **Promise** | Brand card, one line | "Dowser reads your code and proposes what to build next, with the proof quoted." |
| 0:25 | **Scan** | Claude Code running `/dowser`, four lenses resolving, "7 proposals, 7 of 7 quotes hold" | "Your coding agent runs Dowser. Four lenses: opportunity, UX friction, doc drift, security." |
| 0:45 | **Decide** | Jira inbox in Jira chrome; zoom on the hero card; the code quote highlighted; Accept, then the Jira issue page | "It lands in Jira. Each card quotes the code it rests on. Accept makes it a real Jira issue." |
| 1:10 | **Say no** | Reject a doc nit with "Not worth it" | "Say no, with a reason, and the next scan stops proposing that kind of thing." |
| 1:20 | **Fix** (the payoff) | Claude Code: `/dowser build DW-233`, then the 3-line diff, then the Jira issue moving to Done | "The agent pulls the accepted item, makes the fix, and the issue closes. Found to fixed: 12 minutes." |
| 1:45 | **It learns** | Learning page: accept rate per lens, top reason to say no; then Confluence banner on a drifted page | "Every decision teaches the next scan. Docs that drift from the code get flagged where people read them." |
| 2:05 | **Proof** | Stats card counting up: 10 scans of its own code, 65 proposals, 65 real, 58 built, $51.67 | "We ran it on itself ten times. Every proposal was real." |
| 2:20 | **Try it** | Install, Load the sample, one click | "Install it, load the sample, and you're triaging real findings in a minute." |

What moves out of the main path: settings and MCP checklist (into a 3-s "and also" shot, or the end card), the map
(one shot in the montage at most), the issue panel (merged into "Decide": show it on the created issue).

## 3. Scenarios that a newcomer relates to

Rank by how fast a stranger gets it. One is the spine; the others are 5 to 8 s cut-ins, each a different kind of value.

| Rank | Scenario | Why a stranger gets it | Real data we have |
| --- | --- | --- | --- |
| 1 (spine) | **The security hole nobody filed.** Anyone could overwrite another team's board. Found to fixed in 12 minutes. | Everyone understands "a stranger could change your stuff". Stakes are obvious. Has an ending. | Nov 6 run, DW-233 created 18:57 UTC, fix `e65d50b` at 19:09 UTC (3-line diff). |
| 2 | **The docs that lie.** The guide says one thing, the code does another; a new developer or a customer gets burned. | Everyone has followed an outdated README. Side-by-side quotes make it visual. | Doc drift cards of the same run (contract vs code tables). Confluence banner surface. |
| 3 | **The friction users feel.** "A retried merge leaves a second comment on the Jira issue." | Concrete annoyance, user-visible. | UX friction cards of the same run. |
| 4 | **Saying no is a feature.** Reject with a reason, and the noise stops. | Everyone has been flooded by noisy tools. | Reject flow plus Learning "most common reason". |
| 5 | **Agents on both ends.** Claude Code proposes, a person decides in Jira, the agent builds what was accepted. | The AI-plus-human-control framing is the 2026 story judges look for (MCP bonus). | verdicts_pull, `/dowser build`, rovo:mcp. |

Not recommended for a newcomer video: score formula, lens direction settings, opportunity map internals, delivery risk,
bus factor. They are depth for the written submission, not the video.

## 4. App UI changes worth doing tonight (only what is on camera)

Rule: change what the camera shows; leave everything else. Each change goes through the gates (`forge:typecheck`,
`forge:test`, `forge:build-ui`, fixture render) and then a development deploy. Production deploys stay with the
operator. UI freeze: **Dec 21, 14:00 CET**, so the recording has a stable app.

### P1: the card detail is the hero shot

1. **Plain-language header.** Above the dense facts, one "Why it matters" line in the card's own words (the rationale's
   first sentence, bigger), then three chips: impact, effort, confidence, using words (*High impact · Small fix ·
   Sure*), not 6/10 and dots.
2. **Hide internal tokens.** Move the score formula (`= 10 x impact ...`, `scan-score/1`) and the predictor id
   (`dowser-security-cra@0.3.4:claude-opus-5-5`) behind a "How this was scored" disclosure. Keep the number 43.6.
3. **Rename the insider badges.** *MVP of Security and CRA* → *Top pick: Security*; *Machine pre-triaged* → *Agent
   pre-checked*; *SINGLE OWNER* plus *bus factor 1* → *One person knows this code*. (labels.js holds most of them.)
4. **Evidence as code.** When an evidence row quotes code with a path and line, render it as a small code block with the
   line highlighted and the `path:line` as its header, rather than a table cell. This is the most convincing visual in
   the product and it is currently a grey table.

### P2: the moments after a decision

5. **Accept dialog previews the issue**: title, project, issue type and "evidence attached" as the Jira issue will
   look. After create, the toast links the key (DOW-1 → opens the issue).
6. **Reject reasons as big buttons** with one-line explanations ("Not worth it: we'd never prioritise this").

### P3: the learning view

7. **Learning headline row**: three big numbers (accepted, rejected, top reason) above the prose, and the lens-yield bars
   moved up. Currently it opens on a paragraph.

### Not tonight

Map redesign, settings layout, first-run page copy (it already works; we show it for 3 s at most), any backend change.

## 5. Presentation layer (the recorder)

Built today, not yet rendered end to end: `tools/demo/record.mjs` now captures a 2x screencast plus a timeline, and
`tools/demo/compose.mjs` renders the edit: camera zoom, spotlight, callout notes beside the target, cursor with click
ripples, chapter rail, animated cards with counting stats, and dips that cut dead time. Captions can change without a
new take, which matters for the live path, where every take costs Jira state.

Still to do for v2:

- **Voice-over first, picture second.** Record the voice to the arc in section 2, then time the scene waits to the audio
  (DEMO_PACE is too coarse). Add `--audio` music bed at -24 dB under the voice.
- **Captions become subtitles** of the voice-over (short, bottom), and callout notes carry the key fact. No caption
  ever restates the UI.
- **Live Jira path** (`--profile live`): the inbox in its Jira global page, the created issue in the real Jira issue view
  with the Dowser panel, the Confluence banner. The local core remains the fallback; the scene should run on both.
- **The fix beat** needs two new captures: `/dowser build DW-233` (condensed, labelled as such like the scan) and
  the diff of `e65d50b` rendered as a code view.
- **A believable "pain" shot**: a Jira backlog board with many tickets. Live site only; use the sample project.

## 6. Decisions for the operator

1. Spine scenario: the security hole (recommended), or docs that lie (safer for a general audience, less dramatic).
2. Include the fix beat (`/dowser build` plus the diff)? It is the strongest ending, but it shows a condensed replay,
   not a live build.
3. App UI tonight: P1 only (recommended, about 3 to 4 hours with gates), or P1 and P2.
4. Voice: the operator's own voice (recommended; judges respond to a person), or captions with music only.

## 7. Decided (operator, 2026-12-20 evening) and what was done overnight

Decisions: the story is **managing the backlogs of several projects with cross-project analysis**; the spine case is
**docs that lie**, with **scan quality that improves from the team's decisions**; the **fix scene is in**; **all of
the Forge UI** gets a styling pass (P1 and P2 at least); the voice-over is an **ElevenLabs voice** cast once the
picture is ready.

Done (commit `9ff7be8`, gates green: typecheck, 394 + 301 unit tests, shared check, UI build, e2e fixture + local
136/136 after the fixes below):

- `components/polish.css`, loaded last, every colour an ADS token (light and dark checked). Card detail: score pill,
  impact / effort / confidence / evidence as tiles in words, "Dowser predicts" callout, "Docs to update" chips,
  supporting views as cards, evidence as file excerpts with a path header; the formula, predictor id and delivery
  risk behind "How this was scored". "MVP" reads "Top pick", "Machine pre-triaged" reads "Agent pre-checked",
  "single owner" reads "one person knows this code".
- Dialogs: reject reasons as tiles (two columns, keyboard numbers kept); the Accept preview reads as the Jira issue
  (type, key, label, summary).
- Learning: four headline numbers (accepted, repeats, rules learned, top reason to say no); rule offers read "Dowser
  suggests a rule"; **All projects** shows the portfolio: company-wide numbers, lens yield across projects, one row
  per project (one `reflect.data` call per inbox, no backend change).
- Confluence: the banner leads with "This page may be out of date"; the byline shows "The page says" with the stale
  text struck through, and "Draft the fix as a comment" as the primary button.
- `tools/demo/shots.mjs` screenshots every surface (fixture) for review; `record.mjs` / `compose.mjs` are the v2
  recorder (not yet rendered end to end).

### Real material for the new story (all three repositories are public)

| Project | Store | Doc drift cards | Best "docs that lie" cards |
| --- | --- | --- | --- |
| Plumbline | `~/.dowser/projects/github-com-xkazm04-plumbline` (1 run) | 6 | "README quickstart verifies against a trust file no step creates" (72.2); "Desk's publish steps sign before writing the lock, so the signature fails" (72.2) |
| Personas | `~/.temper/homes/personas-temper/...` (6 runs) | 27 | "Schedules guide sends readers to a backfill action that no screen has"; "Docs send people to a catalog audit script that was deleted" |
| Dowser | `~/.dowser/projects/github-com-xkazm04-dowser` (4 runs) and the temper store (8 runs) | 50 | "Getting-started guide says Dowser never edits your project, but build mode does" |

Self-improvement proof that is real and quotable (campaign report, 10 scans, simulated team, say so on screen):
every rejected, snoozed and merged item stayed out of every later scan, including a rejected one with fresh ticket
demand; `partly` outcome ratings made the next scan frame follow-ups; 65 of 65 cards real.

### Revised arc (about 2:30)

| Time | Beat | On screen |
| --- | --- | --- |
| 0:00 | Hook | A Confluence page with the banner "This page may be out of date"; the byline: "The page says ..." struck through |
| 0:10 | Promise | Card: "Dowser reads your code and tells you where your docs, UX and security drifted" |
| 0:16 | Portfolio | Learning, All projects: 3 projects, open proposals, which lens pays off where |
| 0:30 | Scan | Claude Code, `/dowser` on one project (condensed from a real run, labelled) |
| 0:45 | Decide | Inbox: the README quickstart card; tiles, contract-vs-code view, the quote; Accept, the issue preview |
| 1:10 | Say no | Reject weak cards with a reason; Learning shows "Dowser suggests a rule"; accept the rule |
| 1:30 | It improves | Next push: 0% repeats, the rejected kind stays out; the campaign numbers |
| 1:50 | Fix | `/dowser build DW-n` fixes the doc; the diff; the issue moves on; the banner is gone |
| 2:15 | Proof, try it | 65 of 65 real; install, Load the sample |

### Still open

1. Demo data: seed the local stack (or the live site) with the three projects' real outboxes, then the triage
   history that produces a rule offer; check the core's rule-drafting condition first.
2. The fix scene for real: `/dowser build` on a Personas doc-drift card in a branch (Personas law: commit on a branch,
   never push). This is a paid agent run on a public repo, so it waits for the operator's go. Plumbline is not on
   the allowed scan list, so its cards can be shown but not built.
3. Render the v2 recorder end to end on the new scene, then the ElevenLabs voice to the final cut.

## 8. Demo data, the fix and the scene (2026-12-21)

- **Data** (`tools/demo/seed-story.mjs`, stack started with `DEMO_SEED=tools/demo/story-seed.json`: Jira projects DOW,
  PER and PLB): the three public repositories' real cards pushed over the MCP door from copies of their stores
  (157 cards: Dowser 49 with its 29 accepts and 6 snoozes replayed, Personas 90, Plumbline 18). Simulated and said so
  on screen: two Personas doc-drift rejections (`not-worth-it`, file paths in contributor guides) and one accept (the
  fix card). The decider is a fictional "Maya Chen".
- **The rule offer is real.** The core never drafts rules; the skill does (`rules offer`: a lens, reason and topic token
  shared by 3 rejected cards). The scene rejects the third card on camera, then `learn()` runs the skill's loop on the
  Personas copy (verdicts pull, ingest, `offerRules`, `dowser_reflect_sync`) and the Learning tab shows the draft:
  "Do not propose doc-drift items about paths (rejected 3x as not-worth-it)".
- **The fix is real.** Most of the 27 Personas doc lies from Nov 6 no longer hold upstream; DW-170 ("Observability guide
  promises a failure bar opens that day's runs") still did. Build mode changed it in a worktree
  (`../personas-dw170`, branch `dowser/DW-170`, from origin/master 459850e, **not committed, not pushed**): the guide
  says what the click does and the stored date nobody read is removed; Personas tsc, eslint and the 18 tests of those
  modules pass; all 3 `done_when` lines are gone. The diff is `Videos/dowser-demo/fix/DW-170.diff`; the scene makes the
  work tool calls (`dowser_work_get`, `dowser_work_report started`) live.
- **Scene**: `tools/demo/scenes/docs-lie.mjs` (cold open on the Plumbline README card, the promise, then Every project,
  Scan, Decide, Learn, Fix, receipts, try it). Shared terminal and diff windows in `tools/demo/scenes/lib.mjs`.
- Departure from the arc above: the cold open is the Plumbline README, not a Confluence banner, because no real card
  quotes a Confluence page; a fixture page would be the one invented thing on screen.
