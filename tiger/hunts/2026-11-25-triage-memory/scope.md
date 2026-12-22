# Scope - triage memory loop (2026-11-25)

**Thesis:** turn Dowser's memory from a log the prompt may read into a team model the store enforces and scores: every
verdict, wherever it is made, reaches the team's memory, steers the next scan, binds at the store door, and is
measured honestly.

Why now, in numbers (read-only census 2026-11-25): every real store holds 0 rules, 0 rejections and 0 outcomes. In the
Dowser repo's own store, all 36 decisions were made before push and none reached the team inbox. The trust figure
reads 46 % where the judge's own predictions were 13 of 13 right, and no slice holds more than 12 of the 20 decisions
the ladder needs.

Build order: C1 -> C2 -> C4 -> C3 -> S1 -> S2 -> S3 -> L1. One lane per hot file: C2 and S3 both change the
`dowser_reflect_sync` seam (`skill/scripts/lib/reflect.mjs`, `forge/src/core/reflect.mjs`), and C3, C4 and L1 all
change `memory.mjs` and the rules table, so each of those groups goes to one builder in sequence.

## Core

### C1 - Score only real predictions (S)
- **Outcome:** the trust figure and `quality` show the judge's real record (13/13 on the Dowser store, not 46 %), with
  coverage beside it. A line sent without a verdict no longer counts for or against a slice.
- **Change:** `predict.mjs:146-159` writes no prediction when there is neither a judge verdict nor a precedent (the
  absent-value rule). `trust.mjs` `decisions()` and `quality.mjs:51` read stored `:memory` + NO_PRECEDENT rows as
  absent. `trust`/`quality` gain `coverage`. Correct SKILL.md section 5 and `references/triage.md` "Predicted verdicts
  and trust".
- **Verify:** (1) Propose a line with no verdict and no precedent: `show` has no `predicted_verdict` (today: `defer`,
  `...:memory`). (2) On a copy of the Dowser store, `quality` moves from n=35 agreed=16 to n=13 agreed=13, and slice
  `technical|doc-drift|-|XS` from 5/12 to 5/5.
- **Sources:** P01 (lead); also in P15, P19. **Depends on:** nothing.
- **standard:** earned-autonomy-tiers/recomputable-promotion-trial

### C2 - Every decision reaches the team's memory (M)
- **Outcome:** a reject, snooze or merge made on the local sheet is filed in the inbox as a decided item with its
  reason, note, decider and evidence. A teammate, a reinstall or a CI runner suppresses it and counts it toward rule
  offers. A returning runner also receives Jira decisions on cards it never held, which today stay pending for good.
- **Change:** `reflect export` gains an additive `decided_json` (local decisions out of `verified`, not yet filed;
  `quotes=omit` applies; offline accepts are not sent). Forge's `reflectSync` files each item with one INSERT as
  decided (never open, no Jira issue, `decided_before_push` flag, one verdict row) and never overwrites an existing
  fp: it answers `conflict` instead. `dowser_memory_pull` gains an optional `fps`. After `ingest-verdicts` lists
  unknown verdicts, the skill pulls exactly those cards and hydrates them. Contract `forge-mcp-2.md` and the mock are
  updated additively. New pref `share_decisions` (default to be decided).
- **Verify:** against `tools/mock-forge-mcp.mjs` with separate DOWSER_HOMEs. (1) A rejects one card and snoozes
  another; after reflect sync the inbox holds both as decided and its open list is unchanged. (2) Fresh B hydrates; the
  same line answers `suppressed`; with a new evidence type and twice the keys it answers `evidence-grew`. (3)
  Returning C: 2 unknown verdicts, then pull with `fps` + hydrate, then the next ingest reports `in-sync` and `pending`
  is empty. (4) A second sync adds nothing. (5) An fp that is open in the inbox stays open and the answer is
  `conflict`. (6) On a copy of the Dowser store the export lists 7 decided records and 0 accepts.
- **Sources:** P16 (lead), P11. **Depends on:** nothing.
- **standard:** hitl-approval/decision-records

### C4 - Steering offers from every verdict kind (S)
- **Outcome:** a team that rejects little still steers. One `not-our-direction` reject, 2 snoozes on one lens and
  token, or 3 accepts on one token across at least 2 decision days each become one yes/no offer: exclude, later-until
  (it expires on its own), or focus. Accepted offers reach `context` under `direction.learned` with their rule ids.
- **Change:** `offerRules` (`memory.mjs:366-431`) gains `kind`, with deterministic ids per (kind, lens, reason,
  token) and at most 2 new offers per run. Store migration adds `rules.kind`. `context` merges accepted offers into
  direction. Forge `direction.get` returns `learned` read-only, and the rules seam carries `kind` (additive). Guided
  wording goes in SKILL.md.
