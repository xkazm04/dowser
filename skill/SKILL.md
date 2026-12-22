---
name: dowser
description: "Use when someone types /dowser, asks what the product should build next, or wants evidence-backed backlog proposals from the repository they have checked out. /dowser [goal: <text> | area: <path or feature>] scans the current git repo through four lens packs - Opportunity, UX friction and wellbeing, Doc drift, Security and CRA - and produces verified, fingerprinted backlog proposals, each a card with title, rationale, quoted evidence, impact, effort range, confidence, doc impact and delivery risk, scored and ranked by the store (16 ranked per run, each lens's top pick first, the rest kept in reserve). The runner pre-triages the cards (keep, reject with a reason, snooze, merge); survivors go to the Dowser inbox in Jira when the Dowser Forge tools are connected. Triage verdicts feed a per-project memory outside the repo, so later scans skip what was rejected and follow accepted rules. Two modes: dev (dense, evidence inline) and guided (plain language, for product people). A scan never edits the repo; /dowser build DW-n implements one accepted item when the runner asks for it."
argument-hint: "[goal: <text> | area: <path>]"
category: workflow
memory: user
version: 0.3.0
tags: backlog, product-discovery, triage, scan, jira
---
# Dowser

Dowser finds what a product should do next. It reads the checked-out repository through four
lenses, joins what it reads with tickets, pages and goals when Jira and Confluence are connected,
and writes backlog proposals that each carry their evidence. A person decides what happens to
every proposal. Dowser never decides for them.

Read this file top to bottom on every run. The details live in `references/` and `lenses/`.
Load them when a step names them.

## Where things are

- **Skill directory (`<skill-dir>`)** is the folder that contains this `SKILL.md`. Resolve it
  once, at the start, as an absolute path. Do not use any harness variable for it.
- **The only door to memory** is `node <skill-dir>/scripts/dowser.mjs <command> ...`. It prints
  JSON on stdout. The JSONL output of `propose` is the one exception.
- **The repo** is `git rev-parse --show-toplevel` from the runner's working directory. Pass it to
  every call as `--repo "<repo>"`.
- **Work files** (candidate JSONL files and saved tool responses) go in a temp folder outside
  the repo: `<os-temp>/dowser-<run_id>/`. Never write them inside the repo.

## Exit codes - assert on every call

| Code | Meaning | What you do |
| --- | --- | --- |
| 0 | ok | continue |
| 1 | partial (some lines invalid, some items refused) | read the output, report each refused line, continue |
| 2 | bad input or refused move | read the stated reason and current status; fix the input, or report the refusal; never retry blindly |
| 3 | store or connection unavailable, or the command is not built yet; `error: internal` is a Dowser bug, with its stack on stderr | stop that step; report it in plain words (for `internal`, as a Dowser bug with the stderr stack, not as the store being down); never write the store any other way |

Check the exit code after every `dowser.mjs` call. A call whose code you did not check counts as
a failed step.

## Arguments

- none: sweep every lens over the repo.
- `goal: <text>`: a focused scan. Every lens judges against this goal. Pass it as
  `--focus "goal:<text>"`.
- `area: <path or feature>`: a focused scan limited to that part of the code. Pass it as
  `--focus "area:<path>"`.

The runner may type a space after the colon; the flag takes none. `run start` accepts only `goal:<text>` and
`area:<path>` and refuses `goal: <text>` (exit 2), so drop the space, and pass `context` the same form.

A focused scan is **partial** by definition. Its summary says so and never says "all clear".

- `build: DW-n` (or `build` alone): not a scan. Implement one item a person accepted in Jira,
  section 12. This is the only form that edits the repository.
- `mode: dev` or `mode: guided` (with or without a goal or area): this run's mode, used without
  asking and without storing it. A run with nobody to answer follows section 11.

## 1. Mode - dev or guided

Run `prefs get mode verbosity`. A `mode:` argument wins for this run. Headless (section 11),
never ask: use the argument, else the stored `mode`, else `dev`. If `mode` is absent, ask the
runner once:

> How should Dowser talk to you? **Developer** (dense, file and line inline) or **Guided**
> (plain language, evidence behind "show evidence")?

Ask the runner with your harness's multiple-choice question tool if it has one, else with a
numbered list. Store the answer with `prefs set mode=dev` or `prefs set mode=guided`. Do not
ask again on later runs. The runner can say "switch to guided" at any time; store it the same way.
`quotes` (default `send`; `omit` pushes each quoted line as a hash, see SECURITY.md). Under `omit`,
describe a quoted line in the card's text ("the call that compares the raw password") instead of
repeating it; `outbox` replaces any word-for-word repeat with "the line at <path:line>".
`verbosity` (default `short`) sets how much of each card triage shows (`references/cards.md`
"Rendering"); "compact" or "full cards" stores `prefs set verbosity=short|full`.

Both modes run the same pipeline. Only what you print differs. Guided rules (vocabulary,
preflight wording, ask-why) are in `references/guided-mode.md`. Load it now if mode is `guided`.

## 2. Preflight - before anything is written

Check these in order. On a failure, give **one** plain fix (guided: the exact wording in
`references/guided-mode.md`) and stop cleanly. Never start a run you already know will fail on
its environment halfway through.

1. **Inside a git repo.** `git rev-parse --show-toplevel` exits 0. If `git --version` fails
   too, git itself is missing: say that, not "not a project folder".
2. **Node 22.13 or newer.** `node --version` reports v22.13 or higher (the store needs `node:sqlite`).
3. **Memory reachable.** `dowser.mjs init --repo "<repo>"` exits 0. Keep `project_key` and `db`
   from its output. A code 3 means the memory folder cannot be written. Say so and stop.
