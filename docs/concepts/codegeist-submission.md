# Codegeist 2026 submission: compliance check, chances and demo plan

**Changed on 2026-12-22:** the product now leads with the Backlog check, so the demo plan in sections 3 to 6 is history (the film is
built from `film/check/`). The current Devpost text is at the end of this file.

Written 2026-12-11 (updated the same day after the production deploy), 11 days before the deadline (**Dec 22, 2026, 12:00 PST**, which is 21:00 CET). Sources: the
Devpost overview and resources pages (read 2026-12-11), and the official rules as pasted on 2026-11-04 (the `/rules`
page refuses automated fetches, so it was not re-read today).

## 1. Compliance checklist

| # | Requirement (source wording) | Status | What is missing | Owner |
|---|---|---|---|---|
| 1 | "Above legal age of majority in country of residence". Excluded: Belarus, Brazil, Crimea, Cuba, Iran, North Korea, Myanmar, Quebec, Russia, Sudan, Syria | Assumed OK | Confirm on the form | Operator |
| 2 | "Build an app using Atlassian's Forge platform and integrate with at least one Atlassian product" | **Met** | Jira global page, Jira issue panel, Confluence byline and banner, `rovo:mcp`, `rovo:agent`, `rovo:skill` | - |
| 3 | Category | **Met** | "Apps for Software Teams". The category text names "issue triage that actually understands what matters", which is close to Dowser's own pitch | Pick it on the form |
| 4 | "Provide access ... an installation link for the judges", via *Start sharing your app* | **Partly met** (2026-12-11) | Production 2.2.0 deployed 2026-12-17 (lint clean, `app.rovo` set, Dependabot fixes in; that version was eligible for Runs on Atlassian, the Backlog check is not). Sharing is on and the link is kept out of the public repo (it goes in the Devpost form). Clean test site: `one-atlas-wsat.atlassian.net` (from `forge site provision`, expires 2027-03-16). Still to do: install from the link there and walk the judge path | Operator: sharing; agent: clean-site test |
| 5 | The app must work for judges from Jan 5 to Feb 3, 2027 (rules) | Not verified | Production install, and no dependence on a dev site that expires. A `forge site provision` site lasts 90 days, so it is fine as a test site but not as the app's home | Operator |
| 6 | "Demo Video ... under 5 minutes ... uploaded to YouTube and made public". Judges need not watch past 3 minutes (rules) | Film ready 2026-12-22 (89 s), **not uploaded** | `film/check/README.md` | Both |
| 7 | "Identify which category and bonus prizes ... Provide any necessary materials for the bonus prizes" | Not started | One bonus only (rules: at most one grand prize and one bonus). Target **Best app with Atlassian MCP**: "a Forge app that exposes tools via the Rovo MCP server using the `rovo:mcp` module ... combined with open-source skill.md files" | Both |
| 8 | MCP bonus: the skill.md must be "open-source" | **Met** (2026-12-11) | MIT `LICENSE` added; `"license": "MIT"` in the three package.json files | - |
| 9 | "Explanation. Describe how your project meets the main technology requirement" | Not started | Draft from `docs/forge-app.md` (modules table) | Agent drafts |
| 10 | Complete the Devpost form before the deadline | - | Submit on **Dec 21** to keep a buffer day | Operator |

Repo hygiene that judges will see:

- `README.md` was rewritten as the judges' landing page on 2026-12-11 (what it is, the 60-second path, the MCP path, the self-scan results). Add the YouTube and install links once they exist.
- `docs/concepts/project-status-and-next-steps.md` is dated 2026-11-04. Update it after the submission work.

Found on 2026-12-11: `forge lint` warned that `app.rovo` is required for `rovo:mcp` and `rovo:skill` from **Jan 5, 2027** (the first day of judging); without it every deploy after that date fails. Added to `forge/manifest.yml` and deployed to development (3.8.0, MCP smoke-tested) and production (2.1.0).

## 2. Does it have a real chance? Scored against the criteria (20% each)

