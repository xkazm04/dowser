# Verdict - 2026-11-25-scan-engine

Judge: claude-opus-5-5 (caller session). Read pool.md blind; pool.json opened only after this table
was written. Seats: 3 live (1 OpenAI, 2 Anthropic). Score = value x confidence / effort weight
(S 1, M 1.6, L 2.5). Peer = round-2 mean, own seat excluded (n=2); fusions P15-P20 are unrated.

## Premises checked in code (the ones the scope stands on)

- **Eval saturation is structural, not luck.** `budget.mjs:71-79` gives free run slots (16) to any
  lens; `tools/lens-eval.mjs:216-224` restricts the scan to one lens and never passes `--per-run`,
  so every survivor is ranked and `recall_at_budget` = min(1, found/4). True (P01, P07, P14, P16, P17).
- **Same-home rerun cannot measure duplicates.** A second scan on the same home starts
  incremental (`SKILL.md:177-181`) and an empty diff emits zero (`SKILL.md:205-207`). P01's
  `--rerun` premise is therefore false; P17's fresh-home replay is the correct form.
- **Delivery and the work brief treat every quote as a line that must vanish.**
  `delivery.mjs:41-42` (`present` when all found, `resolved` when none); `forge/src/core/work.mjs:84-86`
  turns every code/doc quote into "no longer contains"; `SKILL.md:539-540` tells the builder every
  `done_when` line must be false. But `doc-drift.md:154-157` requires the contradicting code line,
  which a correct fix keeps. So build mode tells a builder to delete correct code, and a delivered
  doc-drift card can never read `resolved`. True (P02, P06, P10, P15, P18). This is a defect in the
  area, not only an opportunity.
- **Page quotes are not verified.** `doc-drift.md:154-155` allows "a `page` ref with the
  contradicted sentence as `quote`", but `verify.mjs:231-234` checks only that the ref is in
  `sources_cache`, never the quote, though the body is cached (`sync.mjs:676`). True (P11).
- **Ingest drops the demand facts.** `sync.mjs:660-664`: components, labels, created_at are
  returned to the agent only. True (P03, P20).
- **Empty-diff exit precedes the source sweep** (`SKILL.md:205-207` before step 4 and section 5). True (P13, P20).
- **Store keeps head_sha per run** (`store-core.mjs:129`), 75 commits on master name a DW ref. P17's
  replay corpus exists; how many map to accepted cards is uncounted.

## Triage

| id | title (short) | premise | already | value | conf | effort | score | peer | fit | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| P01 | lens-eval can fail: order, impact, rerun | partly (rerun false) | - | 4 | 4 | S | 16 | 7 | strong | kept, cluster C1 (rerun dropped, replaced by P17) |
| P02 | executable done-checks | true | - | 4 | 3 | M | 7.5 | 7 | strong | kept, cluster C3/L1 |
| P03 | impact computed from pack table + facts | true | - | 3 | 3 | M | 5.6 | 6.5 | good | kept, S3 (report-only) |
| P04 | backtest on history | true | - | 4 | 2 | L | 3.2 | 3.5 | good | dropped: superseded by P17 (labels already exist; unprompted-delivery labels sparse) |
| P05 | gather in code, model judges leads | true | deps precedent | 3 | 3 | L | 3.6 | 5.5 | good | kept as member of S2 |
| P06 | evidence roles change/keep | true | - | 4 | 4 | M | 10 | 9 | strong | kept, lead of C3 |
| P07 | lens-eval cuts at budget, scores ranking | true | - | 4 | 4 | S | 16 | 8 | strong | kept, lead of C1 |
| P08 | gather steps as tested code + ledger | true | - | 3 | 4 | M | 7.5 | 8 | strong | kept, lead of S2 |
| P09 | fresh-context refuter | true | - | 3 | 2 | M | 3.75 | 3.5 | good | kept as leap L2 (shadow only) |
| P10 | proof-carrying probes | true | - | 4 | 2 | L | 3.2 | 6 | strong | kept, member of L1 |
| P11 | verify Jira/Confluence quotes | true | - | 3 | 4 | S | 12 | 7.5 | strong | kept, S1 |
| P12 | doc=code equality check | true | - | 2 | 3 | M | 3.75 | 4 | narrow | kept as member of L1 (`agree` check) |
| P13 | demand sweep when git unchanged | true | - | 3 | 2 | M | 3.75 | 6 | off-thesis | dropped to backlog: off the thesis; demand change on frozen code is unmeasured |
| P14 | nDCG@4 from triage order | true | - | 3 | 4 | S | 12 | 5.5 | strong | kept, member of C1 |
| P15 | done contract by pack rule + replay | true | - | 5 | 3 | M | 9.4 | - | strong | kept: pack-rule roles and correctable role table into C3; done-replay into L1 |
| P16 | eval as loss funnel | true | - | 4 | 3 | L | 4.8 | - | strong | split: stage R into C1, fixture v5 + controls into C2, stage G into S2 |
| P17 | replay decided scans at their commit | true | - | 5 | 3 | M | 9.4 | - | strong | kept, lead of C4 |
| P18 | evidence as done test (roles + checks) | true | - | 4 | 3 | M | 7.5 | - | strong | kept: roles into C3, count/exists/agree + claim-expired into L1 |
| P19 | where a p1 finding missed the batch | true | - | 2 | 3 | M | 3.75 | - | ok | folded into C1/S2 (capture + ledger give the trace); no item of its own |
| P20 | demand raises/lowers an open card | true | - | 3 | 2 | M | 3.75 | - | off-thesis | dropped to backlog with P13; its ingest-fields half is in S3 |