4. **Forge connection.** Look in your own tool list for tools named `dowser_sources_tickets`,
   `dowser_sources_pages`, `dowser_sources_goals`, `dowser_proposals_push` and
   `dowser_verdicts_pull`. Harnesses add a server prefix (`mcp__dowser__`), and a non-production
   Forge install adds an environment suffix (`_development`, `_staging`), so match on the name
   with either added. Use whatever full names you found for every call below.
   - All five are present: **connected**. Two more are optional: `dowser_areas_push` (when it
     is missing, skip only the areas step, section 8) and `dowser_reflect_sync` (when it is
     missing, skip only the reflect steps, sections 3 and 8; rules are then decided locally
     and no outcomes arrive). A third, `dowser_direction_get`, is optional too: when it is
     missing, skip only the direction step (section 4). A fourth, `dowser_memory_pull`, is
     optional: when it is missing, skip only the hydrate step (section 3, step 0).
   - Any is missing: **unconnected**. Tell the runner, before scanning, which lenses will be
     partial and why. Opportunity runs on code and docs only, at low confidence. Doc drift checks
     in-repo docs only. UX friction runs without user reports. Proposals stay local and are not
     pushed. Unconnected is a valid way to run. Do not stop for it.

## 3. Pull verdicts first (connected only)

Memory must reflect Jira before the scan, so a rejection made in Jira suppresses the item today.

0. **Hydrate a fresh store.** When `init` printed `fresh: true` (no proposal on this machine yet:
   a teammate's first run, a reinstall, a CI runner) and `dowser_memory_pull` is present, take
   the team's memory from the inbox first. Call it with `{project_key, after: "0"}`, save the
   response to `<work>/memory.json`, run `hydrate --file <work>/memory.json`, and while its
   output says `more: true`, call again with `after` set to its `cursor`. Report one line:
   "Took N decided items and R rules from the team's inbox." Without this step a fresh store
   would re-propose everything the team already rejected.
1. Call `dowser_verdicts_pull` with `{project_key, cursor}`. Take the `cursor` from the
   `verdicts_cursor` field of the `init` output; omit `cursor` when that field is absent.
2. Save the tool response verbatim to `<work>/verdicts.json`.
3. Run `ingest-verdicts --file <work>/verdicts.json`. Exit 1 means some verdicts could not be
   applied (an unknown fingerprint, or a conflict). List them in the summary. Never force them.
   The store keeps them and retries them on each ingest: its `pending` lists what is still waiting,
   so list that too (it does not exit 1 by itself).
   On a fresh store (no proposal yet: a new machine or CI runner) unknown verdicts are expected:
   the output carries `fresh_store: true` and a `note`, exits 0, and needs no listing.
   On a store that is not fresh, verdicts on cards this machine never held (a teammate pushed and
   the team decided them) come back as `pull_fps`: call `dowser_memory_pull` with
   `{project_key, after: "0", fps: <pull_fps>}`, save it, run `hydrate --file` on it, and run
   `ingest-verdicts` again with the same file: those verdicts then land `in-sync` and leave `pending`.
   An accepted verdict carries the Jira issue the person created (`issue_ref`, `issue_url`). Show
   that issue key and link next to the card in the summary. A verdict whose `decided_by` is
   `delegate:temper` was recorded by a delegate a person switched on for this inbox in Dowser
   Settings, not by a person (references/triage.md "delegate verdict"): it is applied like any
   verdict and never counts toward trust. Name it so in the summary: dev "by delegate:temper
   (delegate)"; guided "Temper, the helper your team allowed to decide here, accepted 2 and turned
   down 3", never as a person's decision.

4. **Reflect** (skip when `dowser_reflect_sync` is missing). This brings back what people
   decided about the rules offered on an earlier run, and how accepted items turned out once
   built. Run the reflect sync below. Rules it accepted reach this run's `context`, and the
   outcomes show which patterns were accepted but turned out wrong.

**Reflect sync.** The order is `rules offer` -> `reflect export` -> call `dowser_reflect_sync` ->
`reflect ingest`. `rules offer` is the only command that creates offers, and the runner is shown
each new offer once, in section 7 step 5. So `rules offer` runs there and **not** here: the sync
in this section starts at `reflect export`, and the one in section 8 comes after the offers were
presented.

1. `reflect export`. It prints the tool arguments `{project_key, rules_json, trust_json?, outcomes_since?, decided_json?, decided_more?, retired_json?, more?}`:
   the rules still `offered` (oldest first, at most 50, each with up to 10 titles of the items
   behind it), and the per-slice trust with its newest 50 events for the inbox's Learning tab.
   `rules_json` is `"[]"` when nothing is offered (always sent, so a transport with no tool name still routes the call
   to the reflect tool), and `trust_json` is omitted when no slice has history. Call the tool anyway: decisions
   and outcomes come back in the same response. Export is read-only and repeatable.
   With the runner's preference `share_decisions=on` (off unless they set it: `prefs set share_decisions=on`),
   `decided_json` carries the cards they rejected, snoozed or merged on this machine before any push, so
   the team's inbox holds those decisions too (quotes withheld under `quotes=omit`; an offline accept is
   never sent). Ask once, the first time such cards exist and the preference is unset: "Share the
   decisions you made here with your team's inbox, so teammates do not see these cards again?"
   Set it to `on` or `off` by the answer; never set it yourself.
   `retired_json` carries the rules a person retired here (`rules retire --by human:`) that the inbox has
   not answered yet, so the team's inbox retires them too (a compare-and-set from accepted; a retirement
   made in Forge is never sent back).
2. Call `dowser_reflect_sync` with every field except `more`, exactly as printed. Save the
   response verbatim to `<work>/reflect.json`.
3. `reflect ingest --file <work>/reflect.json`. It prints
   `{rules_applied, rules_skipped, outcomes_added, outcomes_seen, decided?, decided_conflicts?}`. `decided`
   counts the filed decisions (`filed`, `present`); a `conflict` means the inbox holds that card open
   or decided otherwise and kept its own: name those cards in the summary, the inbox wins. When it also prints
   `outcomes_more: true`, repeat steps 1-3 (at most 5 rounds): more outcomes wait in Jira. A rule that is no longer
   `offered` locally is skipped, never overwritten, so a replay changes nothing. Exit 1 means an
   entry was malformed (listed under `invalid`); the rest is applied.