- **Verify:** one `not-our-direction` reject on `billing-export` makes `rules offer` return one exclude offer (today
  `{offers: []}`). Two snoozes give a `later` offer whose until date is the latest snooze date, and it drops out of
  `context` after that date. Three accepts on one token across 2 days give a focus offer; the same three on one day
  give none. A declined offer never returns.
- **Sources:** P09 (lead), P04 (formation idea). **Depends on:** nothing (first of the rules lane).
- **standard:** agent-memory/memory-governance

### C3 - Accepted rules and team excludes bind in the store, and can be retired (M)
- **Outcome:** a team's no holds when a lens re-words it. The run summary says "held back by your rules: 3
  (rule-ab12: telemetry)" per lens, which is the first measure of obedience. A rule people keep overruling is offered
  for retirement.
- **Change:** each rule carries `match {lens, tokens}` (from its cluster; hydrated rules get it through the seam), and
  direction `exclude` lines compile to the same predicate. A pure `heldBy` goes in `model.mjs` (shared, so run
  `forge:check-shared`). `propose` stores a matching card and answers `held` with `held_by`; outbox skips it; the
  sheet lists held cards in one line; security-cra cards are flagged, never held. A `keep` on a held card is an
  overrule: an append-only `rule_events` row, and the card is pushed. Two overrules list the rule under `retire`.
  `rules retire --by human:` is a compare-and-set accepted -> retired, mirrored in Forge `ruleDecide` as a
  single-statement CAS. `run finish` reports held per lens.
- **Verify:** an accepted rule {opportunity, telemetry} and a line with topic `telemetry-opt-in-banner` answer `held`,
  and the card is absent from outbox. `triage apply "9 keep"` appends one overrule row and the card is in the next
  outbox. A second overrule makes `rules offer` list it under retire. `rules retire --by agent:x` is refused,
  `--by human:x` succeeds, and the rule leaves `context`. An exclude `billing export` holds topic
  `billing-export-csv`. forge:test covers accepted -> retired.
- **Sources:** P07 (lead), P04, P17 (steps 6-7). **Depends on:** C4 (shared rules schema and lane).
- **standard:** agent-memory/filter-at-the-id-door

## Supporting

### S1 - Grade L1 on what it automates, fed by every sheet answer (M)
- **Outcome:** each lens shows how often a card Dowser would have pre-sorted was kept or accepted, with coverage. A
  product lens can earn L1 within a few real sheets. It cannot earn L1 by predicting snoozes, or by "rest keep" alone.
- **Change:** `triage apply` and dialog moves append an append-only `triage_marks` row per numbered card (keep, reject,
  snooze or merge; swept for "rest keep"; slice, band and prediction frozen). A keep moves no status. Earn: at least
  18 of the last 20 distinct ranked, judge-predicted-accept items with a person's signal were kept or accepted, with
  at least 5 explicit; a Jira verdict outranks a mark. Windows pool per category|lens (size written `-`). A technical
  slice's start is written as a `trust_events` row. `pretriage` returns `would_pretriage` for L0 slices. `trust_json`
  gains precision, coverage and explicit, and Forge `checkTrust` keeps them. Needs a Dowser overlay paragraph on the
  scan-finding-1 Earn rule (operator decision).
- **Verify:** (1) The fixture with 18 matched snoozes and 2 rejected accepts reports accept precision 0/2 and no
  `earned` event (today it earns L1). (2) `triage apply "2 reject not-worth-it; rest keep"` on 10 rows appends 10
  marks (8 swept) and no keep transition. (3) 20 swept keeps earn nothing; with 5 explicit, one `earned` event. (4) A
  reject of a machine-pre-triaged card still drops the slice one level; delegate verdicts never count.
- **Sources:** P15 (lead), P06, P14, P19 (shadow rung). **Depends on:** C1.
- **standard:** earned-autonomy-tiers/shadow-next-rung

### S2 - Catch re-worded known work at propose and keep every same/distinct call (M)
- **Outcome:** a re-wording of a rejected or snoozed item is named when it is proposed. The person's answer on a
  lookalike row is kept as `same` or `distinct`, and a pair judged distinct is not flagged again. Each run reports
  the share of output that was known work.
- **Change:** `propose`'s created branch runs the strict near predicate (shared symbol anchor, or shared anchor plus 2
  non-generic tokens) against held-back cards and returns `near_held`. `triage apply` writes a human `duplicate-of`
  edge on a reject or snooze of a lookalike row, and a new append-only `distinct-from` edge on a keep. `similar` and
  `lookalike` skip pairs marked distinct. `run finish`, `quality` and reflect export carry {emitted, suppressed,
  near_held, judged_same, judged_distinct, unjudged} per lens.
