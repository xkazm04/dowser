# Territory dossier - Scan and ranking engine (skill/lenses, skill/SKILL.md, verify / scan-score / score / budget / predict / fingerprint / quality)

Commit: 9b6061488a1d4cc69bbf1e263df75a3de945bd3e - written 2026-11-25

## Why this area

Dowser exists to answer "what should this product build next?" with verified, fingerprinted
backlog cards (AGENTS.md:3-7). Everything else - the Forge inbox, the triage memory, the Jira
push - carries or remembers what this area produces. The area is the four lens packs (prompts the
agent runs: `skill/lenses/*.md`, 199 lines each), the procedure that drives them (`skill/SKILL.md`,
588 lines, sections 4-6), and the deterministic code that turns the agent's candidates into a
ranked run: evidence verification (`verify.mjs`, 282 lines), the `scan-score/1` number
(`scan-score.mjs`, 72), the 16-card budget with reserve band and MVPs (`budget.mjs`, 146), the
predicted verdict with a quoted precedent (`predict.mjs`, 159), fingerprints (`fingerprint.mjs`,
126), the per-lens-version quality ledger (`quality.mjs`, 73) and the fixture scorer used by
`tools/lens-eval.mjs` (`score.mjs`, 234). Git heat: 66 commits touched these paths in the last 90
days (`git log --since=90.days --oneline -- <paths> | wc -l`), the last on 2026-11-06. The operator
chose this area: "the quality of each proposal card" is the product.

## Who uses it, for what

- **The runner** (a developer in Claude Code or Codex) types `/dowser`, waits for one scan, and
  pre-triages ~16 ranked cards (SKILL.md section 7). Job: a short list where every card is real,
  worth doing, and specified well enough to hand to a builder or to `/dowser build DW-n`.
- **The product person in Jira** (guided mode, `skill/references/guided-mode.md`) reads the cards
  in the Forge inbox and accepts, rejects or snoozes. Job: trust the ranking enough to triage the
  top of the list first; never be shown a fabricated quote.
- **The Temper loop** (`/temper`, AGENTS.md "Temper") triages as `delegate:temper` and builds what
  it accepts, many cards a day across three repos. Job: cards with a falsifiable claim and a done
  condition a builder can verify.
- "Done well": every card verifiably real (quote exists at the scanned commit), the top of the
  ranking is what a senior PM would pick first, predicted verdicts agree with the person often
  enough that L1 pre-triage is safe (`skill/references/triage.md:202-212`).

## What it does today

Flow (SKILL.md sections 4-6):
1. `run start` picks mode `focused` / `full` / `incremental` (SKILL.md:177-181); incremental scans
   the diff since the last scanned head plus importers and docs that name them (SKILL.md:205-207).