4. Report in one line: rules decided in Jira (accepted ones with their wording), new outcomes.
   Guided mode: "People rated N finished items since the last scan."

A rule the runner decides in the triage dialog (section 7) is decided locally; Forge's later
decision for the same rule is skipped. Whichever is first wins.

When a tool of this section answers `unknown-project`, no push has made this inbox yet, so there is nothing to
read: this is a first connected scan. Skip the rest of this section's calls, stay connected and go on to the push in
section 8, which creates the inbox. When the pull tool answers any other error, say "could not read decisions from Jira" and go on unconnected for
the push step too. A half-synced memory must not push. A `forbidden` error means the runner's Jira
account may not open this project's inbox (it follows a Jira project's Browse permission, or its
creator until one is set): quote its message, which says what would allow it, and do not retry. Guided
mode: the "Jira answers forbidden" row of `references/guided-mode.md`.

## 4. Start the run

1. Run `status --runs 20`. Pick the mode:
   - `focused` when `goal:` or `area:` was given;
   - `full` when no run has finished yet, or when the last full run is 14 or more days old.
     Label the second case "full re-anchor";
   - `incremental` otherwise.

   **Resume instead** when `status` prints `open` with a run started less than a day ago: that
   scan was interrupted (a crash, a compaction, a closed terminal) and its fetched text is still
   cached. Offer to pick it up (guided: the "interrupted scan" row of `references/guided-mode.md`).
   On yes, run `run status --run <run_id>`, keep that `run_id`, and carry on from `next[0]`
   (`stages` says what already ran; `not_reached` names the lenses still to do), skipping
   `run start`. On no, or when nobody can answer (headless), start a new run as below.
2. Run `run start --mode <mode> --harness <claude-code|codex|other> --model <your model id>`,
   adding the same `--focus` value for a focused run. Keep `run_id`, `mode`, `base_sha` and
   `head_sha`. When it prints `fallback`, the last scanned version is gone from the history
   (a force-push or rebase): the run is `full`. Say so at once, before any lens starts, because
   a full scan takes longer (guided: "Dowser will read the whole project this time, because the
   version it read last time is no longer in the project's history."), and again in the summary.
   When it prints `abandoned`, earlier scans of this project were interrupted and are now closed
   as failed: say so in one line. `open_runs` lists runs of this project still open (under a
   day old); they stay open. When it prints `woke`, those snoozed items reached their date: name them before the lenses
   start (guided: "<n> proposals you set aside until today are back."), and show them in triage.
3. An incremental run scans what changed: `git diff --name-only <base_sha>..<head_sha>`, plus
   the files those import, plus any doc that names them. If that list is empty, every lens is
   `ran` with zero emitted, and the summary says no code changed since the last scan.
4. **Direction** (connected only; skip silently when `dowser_direction_get` is missing). This
   is what the team set in Forge Settings for each lens of this inbox. Call
   `dowser_direction_get` with `{project_key, lens: "all"}`. Always send `lens`. Save the
   response verbatim to `<work>/direction.json` and run
   `ingest-direction --run <run_id> --file <work>/direction.json`. It prints
   `{run_id, lenses, skipped?}`. Exit 1 means a lens's direction was malformed (listed under
   `skipped`); the rest is cached. When the tool answers `unknown-project` (no push yet) or any
   other error, go on without direction. Every pack works without one. Do not tell the runner
   unless they asked.

## 5. Per lens

The lenses, in this order: `opportunity`, `ux-friction`, `doc-drift`, `security-cra`. Run them
one after another. If your harness has parallel subagents, each lens may gather and judge in a
subagent that returns its JSONL text. Only the main agent calls `propose`, one lens at a time.

For each lens, print one progress line (`<lens>: gathering (tickets 42, code)`), then:

1. **Load the pack.** Read `<skill-dir>/lenses/<lens>.md` and its worked examples in
   `<skill-dir>/references/examples/<lens>.md`: the pack's frontmatter (`id`, `version`,
   `kinds`, `sources`, `requires_connection`, `budget`) and its body.
2. **Context pack.** Run `context --run <run_id> --lens <lens>`, adding `--focus` on a focused
   run. It returns `suppressed` (fingerprints never to re-propose), `near` (known items with fp,
   title, topic, anchors and status, so you do not re-word one into a "new" proposal: open and
   held-back items, up to 40, then accepted ones, up to 20, newest decision first; a held-back
   one carries the person's `reason` and `note`), `rules` (accepted runner rules for this lens,
   which bind like the pack's own rules), `exemplars` (5 accepted proposals with fp, as the bar
   to match: the proven ones first, rated right or resolved in the code, then the unrated), and
   `counter_exemplars` (up to 3 accepts that went wrong: rated wrong, abandoned in Jira, or found
   again after delivery, each with `why`: do not repeat their pattern; absent when none; accepted
   `near` rows carry `outcome` and `fate` too), `outcomes` (`{right, partly, wrong}`:
   how this lens's accepted items fared once built, with up to 5 of the people's `notes`; absent
   when none was rated), `budget` and `since_sha`. Many `wrong` or `partly` outcomes mean the
   lens's accepted patterns did not deliver: propose fewer of that kind and say what makes this
   one different. `near` reasons and notes and `outcomes` notes are what you predict from (step 6).
   `direction` (absent when the team set none) is the team's steer for this lens. Judge against
   it: `focus` narrows Gather and the hypotheses to those topics first; `exclude` removes any
   candidate on those topics before `propose`; `notes` is the team's intent, read it the way you
   read the pack's own guidance. A local `--focus` applies on top of it for this run only.