## Clusters (cross-seat agreement)

Seat families are named from pool.json after the table above was written.

- **Eval that can say worse** - P07, P01, P14 (round 1, all three seats independently), fused by
  P16 and P19 in round 2. The strongest signal of the run: GPT and both Anthropic seats found the
  same saturation cause. -> C1, C2.
- **Done contract** - P06, P02, P10, P12 (round 1, all three seats), fused by P15 and P18. -> C3, L1.
- **Gather as code** - P05, P08 (two Anthropic seats), fused into P16 stage G. -> S2.
- **Real-repo labels** - P04 (round 1), P17 (round-2 fusion). -> C4.
- **Demand without code change** - P13, P20 (one seat, GPT, both). -> left out.

## Judge-bias notes

- P09 (Anthropic) is kept as a leap although peers rated it 3.5: it is the only proposal that
  attacks "verify proves a quote exists, not that it supports the claim" (dogfood lesson 3), and as
  a shadow-only leap its job is to be seen, not to win.
- P13 (GPT, peers 6) is ranked below S2 P08 (Anthropic, peers 8) and S3 P03 (Anthropic, peers 6.5): it
  does not serve the thesis (measurable, self-checking cards), and its demand-shift value is
  unmeasured, whereas S2 and S3 feed C1/C2's instrument directly.
- P11 (GPT, peers 7.5) is kept in full as S1: it extends the area's strongest guarantee at S effort.
- P17's lead over P04 rests on P17's own verified correction of P04 and P01 (fresh home vs. same
  home; existing labels vs. 90-day wait), not on family.

## Composition

Thesis: turn a Dowser card from a verified description into a measured claim. The eval should be
able to say worse on the fixture and on real decided scans, every card should carry a done contract
the store re-checks, and every quoted word should be verified, Jira's included.

Dependency order: C1 -> C2; C1 -> C4; C3 -> L1; C2 -> L2. S1, S2 and S3 are independent; S2 feeds
C2's gather stage.

Cross-area flags (for the sibling runs, not scoped here): the `done_when` filter in
`forge/src/core/work.mjs` (C3) touches the Forge work brief that `triage-inbox` owns: coordinate
it, do not redesign it. Whether delivery state and `claim-expired` should feed memory or the
next scan's `near` belongs to `triage-memory`.

## After unblinding (pool.json read after the table and clusters above)

Seats: P01-P05, P15, P16 Fable; P06-P10, P17, P18 Opus; P11-P14, P19, P20 GPT (codex).
- C1 cluster P07 (Opus) + P01 (Fable) + P14 (GPT): all three families found the saturation cause
  on their own. C3 cluster P06 (Opus) + P02 (Fable) + P10 (Opus) + P12 (GPT): all three families
  again. Gather-as-code P05 + P08 is Anthropic-only (Fable + Opus), so weaker evidence.
- Leads by seat: Opus 5 (C1, C3, C4, S2, L2), Fable 3 (C2, S3, L1), GPT 1 (S1). The judge is Opus,
  so its own model leads most items. The reasons, item by item:
  - C1 goes to P07 over P14 (GPT, peers 5.5) because only P07 applies the cut inside the scorer
    and adds `--rescore` at $0. P14's measured reversal replay (nDCG 1.000 -> 0.674) is folded in
    as C1's unit fixture.
  - L1 goes to P15 (Fable) over P18 (Opus) because P15 holds the switch-over until done-replay has
    calibrated it.
  - L2 (P09, Opus, peers 3.5) is the clearest case of the judge keeping its own model's idea over
    low peer ratings. Its reason is stated above. The operator may strike it at no cost to the thesis.