- **Verify:** the store holds rejected R (anchor `src/a.js#f`, topic `export-csv-audit`); a line with the same anchor
  and topic `audit-log-csv-download` answers `created` with `near_held=[R]` (today a bare `created`). A keep on that
  row writes `distinct-from` and the next sheet shows no lookalike for the pair. `run finish` prints the six counts.
- **Sources:** P03 (lead), P17 (steps 1, 2, 8). **Depends on:** nothing.
- **standard:** agent-memory/coverage-instrumentation

### S3 - Accepted work teaches by how it turned out (M)
- **Outcome:** a lens's exemplars are accepted cards that were built and held up. Accepted cards that went wrong, were
  abandoned in Jira (Won't Do, Duplicate, Obsolete) or recurred come as `counter_exemplars` with the person's note or
  the resolution. A lookalike of an abandoned card is no longer predicted `accept`.
- **Change:** `contextPack` orders exemplars as proven (rated right, or code resolved), then unrated; a card rated
  wrong is never an exemplar; up to 3 `counter_exemplars`. Accepted `near` rows carry outcome and fate.
  `closestPrecedent` treats a bad-end accept as a counter-precedent. `dowser_reflect_sync` returns an additive `fates`
  list paged by `fates_since`, stored append-only, unique (fp, at). A person's rating outranks a fate. Fates never move
  a status or trust.
- **Verify:** (1) A lens with 6 accepted cards, the newest rated wrong and the oldest rated right and resolved: the
  oldest is the first exemplar, and the wrong one appears only in `counter_exemplars`. (2) Mock: resolve an accepted
  card's issue as Won't Do; a second `reflect ingest` stores 1 fate row, not 2; a verdict-less lookalike is predicted
  `reject` with "abandoned in Jira" in its why. (3) On a copy of the Dowser store, the 2 resolved cards rank first in
  their lenses.
- **Sources:** P02 (lead), P08, P12. **Depends on:** nothing (C2's seam lane comes first).
- **standard:** agent-memory/exposure-is-not-credit

## Leap

### L1 - Rules form from confirmed re-wordings and earn their standing (L)
- **Outcome:** after a single reject or snooze, each later re-wording the person confirms on the sheet supports a
  shadow rule whose predicate narrows to what the re-wordings share. At 2 support and 0 counter-examples the team gets
  one offer with its record ("re-proposed what you snoozed 2x in 3 runs; would hold 2; spares nothing you accepted").
  Accepts, keeps and distinct calls count against it. `leak` measures cards a person confirmed that the predicate
  missed.
- **Change:** a new `shadow` rule state; formation from the intersection of the seed and its confirmed re-wordings;
  replay through a `rules_through` cursor into `rule_events`; offers carry {support, counter, would_hold (replayed
  over stored cards), spares}; today's 3-rejection clusters feed the same ledger. Delegate verdicts may support a rule
  but never accept, release or retire one. Ship in three slices: instrument (S2), then the shadow ledger and offers,
  then binding (C3).
- **Verify:** snooze S (topic `expose-capability-api`, anchor `src/api.js#list`). Run 2 proposes
  `api-capability-exposure` on the same anchor and the person snoozes it: one human `duplicate-of` edge and one shadow
  rule over {opportunity, [capability, api], src/api.js#list}. A second confirmed re-wording makes `rules offer`
  return exactly one offer {support 2, counter 0} (today `{offers: []}`). Keeping it instead gives one counter and no
  offer. Replaying twice adds no `rule_events` rows.
- **Sources:** P17 (lead), P04, P13 (replay). **Depends on:** S2, C3.
- **standard:** agent-memory/pending-beliefs-live-apart

## Left out

- P10 (Jira history cold start): peers 2.5. It would read Jira text into the skill, against the retention promise,
  and its value premise is untested.
- P05 (ask memory from Jira/Rovo): it belongs to the `triage-inbox` hunt, and the Rovo agent is not live-tested.
- P13 (rehearsal UI): its core, the replay, is in L1.
- P18: its claim is unverified and would be a defect, so it goes to the backlog as a check.
- P19: S1's shadow rung covers it.

## Decisions for the operator

1. S1 changes the scan-finding-1 Earn rule for Dowser (accept precision with sheet keeps instead of all-verdict
   agreement). Keep technical slices starting at L1 with no record, or make them earn it too?
2. C2 sends locally decided cards (quotes withheld under `quotes=omit`) to the inbox. `share_decisions` on or off by
   default? Offline accepts stay local.
3. C4's thresholds (a single `not-our-direction` reject is enough for an offer; at most 2 offers per run).