3. **Sources (connected only).** Call the lens's source tools named in its pack, with queries
   built from the pack's hypotheses. For `doc-drift`, when `direction.spaces` is set, call
   `dowser_sources_pages` once per space key with `space` set to it. Save each response verbatim to
   `<work>/<lens>-<type>.json`, then run
   `ingest-sources --run <run_id> --type ticket|page|goal --file <that file>`. Cite only the
   `ref` values it returns as `ticket`, `page` or `goal` evidence. For tickets it also returns
   `components`, `labels` and `created_at` when Jira has them: use them to group tickets for a
   demand table, and cite the ticket refs themselves.
   **Dependencies (security-cra).** Run `deps --run <run_id>`. It runs the dependency auditors this
   machine has (`npm audit` for a `package-lock.json`, `osv-scanner` for a lockfile it reads,
   `pip-audit` for `requirements*.txt` or `pyproject.toml`) in the root and in each manifest
   directory up to three levels below it, read-only, 60 s each, and caches every finding on the
   run. Directories it did not audit are listed under `not_audited`. Its output lists each auditor as `ran` (with `found`), `partial` (with `found`,
   and `reason` naming the manifests it could not audit) or `skipped` (with `reason`). Cite only the `ref` values it returns as `dep` evidence. A partial auditor, or one
   skipped with a manifest left unaudited (`not installed`, a failed run), is a gap: record the lens as `partial: <auditor> skipped (<reason>)`. One skipped with nothing to audit (the repo has no files of its ecosystem there: the pack names those reasons) is not a gap and does not make the lens partial. Never report "no
   vulnerable dependencies" for an auditor that did not run.
4. **Gather tolerantly.** Run `gather --run <run_id> --lens <lens>` when the pack names it: its
   declared steps at the scanned commit, each `ok`, `empty` or `error` with its hits. An `error`
   step makes the lens `partial: gather <step> failed`. The hits are a floor: read around them. Then do the pack's other gather steps. A missing file, an empty grep or a source
   that errors is recorded and the lens goes on. It never aborts the run. Record each gap in
   one of three states: `ran` (every source available), `partial: <which source was missing and
   what that left unchecked>`, or `skipped: <reason>` (nothing to read at all, for example no
   UI code for UX friction).
5. **Read once, then judge.** Read the gathered files and collect evidence first. Form no
   verdict while you are still reading. Then walk the pack's **named hypotheses** one by one.
   For each one, say what you pointed it at (files, greps, tickets) and what you found. A
   hypothesis you did not point at anything is not covered. Do not count it.