| Criterion | Strength | Risk | Lever in the 11 days |
|---|---|---|---|
| Technological implementation ("genuine, working, non-trivial ... not a single hardcoded demo path") | Strongest. 13 MCP tools, 4 Forge surfaces, Forge SQL migrations, compare-and-set write-back, a local skill with a learning memory, unit tests and e2e tests, and a real self-scan as the sample | A judge sees only the Jira side. The scan happens in a CLI that the judge will not run | The video must show the CLI-to-Jira round trip live. The first-run sample shows that the data is real |
| Design ("complete, coherent product experience") | The inbox, evidence, map and Learning tabs were polished over 9 temper cycles. Keyboard triage and undo work | Vocabulary overload: lenses, L1 trust, scan-score/1, reserve, fingerprints | Use plain words in the video and on the first screen. Show the four lenses as four questions |
| Potential impact ("credible, specific case ... real audience") | A clear problem: AI made code cheap, and deciding what to build is now the bottleneck. Every card carries quoted evidence | Self-scan data is about Dowser itself, which a viewer may not care about | Keep one finding anyone understands: the high XSS advisory in a bundled dependency (DW-34), or the declined-payment card from the fixture story |
| Innovation ("differ from existing concepts") | A reconciliation of user pain, code capability and docs, not AI grooming or ticket summarizing. Verified quotes, and rejections that teach the next scan | Reads as yet another AI backlog generator if the learning loop is not shown | Show a rejection with a reason, then the next scan suppressing it |
| Presentation ("working end-to-end ... what problem, who it's for, why it matters") | We control it fully | Now 20% of the score, and judges stop at 3 minutes | Problem, product and proof all fit in the first 3 minutes. Depth goes after 3:00 |

**Honest read.** Dowser is above the usual hackathon bar on technological implementation, and that is also the first
tie-breaker. The theme is "connected context / Teamwork Graph", and our TWG goals read is still blocked on the
allowlist. That is a theme-fit gap, so lean on Jira tickets and Confluence pages as the context sources, which work
today. The MCP bonus (6 winners) is the most realistic prize: few entries will have a real coding-agent loop with a
public skill. A grand prize in Software Teams is possible but depends mostly on the video. There are 9,517 registered
participants, and most will not submit a working app. I give no probability, because none would be honest.

**What would sink it:** an install link that fails on a judge's site, an app that is down during judging, or a video
that spends its first minute on architecture.

## 3. Adjustments, in order (Dec 11 to Dec 21)

1. **Operator, Dec 11-12:** `forge login` (the token fails today), upgrade the CLI with `--ignore-scripts` (arm64),
   deploy production, enable sharing, and keep the install link.
2. **Operator and agent, Dec 12-13:** run `forge site provision`, a free clean site with Rovo Enterprise. Install from the link
   with a second account and walk the judge path: first run, Load sample, Accept, then the admin "Enable tools"
   step for MCP. The same site gives the **first live test of the Rovo agent**. If it fails there, leave Rovo out
   of the video.