2. Per lens, in order opportunity, ux-friction, doc-drift, security-cra (SKILL.md:214): load the
   pack and its worked examples (`skill/references/examples/<lens>.md`); `context` returns
   `suppressed`, `near` (open/held-back/accepted items with the person's reason and note), `rules`,
   `exemplars` (5 newest accepted), `outcomes` (right/partly/wrong of built items) and `direction`
   (SKILL.md:223-243). Connected runs fetch tickets / pages / goals through the Forge MCP and
   `ingest-sources` them; security-cra runs `deps` (npm audit, osv-scanner, pip-audit).
3. Each pack is a fixed template: What it finds, Direction, Gather (numbered shell/grep steps, e.g.
   opportunity's demand sweep and theme counts, `skill/lenses/opportunity.md:43-83`), Sources,
   named Hypotheses H1-Hn with a closed `kind` each (`opportunity.md:95-111`), Ranking
   (`opportunity.md:113-128`: demand tier > goal fit > focus > code readiness), an Impact table,
   Evidence rules, Artifacts (supporting views: demand table, flow view, WCAG table, dependency
   table), Topic naming, Examples, No finding.
4. "Read once, then judge" (SKILL.md:259-262): walk each named hypothesis and say what it was
   pointed at. Write every candidate as JSONL with `impact` + `impact_why` from the pack's table,
   optional `risk`, and a mandatory `predicted_verdict` + `predicted_why` (SKILL.md:263-285). Never
   write `score`, `band`, `mvp` or `bus_factor` - the store computes them. Write every card; do not
   cut to 4 (SKILL.md:286-288).
5. `propose` fingerprints each line: sha256 of `lens|kind|topic|sorted anchors`, title and wording
   excluded (`fingerprint.mjs:55-63`), so a re-worded duplicate of a known item lands as
   `evidence-grew`, and a suppressed fp is refused. `predict.mjs:58-65` fills effort from size,
   risk from `delivery_risk.blast`, clamps category to the lens default (`predict.mjs:43-48`), and
   computes `scan-score/1`: `round(10 * impact * confidence_w / (1 + (effort-1)/9) * risk_factor)`
   with confidence low/medium/high = 0.5/0.75/0.95 and risk_factor `1 - (risk-1)/20`, 0.75 when
   absent; no impact or effort -> unscored, never 0 (`scan-score.mjs:56-72`). The formula is a copy
   of the registry's scan-sweep scorer: a change is `scan-score/2`, never an edit
   (`scan-score.mjs:4-5`). `closestPrecedent` finds the nearest decided item of the same lens by
   shared normalized anchors (weight 10) or 2+ shared topic tokens (`predict.mjs:103-117`);
   `predictionOf` keeps the judge's verdict and appends the precedent as `closest precedent` or
   `counter-precedent` (`predict.mjs:146-159`).
6. `verify` (`verify.mjs:196-281`): every `code`/`doc` quote must be found, whitespace-normalized,
   in the file at the run's head commit (uncommitted -> `why: uncommitted`), near the claimed line
   (+-30) or anywhere in the file; `ticket`/`page`/`goal`/`dep` refs must have been ingested this
   run; `git`/`sarif` pass unchecked and a card with only those drops (`no-checkable-evidence`).
   Bus factor is measured from git (distinct authors on the anchor paths, 90 days) and overrides
   the card's claim (`verify.mjs:170-194`).
7. `allocateRun` (`budget.mjs:42-126`): each lens's top card is its MVP (one guaranteed ranked
   slot), then by score up to the pack's `budget` (4) per lens, then free run slots (16 per run) go
   to the best remaining card of any lens; the rest are `band: reserve` (stored, pushed, collapsed,
   never lost). Tie-break: score, confidence, evidence count, fp (`budget.mjs:25-29`). A reserve card
   recorded as `unblocks` a ranked card is lifted into the ranked band, displacing the weakest plain
   ranked card (`budget.mjs:80-105`).
8. `similar` judges near-duplicates, including cross-lens hits on a shared `path#symbol`
   (SKILL.md:342-355); trust slices pre-triage ranked predicted-`accept` cards at L1
   (`triage.md:202-212`).
9. Evaluation: `quality` (`quality.mjs:96-145`) reports per lens x lens_version x model the human
   accept rate, accept rate per band (ranked vs reserve), prediction agreement, outcome ratings and
   delivery re-checks; only `forge:`/`human:` deciders count (`quality.mjs:90,114`).
   `tools/lens-eval.mjs` runs one headless Claude Code scan of one lens on a seeded fixture
   (`skill/scripts/tests/fixtures/lens-fixture/`) and `score.mjs:145` scores `recall_at_budget`
   (found / min(seeded, budget), ranked band only), priority-1 found, focus found, precision,
   decoy hits and direction violations.

What it does unusually well (what the council should evolve):
- **Detection and verification are separate, and verification is code.** No card reaches a person
  with a quote that does not exist at the scanned commit (`verify.mjs:1-10`). Campaign: 65 of 65
  cards real when checked by hand (`docs/evals/campaign/REPORT.md:13`).
- **Identity is wording-independent.** The fingerprint ignores title and prose, so memory
  (suppress, evidence-grew, precedent) survives re-wording across runs (`fingerprint.mjs:1-5`).
  Campaign: every merged, snoozed and rejected item stayed suppressed across all later scans
  (REPORT.md:17).
- **Ranking is a stored number with its breakdown**, one formula shared with the registry's
  scan-sweep, so every consumer sorts the same way (`scan-score.mjs:8-11`).
- **Nothing paid for is discarded**: the reserve band keeps every verified card; MVPs guarantee
  coverage of every lens (`budget.mjs:2-7`).
- **Shadow-mode prediction with earned trust**: the judge's verdict is recorded before a person
  sees the card, precedent quoted, and trust is earned per slice from agreement
  (`docs/contracts/scan-finding-1.md:27-29,66-71`).
- **Lens packs are versioned prompts with a measurement discipline** (`skill/lenses/CHANGELOG.md`,
  `skill/references/lens-authoring.md` "Measuring a lens").

## Measured state

- `npm test` at this commit: 394 tests, 394 pass, 0 fail, 185.5 s (re-run 2026-11-25). Test files
  touching the area: `score.test.mjs` 16, `verify.test.mjs` 10, `lens-packs-c1.test.mjs` 6,
  `scan-score.test.mjs` 5, `fingerprint.test.mjs` 5, `lens-eval-band.test.mjs` 4, `quality.test.mjs`
  1 (`grep -c "test("`).
- **lens-eval: not re-measured.** `tools/lens-eval.mjs` needs a live headless Claude Code scan per
  lens (header, `tools/lens-eval.mjs:1-25`). Last readings (`~/.dowser/evals.jsonl`, 29 rows; pack
  CHANGELOG, commit 7cf3561, 2026-11-05, fixture v4, claude-opus-5-5): opportunity 0.3.2 n=2,
  ux-friction 0.3.3 n=2, doc-drift 0.3.3 n=2, security-cra 0.3.3 n=2: **recall_at_budget 1.0 in
  every run**, priority-1 all found, focus 1/1, direction violations 0; precision 1.0 except one
  ux run at 0.833 (a real unseeded finding landed on a decoy's file). Plain recall 0.8-1.0.
- **Current pack versions**: opportunity 0.3.2 (measured), ux-friction 0.3.3 (measured),
  doc-drift 0.3.4 and security-cra 0.3.4 (not measured: wording changes after the 2026-11-05 run,
  CHANGELOG). The caller's note that "the 0.3.2 packs are unmeasured" is partly stale: the
  scan-finding/1 behaviour of every pack is measured once, n=2, on fixture v4 only.
- **The fixture has saturated.** Fixture v4 seeds 6 findings per lens (plus 3-5 decoys) against a
  budget of 4 (`_expected.json`). recall_at_budget has read 1.0 on every row since fixture v2/v3,
  across 0.2.0 -> 0.3.3 pack rewrites. The CHANGELOG says so itself for security-cra 0.3.3: "the
  fixture shows the gather fixes as no loss, not yet as a gain". Precision on a real repository:
  "not hand-verified yet" for all four packs (CHANGELOG).
- **Human-side ledger** (`node skill/scripts/dowser.mjs quality`, run 2026-11-25 on this repo's own
  store, all claude-opus-5-5; deciders were mostly the campaign agent "playing the team"):
  decided n per slice 1-9; accept_rate 1.0 in 7 of 11 slices; doc-drift 0.3.0 accepted **5 of 5
  reserve-band cards** (band cut not separating); prediction agreement 0/9 (doc-drift 0.3.0), 0/5
  (ux 0.3.0), 0/2 (security 0.3.0), 3/6 (opportunity 0.3.0), then 5/5, 2/2, 2/2, 1/1 for 0.3.1+.
  Delivery re-check of accepted cards: 2 `resolved` of 31 checked, 27 `partly`, 2 `present`.
- **Real-repo volume** (Temper, `docs/evals/temper/2026-11-05.md:5-7`, `2026-11-06.md:5-7`):
  dowser 49 + 13 cards, bp 47 + 22, personas 51 + 39 over two days; $9.60-$24.88 per repo-day;
  accept caps (10, then 30 a day) bound every inbox; rejects 1-7 per repo-day, most non-accepts
  were cap snoozes. Temper verdicts are `delegate:temper`, not a person.
- Campaign (10 self-scans, `REPORT.md:11-17`): 65 cards, 65 real, 58 accepted, outcomes 48 right /
  10 partly / 0 wrong; $51.67 total; convergence to 2 then 1 card by wave 10. "My acceptance rate
  (58 of 65) is above a real team's ... rejections are Dowser's only negative signal" (REPORT.md:80-81).
- Dogfood (n=1, `docs/evals/dogfood-2026-10-29.md`): 15 cards, 13 real / 2 partly / 0 wrong.
- Duplicate rate across reruns on a real repository: **not measured** (open step 2 of
  `docs/concepts/project-status-and-next-steps.md:202-205`).
- Prompt size: ~21,059 words read per scan (REPORT.md:50).

## Recent history

Last 90 days (66 commits): scan-finding/1 landed 2026-10-30 (`f9e75bf`: scored cards, budget in
code, reserve band, MVPs, earned L1 pre-triage); self-scan hardening (`7b6f408`: judge verdicts
kept, free slots by score, measured bus factor, found-line drift); category clamp (`f4b560b`);
verify at the scanned commit and `no-checkable-evidence` (`8b47642`); relationship edges and the
prerequisite lift (`ba1e541`); delivery truth re-check (`8374077`); quality ledger (`d263bf4`);
fixture v4 with the gather commands' blind spots, and six gather-grep fixes (`79ceff8`, `0932a99`,
`ca70b6c`, `d97244a`, `1a7cabf`, `c0c91d7`, `9eb5f54`); doc-drift reads the whole 120-day window
(`f45e3b1`); security-cra manifest refs (`4bf7ae3`). Nothing since 2026-11-06.

Decided / rejected directions - do not re-propose:
- **Scanning on Forge, BYOM, CI webtrigger, Forge code access**: dropped by design; the scan runs
  locally (status doc reconciliation table, decision D1/D11).
- **Editing scan-score/1 in place**: forbidden; a formula change is `scan-score/2`, made in the
  registry's scan-sweep first (`scan-score.mjs:4-5`).
- **The agent cutting to 4 by hand**: replaced by code allocation (SKILL.md:286-288).
- **A product lens labelling its own cards technical**: clamped (`predict.mjs:33-48`).
- **Lenses 5-7 (tech debt, decision consistency, delivery risk)**: planned after the Dec 1 gate as
  stubs (status doc step 7) - a new lens is allowed, but "code structure" was out of scope by
  design (REPORT.md:34-35).
- **Lens changelog inside packs**: moved out because the agent read it every scan (`a08b00f`).

## Known limits and open questions

- **The instrument cannot tell a better pack from a worse one.** recall_at_budget 1.0 on every
  run; a pack rewrite and its predecessor score the same (CHANGELOG security-cra 0.3.3). No
  real-repository precision for any pack.
- **verify proves a quote exists, not that it supports the claim** (dogfood lesson 3: 3 of 6
  evidence rows of a card were filler and passed).
- **Cross-lens score comparability is assumed, not checked.** Free slots compare scores across
  lenses (`budget.mjs:71-79`), but each pack sets `impact` from its own table: security-cra tops
  at 10 (`security-cra.md:134`), ux-friction 9 (`ux-friction.md:134`), opportunity 9 with goal fit
  (`opportunity.md:136-143`), doc-drift 8 (`doc-drift.md:140`). Unconnected opportunity cards are
  capped at impact 2 and `confidence: low`.
- **Every input to scan-score/1 is a model judgment** (impact, confidence, effort size) except
  risk from blast and the measured bus factor; nothing deterministic anchors the number.
- **Prediction agreement is near-trivial where accept rates are ~1.0**; whether predicted verdicts
  carry information beyond "accept" is unknown. Reserve-band accepts equal ranked-band accepts in
  the one slice with both.
- **Delivery re-check: 27 of 31 accepted cards read `partly`**: whether cards' done conditions
  are too vague or the check too strict is open.
- **No cross-lens de-duplication beyond shared symbols**; a deferral to another lens can lose the
  fix (dogfood lessons 1-2).
- Duplicate rate across reruns on a real repository: never measured.
- The campaign's world was invented by the same agent that triaged; Temper triage is delegated.
  Real human verdicts on a real repository: very few.

## Constraints

- AGENTS.md Rules: plain ESM `.mjs` with `// @ts-check` and JSDoc; **zero runtime dependencies**;
  Node 22.13+ (`node:sqlite`). **A scan never writes into the scanned repository** (memory in
  `~/.dowser/`, work files in the OS temp folder; build mode is the one exception). **Store writes
  go through `skill/scripts/dowser.mjs` only**; every status move is compare-and-set; `evidence`
  and `transitions` are append-only. **Absent values: omit the key; never `null`, never `0` for
  something unmeasured.** **Strings are English only. Card copy lives in the lens packs and
  `SKILL.md`, not in scripts.**
- Gates: `npm run typecheck`, `npm test`; when `forge/` changes also the forge gates (AGENTS.md).
- `scan-score/1` is shared with the registry's scan-sweep and lens-scan (`docs/contracts/
  scan-finding-1.md`); a change to its formula is `scan-score/2`. `dowser-proposal/2` is the wire
  format; Forge holds byte copies of shared pure modules (`forge/src/shared/`,
  `npm run forge:check-shared`).
- Pack discipline (`skill/references/lens-authoring.md`): pack under 200 lines, worked examples in
  `references/examples/`, every version recorded with its fixture score, n and date.
- A live lens-eval run costs real money (one headless scan per lens; campaign scans $3.54-$6.91
  each). The Codegeist deadline is 2026-12-22; judging runs Jan 5 - Feb 3, 2027 on production.
- Out of scope for this hunt (sibling runs own them): the Forge Jira inbox UI and backend
  (`triage-inbox`), and the verdict -> memory -> next-scan loop (`memory.mjs`, reflect, rules,
  hydrate: `triage-memory`). Proposals here may consume their outputs but should not redesign them.

## Standards (registry knowledge sync)

`.ai/registry-map.json` (stats: 0 stale verdicts, 0 recorded deviations): `skill-procedure`
(SKILL.md) -> agent-memory, test-harness, agent-instruction-files; `lens-templates`
(`skill/lenses/`) is **weakly governed** -> agent-instruction-files, docs-sync, prompt-assembly,
delivery-analytics, hitl-approval, templates-scaffolding; `proposal-model` (fingerprint, verify) ->
agent-memory, eval-harness, probe-confirmed-model-proposals, quality-gates, module-design. Every
pair is `unknown` (never judged). Subjects that govern the decisions here, by registry query:
- `eval-harness` / `discriminating-task-selection` (a scenario every candidate passes moves no
  ranking), `unaided-baseline-screening`, `metric-role-contract`, `probe-the-decision-not-the-artifact`,
  `judge-stability`.
- `judgment-guardbands` / `deterministic-backbone`, `narrate-dont-rescore` (a model contributing to
  a user-visible score).
- `probe-confirmed-model-proposals` / `probe-per-proposed-line`, `found-not-hinted`,
  `cross-engine-agreement`.
Seats may cite `standard: <subject>/<technique>` in a proposal's evidence.

## Lens for LLM-powered areas

The lens packs are prompts the agent runs; this area is LLM-powered. Read
`<registry>/skills/tiger/references/llm-lens.md` as a lens for proposals
(grounding, prompt + raw-response capture for evals, model x effort per sub-task, deterministic
floors), not as an audit to complete. No tiger 2.x engine notes exist for this repo.