6. **Write candidates.** Write each finding as one JSON line in `<work>/<lens>.jsonl`, in the
   card form in `references/cards.md`, with `lens`, a `kind` from the pack's `kinds`, a `topic`
   per the pack's naming rule, and `anchors`. Before writing a line, compare it with `near`.
   If it is the same work as a known item, reuse that item's `topic` and `anchors` exactly, so
   it lands as `evidence-grew` and not as a re-worded duplicate. `propose` itself answers
   `suppressed` for a fingerprint the memory holds back. Give every card `impact` and
   `impact_why` from the pack's "Impact" table, and `risk` when you can judge the change's risk
   (`references/cards.md`). Leave `category` out for the lens default; you may move a
   `technical` card to `product`, never a `product` lens's card to `technical` (the store
   stores the lens default and reports `clamped` on the line: category picks the trust slice,
   and a relabel must not skip the person). Then predict, on **every** line: `predicted_verdict` is your own
   verdict as the judge (`accept`, `reject` or `defer`), required even on a fresh store with no
   precedent at all. Judge it from the evidence, the pack's rules, `near` (reasons, notes) and the
   `outcomes` notes; `predicted_why` says why in one line and names the closest precedent when
   `near` has one. A precedent informs your verdict and is quoted; it never replaces it. When
   your text names no precedent (no fp, not the found one's title), the store appends the one
   it found, as `closest precedent` when its decision matches your verdict and as
   `counter-precedent` when it contradicts it; a precedent you named is kept as written. `defer`
   means you cannot tell, not "no history yet". A line without a verdict still lands, but
   `propose` flags it (`warning: no-predicted-verdict`, `unpredicted` in the summary) and the
   store falls back to the precedent's decision. With no precedent either, the card carries no
   prediction at all: trust and `quality` leave it out of the agreement and count it only in
   `coverage` (the share of decided cards that carried a real prediction). Re-propose such a
   line with your verdict. Never write `score`, `band`, `mvp` or
   `delivery_risk.bus_factor`: the store computes them. Write `role` on **every** quoted
   `code`/`doc` row: `change` only when the fix the card's After line describes rewrites or
   removes that exact line, `keep` for every other quoted line (context, plug-in place, the code
   truth, the stated promise, a line still true after the fix). Do not lean on the pack's frontmatter `roles`: it is a fallback, and
   `propose` counts the rows it filled (`roles_defaulted`); re-propose those lines with roles
   (`references/cards.md` "Done roles").
7. **Budget: write every card, the store ranks.** Write every candidate the pack says to write.
   Do not cut to 4: `verify` allocates the slots in code (section 6) and files the rest in
   reserve, so nothing you verified is lost and nothing is cut by hand.
8. **Propose.** Run
   `propose --run <run_id> --file <work>/<lens>.jsonl`; it checks each `kind` against the pack's
   frontmatter `kinds` itself. Each output line is `created`, `held`, `evidence-grew`,
   `suppressed`, `duplicate` or `invalid:<why>`. `held` means an accepted rule or the team's
   direction exclude matches the new card (`held_by` names it): the store keeps it, never pushes
   it, and lists it on the sheet. A security-cra card is never held, only flagged (`created` with
   `flagged_by`): say which rule it touches when you show it. Exit 1 means some lines were invalid: fix those
   lines once and re-propose only them. A line that is still invalid is reported, not dropped
   silently.
   When one card is a prerequisite of another (this run's or an earlier one), record it:
   `link --from <prerequisite fp> --to <fp> --kind unblocks --by skill:dowser-<lens>`. Verify then
   lifts a reserve prerequisite of a ranked card into the ranked band (`lifted` in its output).
   Other kinds (`duplicate-of`, `follow-up-of`, `conflicts-with`, `related`) are recorded and
   shown by `show` and `links`.
9. **Progress line:** `<lens>: emitted <n>`. Guided: the wording in `references/guided-mode.md`
   "Progress"; this applies to every count line below.

A lens whose pack says `requires_connection: true` still runs unconnected, as `partial`, on code
and docs. Its candidates use `confidence: low` and name the missing source in `confidence_why`.
A lens is never reported as zero findings when it did not run. `skipped` and `partial` always
carry a reason.

## 6. Verify, then judge near-duplicates

1. Run `verify --run <run_id>`. It re-reads every `code` and `doc` quote at its path, and checks
   that every `ticket`, `page`, `goal` and `dep` ref was ingested by THIS run (`ingest-sources`
   or `deps`). Found quotes and ingested refs move the item to `verified`. A missing quote drops
   it with `verify-failed:<ref>`; a ref the run did not ingest drops it with
   `ref-not-ingested:<type>:<ref>` (an unconnected run ingests no tickets, pages or goals, so such
   a card never verifies). `git` and `sarif` evidence passes unchecked; the output says so, and a card
   with ONLY git/sarif evidence drops (`no-checkable-evidence`). Quotes are read at the run's head
   commit, the one the pushed links point at: a line that exists only as an uncommitted edit fails with
   `why: uncommitted`, so quote committed code (or tell the runner to commit first). A verified or
   pushed card you re-proposed with new evidence keeps its status; only the new evidence is checked,
   listed under `rechecked` (`checked`, or `held` with the note: that evidence is never sent). Print
   per lens, from its `per_lens` (`{lens: {emitted, verified, dropped}}`, the candidates this call
   checked): `<lens>: emitted <n>, verified <v>, dropped <d>`.
   Each quote check gives `line`, the line the quote was **found** on; `claimed_line` is your hint
   when it differs, and `drift` flags a hint more than 3 lines off. Cite the found line from then
   on (a re-propose of the card uses it); a drift is not shown to the runner.
   For every verified card with `delivery_risk`, `verify` measures `bus_factor` from git: the
   distinct authors of the commits that touched the card's anchor paths in the 90 days before the
   run's head commit, the same window as the areas map. The measured value replaces the card's
   (`bus_factor: {value, source: git-90d, claimed?}` in the result); when no commit in the window
   touched the anchors it keeps the card's (`source: card`).
   Then `verify` allocates the run's verified cards and prints `allocation`: each lens's MVP
   (its top card by score) first, then by score across lenses, at most 4 ranked per lens; run
   slots still free after that (16 per run) go to the highest-scored remaining cards of **any**
   lens, past the per-lens cap. The order everywhere is score (highest first; unscored last),
   then confidence (high, medium, low), then evidence count, then fp. `--per-lens` and
   `--per-run` override the caps when the runner asks. Every other verified card is
   `band: reserve`, kept and pushed, never dropped. Print per lens:
   `<lens>: ranked <r>, reserve <s>, MVP <title> (score <n>)`; an unscored MVP says `unscored`.
   Guided: "Summary wording" in `references/guided-mode.md` (top pick, also found).
2. For each dropped item, look at why. If you mis-copied a line, fix the quote in a new
   candidate line, re-propose it and re-verify it once. Do not loop.
3. For each verified item, run `similar <fp>`. It lists same-lens hits, and hits from **another
   lens** that share a symbol anchor `path#symbol` (`cross_lens: true`: one lens's card can be
   the union of another lens's cards on the same code). A shared whole-file anchor never makes a
   cross-lens hit, and generic topic words (`docs`, `md`, `lens`) never count as shared, so a
   quiet `similar` is not a missed union card. For each hit, judge whether the two describe the
   **same work** (same capability or defect, same place). Wording overlap alone does not count.
   - Same work, and the hit is open (`candidate`, `verified`, `pushed`) or `accepted`:
     `move <fp> --to merged --into <hit fp> --by agent:<harness>`. Tell the runner in the
     triage batch that it was folded in.
   - Same work, and the hit is `rejected` or `snoozed`: do **not** merge or reject it yourself.
     Show it in triage with "looks like <hit title>, <status> on <date> as <reason>". The
     runner decides. (`triage sheet` hands you the nearest such hit as the row's `lookalike`.)
     `propose` already named it when the card was created (`near_held` on the line: the held-back
     cards it shares a symbol anchor with, or an anchor and two topic words). The runner's answer
     on that row is kept: a reject or snooze records the pair as the same work (`duplicate-of`), a
     keep they name as different work (`distinct-from`), and a pair judged distinct is never
     flagged again.
   - Distinct: do nothing.
4. **Refuter (shadow; only when `prefs get refuter` is `shadow`).** For each card in band
   `ranked`, start one fresh subagent on the cheapest capable model with the reader's
   instructions in `references/refuter.md` and that card's `excerpt --fp <fp>` output, nothing
   else. Record the answers with `refute --run <run_id> --file <answers.json>`. It moves no band
   and hides nothing; without subagents, say `refuter: skipped (no subagents)`.

## 7. Pre-triage dialog

Load `references/triage.md` (statuses, moves, reason codes, budget, trust) and
`references/cards.md` (rendering). Then:

0. **Machine pre-triage.** Run `pretriage --run <run_id>`. The store checks each slice's trust
   itself (`references/triage.md` "Predicted verdicts and trust"); at level 1 it marks that
   slice's ranked cards predicted `accept` as `pretriaged_by: machine:dowser` and lists them
   under `pretriaged`. Tell the runner in one line which cards skipped this dialog and why
   (guided: "Summary wording", pre-sorted by Dowser). They are not shown card by card; the runner
   may still open, reject or snooze any of them. Every other verified card is in `for_person`.
   At level 0 the store lists under `would_pretriage` the cards level 1 would skip: say in one
   line that they are shown to the runner because the slice has not earned the skip yet (every
   slice starts at level 0 and earns level 1 on the runner's own keeps and accepts). Every answer
   in the dialog, a keep included, is recorded by `triage apply` as the record that earns it.
   Never mark a card yourself, and never claim a level the store did not report.
1. Run `triage sheet --run <run_id>`. Its `rows` are the ranked items of `for_person`, numbered
   in that order, then `reserve`, then `pretriaged`, numbered after them; use these numbers
   everywhere in the dialog (they do not shift after a move). Each row carries the card's
   `predicted_verdict` and `predicted_why`, and `lookalike`: the nearest rejected or snoozed
   `similar` hit. Judge a `lookalike` as section 6 says; only same work is shown as "looks like".
   First show one overview table of every row: number, lens,
   MVP mark, title, score (or `unscored`), size, confidence. Then show them in batches of at
   most 4 cards, rendered for the mode and `verbosity` (`references/cards.md` "Rendering"). The
   runner can keep or reject from the overview directly, or open any card by its number. List
   the reserve after it as one line of titles; any of them opens by its number like the rest.
   When the sheet has `held` rows (cards your rules held back), list them in one line after the
   reserve: "Held back by your rules: 9 Telemetry banner (rule-ab12), 10 ...". A `keep` the runner
   names on a held row is an **overrule**: it is recorded, and the card is pushed. `rest keep` never
   overrules. When `rules offer` lists a rule under `retire` (people overruled it twice), ask once
   whether to retire it: `rules retire <id> --by human:<name>`. Only the runner retires a rule.
2. For each card, ask the runner, with the multiple-choice tool if your harness has one, else
   a numbered list:
   - **Keep**: no move. It stays `verified` and is pushed when connected.
   - **Reject**: ask for the reason code (guided: as the plain questions in
     `references/guided-mode.md` "Triage") (`false-positive`, `already-known`,
     `not-our-direction`, `not-worth-it`, `wrong-size`, `other`). `other` needs a short note:
     ask for it, and do not record the move without it. Record with
     `move <fp> --to rejected --by human:<name> --reason <code> [--note "<text>"]`.
   - **Snooze**: `move <fp> --to snoozed --by human:<name> [--until YYYY-MM-DD]`. It comes
     back when its evidence grows, or at the first run on or after the date (ask "until when?",
     and accept no date). "What is snoozed?" is `list --status snoozed`, with each date.
   - **Merge**: ask into which item (a card in this batch or a known item), then
     `move <fp> --to merged --into <fp> --by human:<name>`.
3. Offer **"keep the rest"** at every batch. It ends the dialog with every remaining card
   kept, and no move is recorded for them.
   **One decision line.** The runner may answer for several cards at once, from the overview or
   a batch: `2 reject not-worth-it; 5 snooze 2026-12-01; 7 merge 3; rest keep` (`<n>[,<n>]`
   then `keep`, `reject <code> [note]`, `snooze [YYYY-MM-DD]`, `merge <n or fp>`; entries split
   by `;`). Collect the reason codes and notes the runner gave, then record the whole line with
   `triage apply --run <run_id> --by human:<name> --decisions "<line>"`. Every entry is checked
   before the first move: on exit 2 nothing moved; read each `problems` line to the runner, fix
   it with them, and apply again. On exit 1 the `refused` cards were decided elsewhere after the
   sheet (their `current` status says how); say so, and the `applied` ones stand. When the runner
   wants to see the moves before they are recorded, add `--dry-run` first: it prints
   `would_apply` and changes nothing. Single `move` calls (step 2) stay valid for one card.
4. `<name>` is the runner's name as they give it, or `runner` if they decline. Never record a
   human decision the runner did not make in this dialog.
5. **Rule offers.** After the dialog, run `rules offer` (at most two new offers per run; kinds in
   `references/triage.md` "Rule offers"). Present each new offer **once**, as its draft text and the
   items it came from, as one yes/no question. Guided wording by `kind`:
   - `exclude`: "You turned down <titles>. Should Dowser stop suggesting <lens> ideas about <tokens>?"
   - `later`: "You put off <titles> twice. Should Dowser hold back <lens> ideas about <tokens> until
     <until>? After that day they can come back on their own."
   - `focus`: "You accepted <titles>. Should Dowser look for more <lens> work like <tokens>?"
   - an offer with `record` (a rule formed from your same-work calls): lead with its `record.why`,
     e.g. "Dowser re-proposed what you snoozed 2 times in 3 runs. A rule would hold 3 cards and
     spares nothing you accepted. Stop suggesting these?"
   The runner can accept it (optionally edited:
   `rules accept <id> --by human:<name> --text "<edited>"`), or decline it
   (`rules decline <id> --by human:<name>`). Do not offer a declined rule again. `rules offer`
   never returns it. An offer the runner left unanswered on an earlier run comes back in
   `earlier` (marked `earlier: true`): present those after the new offers, once per run, with
   the same accept / decline choice - an unanswered offer is a question still open, not a no.

**Dowser never marks anything `accepted`.** Acceptance is a human act in Jira. If the runner
explicitly says, while offline, "accept this one", record
`move <fp> --to accepted --by human:<name>`. Never infer acceptance from "keep", from silence,
or from "looks good".

## 8. Push (connected only)

1. Run `outbox --run <run_id>`; it reads every pack's frontmatter `kinds` itself. It prints the
   tool arguments `{project_key, run_id, proposals_json, repo_url?, head_sha?, lens_kinds_json?, more?}`,
   and Forge refuses any record whose kind its lens does not have. `proposals_json` holds
   the verified, un-rejected items that were not pushed yet, plus pushed items whose evidence
   grew, at most 50 per call.
2. If `proposals_json` is `"[]"`, skip to step 6.
3. Call `dowser_proposals_push` with every field except `more`, exactly as printed. Do not edit
   them. Save the response verbatim to `<work>/push.json`.
4. Run `ingest-push --file <work>/push.json`. Exit 1 means some were refused. List each refused
   item with its `why`. They stay local and go out on the next run's push; this run's outbox skips them.
5. If the outbox printed `"more": true`, go back to step 1. Stop when `more` is absent.
6. **Areas** (skip when `dowser_areas_push` is missing). Run `areas --run <run_id>`, call
   `dowser_areas_push` with its output exactly as printed, and check the response is `{stored}`.
   There is no ingest step. This feeds the inbox's map of where the code changes most. If it
   errors, say so in one line and go on. Guided mode: "Dowser also sent a summary of which parts
   of the project change most often."
7. **Reflect** (skip when `dowser_reflect_sync` is missing). Run the reflect sync from
   section 3 again. The rule offers from section 7 step 5 now go to Forge, where a person can
   accept or decline them; their decision arrives on the next run's section 3. If the call
   errors, say so in one line and go on; the offers stay `offered` locally.

When the push tool errors, say so in plain words. Items stay `verified` locally and go out on
the next connected run. Never retry in a loop. A push puts items in the Dowser inbox in Jira; the
Jira issue appears only when a person accepts the item there.

## 9. Finish and summarize

0. Run `delivery --run <run_id>`. It re-reads every accepted card's quoted evidence at this run's
   commit and prints what changed: `resolved` (the quoted problem is gone), `partly`, or `present`
   (still in the code), with the commits that named the card's Jira issue. Read-only.
1. Write the lens report to `<work>/lenses.json` and run
   `run finish --run <run_id> --lenses @<work>/lenses.json`. The `@` form avoids shell quoting.
   The JSON maps each lens to
   `{"state":"ran|skipped|partial","reason":"...","emitted":n,"verified":n,"dropped":n}`.
   Omit `reason` only for `ran`. Omit a count only when it was never measured (a skipped lens
   has no `verified`). Never write 0 for a count you did not measure. Do not count `truncated`:
   `run finish` adds the store's own allocation per lens (`ranked`, `reserve`,
   `reserve_titles`) and prints it.
2. Print the summary:
   - the run's mode and scope (`full`, `full re-anchor`, `incremental since <date>`, or
     `focused on <goal/area> - partial`);
   - per lens: state, verified count, its MVP (title and score), and "top N of M" with the
     reserve titles when cards went to reserve (from `run finish`'s `reserve_titles`), and what
     the team's rules held back (`held`): "held back by your rules: 3 (rule-ab12: telemetry)";
     and, when `run finish` gives `known_work`, how much of the lens's output was known work:
     "re-worded known work: 2 of 9 (1 judged same, 1 distinct)";
   - the machine pre-triage, when `pretriage` marked cards, and any trust change
     (`trust_events` printed by `ingest-verdicts` or `move`): the slice, the level it moved to
     and the reason (guided: "Summary wording");
   - skipped and partial lenses, each with its reason (guided: "Summary wording" in
     `references/guided-mode.md`);
   - triage outcome: kept, rejected, snoozed, merged; pushed, with inbox links when connected;
     accepted items with their Jira issue key and link;
   - unapplied verdicts and refused pushes, if any;
   - when the runner asks how the scans are doing, `quality` answers per lens version: accept rate,
     ranked against reserve, prediction agreement, outcomes and delivery, each with its `n`;
   - delivery changes from step 0, one line each (`DW-3 SHOP-12: resolved, named in 2 commits`).
     A card Jira calls Done whose state is `present` is worth saying out loud: the issue closed,
     the quoted problem did not.
3. **No proposals is not "all clear".** Say what ran, against what, and what was skipped or
   partial, for example: "No proposals. Opportunity ran on code and docs only (not connected),
   UX friction and Security ran in full, Doc drift was partial (no Confluence)." Never write
   "all clear", "no issues" or "everything looks good".
4. **Share.** When the runner asks to share or export the results ("as markdown", "for a doc"),
   run `share --run <run_id>` and print its `markdown`. It lists evidence by ref, without
   quoted lines. Dev: as is. Guided: reword it with the vocabulary of `references/guided-mode.md`
   (lens names in words, no version ids, file paths or fingerprints). Do not save it into the
   project.

## 10. Ask-why

Any time after a run, when the runner asks why a proposal exists ("why this one?", "where did
that come from?"), run `show <fp>` and answer **only** from what it returns: the card, every
evidence row, and the transition history. Do not rescan or re-read the code to answer. If the
stored evidence does not answer the question, say so and offer a new scan. To find the `fp`,
use the card list printed in this session. In a later session, ask the runner which card they
mean, by its title or its Jira link.

## 11. Headless - no runner

A run is headless when nobody can answer a question: a non-interactive harness call
(`claude -p`, `codex exec`), a scheduled or CI job, or a runner who said "don't ask me anything".
It runs the same pipeline up to the point where a person would decide, and stops there.

1. **Mode from the arguments** (section 1): `mode:`, else the stored `mode`, else `dev`. Never
   ask, and never `prefs set` an answer nobody gave.
2. **Preflight, verdict pull, start, lenses, verify** (sections 2 to 6 step 2) as usual. A
   preflight failure stops before `run start`, so no run is opened. Skip section 6 step 3: a
   merge is shown to a runner in triage, so headless leaves both cards as they are.
3. **Pre-triage, then stop.** Run `pretriage --run <run_id>` (section 7 step 0) and nothing
   else from section 7: no dialog, no `rules offer`, no `move` by `human:` - "keep the rest" is
   the default for every card. Skip section 8: nothing is pushed. The verified cards stay
   `verified` and go out with the next connected run's outbox, where a person triages them.
4. **Always `run finish`** (section 9 step 1) with every lens's state, reason and counts. When a
   step after `run start` fails, still finish: `run finish --run <run_id> --lenses <the states
   so far> --status failed`, with each lens not reached as `skipped` with that reason. A run is
   never left open: an open run is closed as `abandoned` a day later and its fetched text is
   dropped.
5. **Summary** (section 9 step 2) in the run's mode, opened with one line saying it was headless.
   Dev: `headless: no triage, nothing pushed; <n> verified cards wait for a person
   (<p> pre-sorted by Dowser)`. Guided: "Dowser ran without anyone to ask, so nothing was
   sorted or sent to Jira. <n> proposals wait for you; <p> of them Dowser already pre-sorted."
   Drop the "pre-sorted" part when `pretriage` marked none.

## 12. Build mode - implement accepted work

`/dowser build DW-n` (or `build` with no ref) is the hand-off from a person's Accept to a coding
agent. It needs `dowser_work_list`, `dowser_work_get` and `dowser_work_report` in your tool list
(any of them missing: say "build mode needs the Dowser work tools" and stop). It edits the
repository only because the runner asked for this item by name.

1. **Pick the item.** With no ref, call `dowser_work_list` with `{project_key, queue: "open"}` and
   show the list (ref, title, Jira key, work status); the runner picks one. Never pick for them.
2. **Read the brief.** Call `dowser_work_get` with `{ref}`. It returns the card (body, evidence
   linked to the commit it was verified at), its Jira issue, and `done_when`: the quoted lines
   that must be gone ("no longer contains") and the quoted lines that must still be there
   ("still contains": the plug-in place, the code a doc must match). Read the card's Flow and
   Expected impact; they are the plan.
3. **Say you started.** `dowser_work_report` with `{ref, status: "started"}`. It leaves a
   comment on the Jira issue.
4. **Implement** on a branch the runner names, or `dowser/<ref>` if they do not care. Keep to
   the card's scope; a change the card did not ask for is a new card, not part of this one. Run
   the repository's own tests and gates. Show the runner the diff before any commit, and commit
   only when they say so. Never push or open a pull request unless they ask.
5. **Check it against the card.** Every "no longer contains" line must now be false (the quoted
   line is gone from that file), and every "still contains" line must still be true: never
   delete a must-stay line to make the card look done. Say which ones hold and which do not.
6. **Report.** `dowser_work_report` with `pr_open` (and `url`) when a pull request exists,
   `done` when the change is merged, `blocked` with a `note` when it cannot be finished. The
   next scan's `delivery` step re-checks the quotes at the new commit, and the Learning tab
   shows the result: that, not this report, is how the team learns it was delivered.

A headless run (section 11) never enters build mode: there is nobody to show the diff to.
Build mode never accepts, rejects or edits a card. If the work shows the card was wrong, say so
and suggest the runner rejects or rates it in Jira.

## 13. Answer an ask - check a doubted card

A reviewer who doubts a card can snooze it in Jira as an ask: a question, usually its
"Falsified if" line. `/dowser answer` (or `answer DW-n`) runs that check. It needs the three work
tools, as build mode does.

1. With no ref, call `dowser_work_list` with `{project_key, queue: "questions"}`. Show the asks
   (ref, title, question) and let the runner pick one.
2. `dowser_work_get` with `{ref}` returns the card, the `question` and `falsified_if`. Run only
   that check, read-only, in the repository: read the code, run a test or a command. Never edit,
   commit or push for an ask.
3. Answer with `dowser_work_report`: `{ref, status: "done", note}` when the check ran, the note
   saying what it found and where; `{ref, status: "blocked", note}` when it cannot run here, the
   note saying why. The answer reopens the card in Jira, shown as your word. A quote that
   proves it reaches the card only through the next scan's verify and push, never through the note.

## Invariants

- **A scan never edits, stages, commits or pushes the repo.** No file is created inside it: no
  work files, no caches, no notes. A scan reads it and runs read-only git commands only. The one
  exception is build mode (section 12), which the runner starts by name for one accepted item;
  even then Dowser never commits, pushes or merges on its own, and never touches `~/.dowser`
  outside `dowser.mjs`.
- **The agent never writes the store directly.** All memory goes through `dowser.mjs`. Never
  open the database file, run SQL, or hand-edit `~/.dowser`.
- **Never self-approve.** Only a human accepts, rejects, snoozes or merges into another person's
  item. The agent records a merge only for a same-work duplicate (section 6). The one machine
  act is the store's pre-triage at trust level 1 (section 7 step 0): it skips the runner's
  pre-triage for a slice whose predictions earned it, moves no status, and the person still
  decides every such card in Jira. Acceptance is a person's click, always, with one exception
  the skill never takes: delegated triage, which a person switches on for one inbox in Dowser
  Settings, lets the Temper loop decide there through `dowser_verdicts_record`. This skill never
  calls that tool; it only ingests the `delegate:temper` verdicts it returns, and they never count
  toward trust.
- **Unmeasured is not zero.** A lens that did not run is `skipped` with a reason. A source that
  was missing makes the lens `partial`. A value you did not compute is omitted, never `0` and
  never `null`.
- **Every claim quotes its evidence.** `code` and `doc` evidence quotes a line verbatim, and
  `verify` re-reads it. A proposal without evidence is not written.
- **Budget is enforced in code and disclosed.** `verify` allocates 16 ranked per run: each
  lens's MVP first, then by score up to 4 per lens, then any free run slot to the best remaining
  card of any lens; the rest is kept in reserve, never cut, and the summary says "top N of M"
  with the reserve titles.
- **Exit code asserted on every script call.**

## References

- `references/cards.md` - the card: fields, five body sections, evidence rules, effort and
  confidence anchors, dev and guided rendering.
- `references/triage.md` - statuses and moves, reason codes, snooze, merge, resurfacing, rules,
  exemplars.
- `references/guided-mode.md` - preflight wording, vocabulary, ask-why patterns.
- `references/lens-authoring.md` - how a lens pack is built, versioned and forked.
- `references/refuter.md` - the shadow refuter: when it runs, and the fresh reader's instructions.
- `lenses/opportunity.md`, `lenses/ux-friction.md`, `lenses/doc-drift.md`,
  `lenses/security-cra.md` - the four packs.