3. **Agent, Dec 12:** add a LICENSE (operator picks), rewrite the README as the judges' landing page, and draft the
   Devpost text (problem, how it works, tech requirement, MCP bonus materials, judges' setup).
4. **Agent, Dec 13:** re-capture the sample self-scan (`tools/sample-capture.mjs`). The bundled one is from Nov 4
   and predates 9 temper cycles. Scans run on Dowser only (see the scan-targets rule).
5. **Dec 14:** chase the TWG allowlist request. Without it, mention TWG only in the text ("reads goals once
   allowlisted"), never in the video.
6. **Dec 15:** code freeze. From then on, only fixes for bugs found while rehearsing the demo.
7. **Dec 16-18:** record (section 4). **Dec 19-20:** edit, voice-over, captions, YouTube upload (public). **Dec 21:**
   submit.

## 4. Recording toolchain (built and tested today)

- **`tools/demo/record.mjs`** drives a headed Chromium through a scene script and records the page as video. It
  writes a WebM, then an MP4 when ffmpeg is on PATH (it is: ffmpeg 9.0.2). It draws **title cards, captions,
  highlight rings and a slow, visible pointer** as overlays in the top page, so they work over the Forge iframe too.
  `--profile live` uses the signed-in e2e profile for the real Jira site. Smoke test:
  `tools/demo/scenes/smoke-fixture.mjs` over the fixture UI produced a clean 15 s 1080p clip with every overlay
  type.
- **Jira and Confluence, live:** the profile `~/.temper/chrome-profile` does not exist yet. The operator runs
  `node e2e/live/sign-in.mjs` once and signs in. After that, every Jira scene is replayable and retakeable without
  anyone at the keyboard. A scene that clicks Accept creates a real issue, so live scenes run against a demo
  inbox seeded for the recording.
- **CLI:** two options.
  - (a) Record a real Claude Code session in Windows Terminal with ffmpeg window capture
    (`ffmpeg -f gdigrab -i title="<window title>"`). I start and stop the capture. The operator or a scripted
    `claude` run types `/dowser`.
  - (b) Replay the transcript of a real scan in a terminal-styled page through the same recorder, time-compressed
    and labelled as such.

  (a) is more authentic. (b) is retakeable and keeps the font size and pacing under control. Recommendation: (a)
  for the one "it's real" shot, (b) for the sped-up middle of the scan.
- **Fallback for Jira scenes:** `npm run local:forge` with `npm run local:ui` runs the real core locally, for
  rehearsals or if the site misbehaves on recording day. The final cut should be the live site.
- **Assembly:** ffmpeg concatenates the scene clips and title cards. The voice-over is recorded by the operator
  over the cut (a human voice scores better than TTS), or the video uses captions only.

## 5. Three demo scenarios

All three put problem, product and proof in the **first 3:00** and keep depth for 3:00 to 4:40. Each names the MCP
bonus before 3:00.

### Variant A - "Monday morning": problem first, one persona

*Story:* a tech lead has a backlog full of guesses. Dowser reads the repo, the tickets and the docs, and brings back
proposals with receipts.

| Time | Screen | What happens / voice-over |
|---|---|---|
| 0:00-0:20 | Title, then a busy Jira backlog | "AI writes code faster than teams can decide what to write. This backlog is guesses." |
| 0:20-0:55 | CLI: Claude Code, `/dowser` | Four lenses as four questions: what users almost have, where they struggle, which docs lie, what is unsafe. "Every quote is re-checked against the code; cards that can't be proven are dropped." (time-compressed) |
| 0:55-1:50 | Jira inbox | Ring the top card: rationale, quoted code and ticket evidence, score explained in one line, predicted verdict. **Accept** creates a Jira issue, and the issue's "Dowser evidence" panel opens |
| 1:50-2:25 | Jira inbox, then CLI | **Reject with a reason** ("we don't do this"). The next scan pulls the verdict and the card stays gone: "it learns your no's" |
| 2:25-2:50 | Confluence page | The doc-drift byline: "this page no longer matches the code" |
| 2:50-3:00 | Diagram card | "The skill is open source and the tools are a `rovo:mcp` server: any coding agent can use them" (MCP bonus) |
| 3:00-4:30 | Map, Learning tab, keyboard triage, Rovo agent (only if verified live) | Depth for judges who keep watching |

*Maximizes:* Presentation and Impact. *Needs:* a seeded demo inbox, one readable finding, one doc-drift page.
*Risk:* it is the most "standard" pitch structure, and innovation is carried only by the learning beat.

### Variant B - "The judge's seat": zero setup first, then reveal the engine

*Story:* start exactly where a judge starts, at the install link on an empty site, and show that it works before
explaining anything.

| Time | Screen | What happens / voice-over |
|---|---|---|
| 0:00-0:15 | Title | "Dowser tells your team what to build next, with evidence. Here's what you see when you install it." |
| 0:15-0:50 | Clean site: install link, then the Dowser first-run panel | **Load sample**: a real scan of Dowser's own public repo fills the inbox in steps. "Nothing here is mocked" |
| 0:50-1:40 | Inbox | Triage three cards with the keyboard: Accept (creates an issue), Snooze with a date, Reject with a reason. Undo once |
| 1:40-2:30 | Split screen: CLI left, Jira right | "Where did this come from?" Claude Code runs `/dowser` on a repo, the push lands in the inbox live, and the setup checklist turns to "N tool calls have reached Dowser" |
| 2:30-3:00 | CLI | The next scan pulls back the verdicts made in Jira: the full loop over MCP (bonus) |
| 3:00-4:40 | Evidence panel, Confluence byline, map, Learning, Rovo agent if verified | Depth |

*Maximizes:* Technological implementation (the tie-breaker) and judge confidence: they will repeat the first minute
themselves. *Needs:* production install link, a clean second site (`forge site provision`), and a fresh sample
capture. *Risk:* the problem statement is short, so the "why it matters" must fit into 15 seconds of
voice-over.

### Variant C - "Dowser built Dowser": receipts first

*Story:* the strongest proof is that it already ran on a real product. Ten self-scans, 65 proposals, every one real.

| Time | Screen | What happens / voice-over |
|---|---|---|
| 0:00-0:25 | Title, then three numbers | "We pointed Dowser at its own code ten times. 65 proposals. 65 real. 58 accepted and built. $51.67 in total." (from `docs/evals/campaign/REPORT.md`) |
| 0:25-1:10 | GitHub history, then the Jira inbox | Take a commit `fix(...) (DW-236)` and follow it back to its card: the evidence, the predicted verdict, who accepted it |
| 1:10-1:50 | Jira inbox: the XSS card (DW-34) | "A high-severity advisory bundled in our own UI. Every test passed. Dowser found it by reading the lockfile against the advisory" |
| 1:50-2:30 | CLI: `/dowser build DW-n` | Build mode implements one accepted item on a branch, and never commits on its own |
| 2:30-3:00 | Learning tab, then CLI | Outcome ratings and the trust ladder: rejected items stayed suppressed across all later scans. Close with MCP and the open-source skill (bonus) |
| 3:00-4:40 | The judge path (install link, then Load sample), Confluence byline, map | "And here's how you try it yourself in 60 seconds" |

*Maximizes:* Innovation and Impact credibility. Real numbers beat a staged story. *Needs:* the campaign cards
reachable in a live inbox (or a fresh self-scan with a few decided cards), and a short build-mode run.
*Risk:* inward-looking (Dowser findings about Dowser). Choose findings any developer understands, and say plainly
that the campaign's "team" was the agent playing a team (the report says so; hiding it would be dishonest).

### Decision (operator, 2026-12-11): the blended variant

**B's opening, A's middle, and C's numbers as a single beat.** Open with C's three numbers (0:00-0:15), then B's
zero-setup install and sample (0:15-1:30), then A's accept/reject/learn loop and the live CLI push (1:30-3:00).
Depth goes after 3:00. If one variant must be picked as-is, pick **B**: it answers the tie-breaker criterion, and the
judges' own first minute will match the video.

## 6. The recording (plan B: the real Forge core, run locally)

The live site would not sign in from an automated browser, so the Jira scenes run on the real Forge core and the real
Custom UI on this machine (`tools/demo/stack.mjs`; every call goes through the app's own dispatch door and
migrations). The cards that land are the **real cards of the Nov 6 self-scan** (`dowser.mjs outbox` on a copy of
its store, pushed over the MCP door by `tools/demo/push-real.mjs`). The verdict pull is a live call. The scan's
terminal is condensed from that run's own summary, and the screen says so.

Retake: `bash tools/demo/restart-stack.sh`, then
`DEMO_PACE=1.3 DEMO_OUTBOX=<outbox.json> DEMO_AREAS=<areas.json> node tools/demo/record.mjs tools/demo/scenes/blended.mjs --out <dir>`.
Stop the stack before running e2e: vite 8.4 allows one dev server per app folder (`restart-stack.sh` stops it first, or end `stack.mjs` with Ctrl+C).
Replaced on 2026-12-22 by the film of the Backlog check (`film/check/`). Before that, take 3 (2:27, 1080p) was the cut: `C:\Users\kazda\Videos\dowser-demo\take3-blended.mp4`.

### Voice-over, timed to take 3

| Time | On screen | Say |
|---|---|---|
| 0:00 | Title: AI writes code faster... | "AI made code cheap. Deciding *what* to build is now the bottleneck, and most backlogs are guesses." |
| 0:06 | Title: Dowser tells your team... | "Dowser reads your code, your Jira tickets and your Confluence pages, and proposes what to build next, with the evidence quoted." |
| 0:12 | Title: 65 proposals, 65 real | "We pointed it at its own code ten times. Sixty-five proposals, every one real; fifty-eight built." |
| 0:19 | First-run screen | "Install Dowser for Jira and this is your first screen. No setup: load a sample..." |
| 0:24 | Sample inbox | "...a real scan of Dowser's own public repository." |
| 0:31 | A card and its evidence | "Every card says what to build, why, how big, and how sure Dowser is. Every quote was re-checked against the code before you see it." |
| 0:38 | Terminal: `/dowser` | "The scan runs in your own coding agent, Claude Code or Codex. Four lenses: what users almost have, where they struggle, which docs lie, and what's unsafe. Seven cards verified, pushed to Jira over MCP." |
| 0:59 | Inbox picker | "And here they are in Jira." |
| 1:07 | DW-10 highlighted | "The top pick is a real access-control bypass Dowser found in its own code: a stray space in a key skipped the access check. We fixed it the same week." |
| 1:14 | Accept dialog | "Accept creates the Jira issue, with the score explained and the evidence attached." |
| 1:27 | Reject dialog | "Reject asks why. The reason is not a formality: it teaches the next scan what to leave out." |
| 1:42 | Terminal: verdict pull | "The next scan starts by pulling every decision back: accepted becomes an example, rejected stays out for good." |
| 1:53 | Evidence panel on DOW-1 | "On the issue itself, the evidence panel keeps the why next to the work." |
| 2:00 | Settings: MCP checklist | "Dowser's tools are a Rovo MCP server, and the skill is open source, so any MCP agent can join the loop." |
| 2:06 | Opportunity map | "The map shows where the proposals cluster..." |
| 2:12 | Learning | "...and Learning shows what your decisions taught Dowser, and where its predictions earned trust." |
| 2:19 | End title | "Dowser. Know what to build next." |

### Devpost text (rewritten 2026-12-22 for the Backlog check)

Paste from here. Figures come from `tools/audit-eval/held-out.json`. Before submitting: the production app must be the version
described here, and the video link and the installation link go in the form.

**Name:** Dowser for Jira. **Tagline:** How much of your backlog is still true?

**Category:** Apps for Software Teams. **Bonus:** Best app with Atlassian MCP.

**The problem.** Backlogs rot. Some tickets were finished months ago and nobody closed them. Some describe code that is gone.
Nobody has time to check, so teams plan, estimate and argue over work that no longer exists.

**What it does.** Dowser checks Jira tickets against the code and shows which are already done, with the lines that prove it.
Pick a Jira project and a public GitHub repository and press one button. Claude reads the code for each ticket while a live map
shows where it looks. Each ticket gets one of four answers: Already done, Doesn't match the code, Still real, or Can't tell.
One confirmed click puts the proof on the finished tickets as a comment.

**Why you can believe it.** A model can make things up, so a program looks up every quoted line in the file. No proof, no
verdict. We also measured it, once, on 84 cases from 17 open-source projects it had not seen: 75 right (89%). It called 3 of 42
unfinished tickets done. Our own limit, set before the test, was 5%, and 7% misses it. So Dowser never closes a ticket. It shows
the proof, and a person decides. The method and every answer are in the repository.

**Where it lives.** The Backlog check page, a panel on every issue, an action in the issue menu, a dashboard gadget, an
Automation action, and the Dowser agent in Rovo ("Is SHOP-12 already done?").

**How it meets the technology requirement.** A Forge app. The check runs on Forge LLMs (Claude) in an async queue consumer, with
read-only search and read tools over the repository's public archive; runs, verdicts and events live in Forge SQL. Modules: a
Jira global page, issue panels, an issue action, a dashboard gadget, a command, a Confluence byline and banner, a `rovo:agent`,
a `rovo:skill`, an Automation action provider and a `rovo:mcp` server of 13 tools.

**MCP bonus.** The second half of Dowser finds what is not in the backlog yet. An open-source skill (MIT, `skill/SKILL.md`) runs
in Claude Code or Codex, scans a repository through four lenses, re-checks every quote, and pushes proposals to the Dowser inbox
in Jira over `rovo:mcp`. The team accepts, rejects with a reason or snoozes, and the next scan reads those decisions back.
Server: `https://mcp.atlassian.com/forge/68371a5c-644f-4311-b1c8-8d9582995796`. Skill: https://github.com/xkazm04/dowser
(`node skill/install.mjs --harness claude|codex`). Setup: README.

**Testing instructions.** Install from the link and open Apps > Dowser > Backlog check. An empty Jira site is fine: keep the
suggested example, Dowser's own backlog, and choose Check the backlog. The check is live and takes a few minutes. If the hourly
model budget is used up, choose the recorded check on the same page: a real run, played back with its waits skipped and labelled
with its date. To check your own tickets, pick a Jira project and any public GitHub repository.

**About the demo backlog.** The 21 tickets in the video, and the 12 of the example, are real proposals from Dowser's own history. We copied
them into a Jira project for this demo and knew which were finished. Dowser did not. They show how a check works; the 84 cases
above are the measurement.

**Honest limits.** Public GitHub repositories only; there is no access to private code. A check reads 12 tickets by default and
25 at most. The app calls GitHub, so it is not eligible for Runs on Atlassian. The hourly model budget is Atlassian's and is shared by all sites
that use the app.
