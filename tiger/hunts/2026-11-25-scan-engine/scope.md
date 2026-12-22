# Scope - Scan and ranking engine (2026-11-25-scan-engine)

**Thesis:** turn a Dowser card from a verified description into a measured claim. The eval should be
able to say "worse", on the fixture and on real decided scans. Every card should carry a done contract
the store re-checks. Every quoted word should be verified, Jira's included.

Council: GPT 6.2 Astra (codex), Claude Opus 5.5 and Claude Fable 5.2, all live. Judge: Opus 5.5.
Unattended run: nothing here is approved. The operator picks the items.

## Core

### C1 - lens-eval cuts at the budget and scores the order
- **Outcome:** a pack change that buries a priority-1 finding reads worse. Today every ranked-scope
  row reads recall_at_budget 1.0 because one-lens scans rank every survivor.
- **Change:** `skill/scripts/lib/score.mjs`: `emittedOf` carries score, confidence and evidence count.
  `scoreLens` cuts at the MVP plus `byRank` up to the pack budget (`budget_scope: cut`, so it is never
  compared with `ranked` rows) and adds `ndcg_at_budget` (p1 3, p2 2, p3 1, decoy/excluded 0),
  `p1_worst_rank`, and `impact_err` against an `expected_impact` per seeded item.
  `tools/lens-eval.mjs`: save each run's `show` capture beside its row, and add `--rescore <capture>
  [--per-run n]` at $0. `skill/references/lens-authoring.md`: record the new scope.
- **Effort:** S. **Depends on:** none.
- **Verify:** unit test: 6 survivors with budget 4 give 4 ranked and 2 reserve, and a seeded item at
  rank 5 is listed in `reserve_hits`. P14's five-seed replay gives nDCG@4 1.000 in ideal order and
  0.674 reversed, while band recall stays 1.0 in both. `--rescore` of a capture reproduces its row
  exactly, and with `--per-run 2` it gives a different row.
- **Sources:** P07 (lead, Opus), P01 (a, b), P14, P16 stage R, P19. **standard:** eval-harness/discriminating-task-selection.

### C2 - Fixture v5 with red controls, and the first measurement of all four current packs
- **Outcome:** doc-drift 0.3.4 and security-cra 0.3.4 get their first fixture number, and every pack
  gets a number that can fall.
- **Change:** `skill/scripts/tests/fixtures/lens-fixture/`: 8 seeded items per lens, including a
  low-impact priority-1 item set against a high-impact priority-3 one. Add `expected_impact` to
  `_expected.json`. Before any pack is judged, run a red control per stage: two Impact rows swapped
  must lower nDCG/impact_err. Run lens-eval n=2 per pack and record the results in `skill/lenses/CHANGELOG.md`.
- **Effort:** M (plus about $3-7 per scan, 8 scans). **Depends on:** C1.
- **Verify:** at least one pack reads `ndcg_at_budget` or recall at the cut below 1.0. The
  swapped-Impact control scores lower than the current pack on the same fixture. Each CHANGELOG
  entry carries its n, date and model.
- **Sources:** P16 (lead, Fable), P01, P07 (c). **standard:** eval-harness/unaided-baseline-screening.

### C3 - Evidence roles: done means the defect is gone and the plug-in survives
- **Outcome:** build mode stops telling a builder to delete correct code. A delivered doc-drift card
  can read `resolved`. Today `SKILL.md:539-540` asks the builder to make false every quoted line,
  the contradicting code line that `doc-drift.md:154-157` requires included, and delivery reads
  23-27 of ~30 accepted cards `partly`.
- **Change:** optional `role: change | keep` on code/doc evidence. The default comes from a per-kind
  rule in each pack's frontmatter (doc-drift: doc = change, code = keep; opportunity capability
  line = keep; ux/security marker lines = change). The judge may override it. Roles are stored so
  that a re-propose can correct them (P15's point: evidence keys are append-only, so a role written
  on the row cannot be corrected). `skill/scripts/lib/delivery.mjs` computes the state over change
  rows and adds `keep-lost`. `model.mjs` validates (Forge byte copy: `forge:check-shared`).
  `SKILL.md` section 12 step 5 and `forge/src/core/work.mjs:84-86` list change rows as "no longer
  contains" and keep rows as "still contains". Rows with no role keep today's rule. For one week,
  old and new states print side by side.
- **Effort:** M. **Depends on:** none. **Cross-area:** the `work.mjs` filter is in Forge core, which
  `triage-inbox` owns: coordinate the change, do not redesign it.
- **Verify:** unit test: a doc-drift card reads `resolved` after its doc line changes while its code
  quote stays (today `partly`), and a removed keep line reads `keep-lost`. Replay of this repo's
  accepted cards at 9b60614 with roles labelled: `partly` falls from 23/29 to at most 8/29, and each
  card that turns `resolved` has a commit naming it.
- **Sources:** P06 (lead, Opus), P15, P18, P02, P10. **standard:** probe-confirmed-model-proposals/found-not-hinted.

### C4 - Replay decided scans at their own commit: a real-repository eval and the first duplicate rate
- **Outcome:** pack, model and budget changes are judged on real code against verdicts that already
  exist, and Dowser can state its re-scan duplicate rate, which has never been measured.
- **Change:** `tools/replay-eval.mjs --home <h> --run <id> --lens <l> [--rescore]`. Labels come
  read-only from the store: accepted = positive (gain 3 when rated right or a commit names it),
  rejected = negative, snoozed/cap-carried = unlabelled. Each label carries its decider class. The
  scene is `cloneRepo(head_sha)` with a fresh home and a forced full run. Add `scoreReplay` to
  `score.mjs` with `hit_at_budget`, `reject_in_cut`, `ndcg@budget`, `fp_stable` and `anchor_dupe`.
  Start with ux-friction, doc-drift and security-cra; opportunity is partial because ticket facts
  were not kept (see S3).
- **Effort:** M (about $3-7 per replayed lens). **Depends on:** C1 (cut and capture logic).
- **Verify:** unit test: scoreReplay ranking a rejected card above an accepted one lowers
  `hit_at_budget`, and a reworded card on the same anchors counts in `anchor_dupe`. Live: ux-friction
  on one 2026-11-05 Temper run each for bp and personas, n=2. The rows carry `fp_stable` and
  `anchor_dupe` with n, split by decider class.
- **Sources:** P17 (lead, Opus), P04, P01 (c, corrected: a same-home rerun goes incremental and emits
  zero). **standard:** eval-harness/probe-the-decision-not-the-artifact.

## Supporting

### S1 - Verify quotes from Jira and Confluence against the fetched text
- **Change:** `verify.mjs`: a `ticket`/`page`/`goal` row that carries a `quote` must match its
  whitespace-squashed cached title or body (`sources_cache`). Check before append in `proposals.mjs`
  so a bad first quote does not occupy the evidence key. Bare refs keep their identity check.
- **Effort:** S. **Depends on:** none.
- **Verify:** unit test: page P-1 holds "CSV export is manual." The literal quote verifies, and
  "CSV export is automatic" drops (`verify-failed:page:P-1`). Today both verify. A corrected re-propose
  under the same fp passes.
- **Sources:** P11 (lead, GPT). **standard:** probe-confirmed-model-proposals/found-not-hinted.

### S2 - Gather steps as declared, tested code, with a ledger per step
- **Change:** `lenses/<lens>.gather.json` (closed primitives: git-grep, git-ls-files, git-log-files,
  argv only, no shell) and `dowser gather --run --lens`, run at the head sha. The ledger records
  ok/empty/error and hits for each step and caches them on the run. An erroring step makes the lens
  `partial`. The pack prose shrinks by the moved commands. `npm test` runs every step on the fixture.
- **Effort:** M. **Depends on:** none. It feeds C2/C1 captures (read_finds, gather_recall).
- **Verify:** each of the six historical bad patterns (0932a99, ca70b6c, d97244a, c0c91d7, 9eb5f54,
  f45e3b1), put back into its step, fails `npm test`; today none does. Words read per scan fall
  (`node tools/quality-snapshot.mjs`). lens-eval recall on v4 stays the same, n=2.
- **Sources:** P08 (lead, Opus), P05, P16 stage G. **standard:** judgment-guardbands/deterministic-backbone.

### S3 - Check impact against the facts the run fetched (report only)
- **Change:** `ingest-sources` keeps `created_at`, `components` and `labels` in the cache
  (`sync.mjs:660-664`). Packs carry a machine-readable twin of their Impact table in frontmatter,
  and the judge writes `impact_row`. `verify` reports `impact_check: {claimed, supported}`, from the
  in-window distinct ticket refs and components, and from the cached dep severity. Nothing is
  clamped yet. `quality` slices by `impact_row`.
- **Effort:** M. **Depends on:** none.
- **Verify:** unit test: a card claiming `strong` with 4 in-window tickets from one component
  reports supported `weak`. A critical/high row citing a moderate dep is reported. One connected
  run prints how many cards overclaim, a number that is unknown today.
- **Sources:** P03 (lead, Fable), P20 (ingest half). **standard:** judgment-guardbands/deterministic-backbone.

## Leaps

### L1 - Proof-carrying cards: count/exists/agree checks, a calibrated switch-over, and claim-expired
- **Change:** at most 3 literal checks per card (`exists`, `count` via `git grep -F -c <sha>`, and
  `agree` for doc value = code value), held in their own append-only table. `verify` requires each
  check red at the scan. `dowser done-replay` evaluates the contracts at the parent and fix commits
  of accepted cards with no model, and reports `contract_hit` per kind. Delivery switches a kind to
  contract states only after its hit rate clears a stated bar with n. A pushed, undecided card whose
  checks went green is marked `claim-expired@sha`.
- **Effort:** L. **Depends on:** C3.
- **Verify:** DW-15 reads mismatch (3 vs 4) at the parent of ca99c53 and agrees at ca99c53. A
  one-of-two-site fix reads partly-met. A hand-edited wrong Before drops with `probe-mismatch`.
  `contract_hit` prints per kind with n.
- **Sources:** P15 (lead, Fable), P18, P10, P12, P02. **standard:** probe-confirmed-model-proposals/probe-per-proposed-line.

### L2 - Fresh-context refuter for ranked cards (shadow mode only)
- **Change:** a read-only `dowser excerpt --fp` (Claim, Falsified-if, each evidence row +-6 lines,
  no title or rationale) goes to one fresh subagent per ranked card on the cheapest capable model.
  It returns a per-row label (supports, context, filler, contradicts) and a verdict, recorded through
  `dowser refute` without moving any band. `quality` reports accept rate by refuter verdict.
- **Effort:** M. **Depends on:** C2 (fixture v5 "true quote, wrong claim" decoys).
- **Verify:** at least 6 of 8 v5 wrong-claim decoys are refuted and 0 priority-1 seeds. Replaying
  dogfood card 13 labels its 3 filler rows `filler`. Scan cost rises at most 15%.
- **Sources:** P09 (lead, Opus; peers 3.5, kept by the judge, see verdict.md). **standard:** probe-confirmed-model-proposals/cross-engine-agreement.

## Build order

C1 -> C2 -> (C4, L2); C3 -> L1; S1, S2 and S3 run in any order, with S2 before C2 if the gather
stage should be in the first v5 reading.

## Left out

- **P13/P20, demand sweep on frozen code (GPT):** off the thesis, and how often demand crosses a tier
  between code changes is unmeasured. Moved to the backlog. Its ingest-field half is in S3.
- **P04, history backtest (Fable):** superseded by C4. The labels already exist, and labels from
  unprompted delivery are sparse and would fall back to the quote rule C3 replaces.
- **P01's same-home `--rerun`:** false premise. The second scan goes incremental and emits zero.
  C4's fresh-home replay measures duplicates instead.
- **P12 as a standalone item:** narrow, one claim class. It becomes L1's `agree` check.
- **P19, miss trace:** C1's captures plus S2's ledger give the trace. No separate item.
