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
