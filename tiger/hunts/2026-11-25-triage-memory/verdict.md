# Verdict - triage-memory (2026-11-25)

Judge: claude-opus-5-5 (the caller session). Written from `pool.md` (seats hidden). I checked every premise at its
anchors and re-ran the census claims read-only against `~/.dowser/projects/github-com-xkazm04-dowser/dowser.db`.
Seat families were attached only after the table and the scope were written (see "Seat mapping" at the end).

## Premises checked in code and data

- **P01: true, re-measured.** Judge predictions: 10 accept->accepted and 3 defer->snoozed (13/13). Store placeholders
  (`predicted_by ...:memory`, `predict.mjs:157-158`): 22 defer, of which 19 were accepted and 3 snoozed. Those 19 are every
  disagreement behind the 46 %. `quality.mjs:51-53` and `trust.mjs:54-58` count the placeholder as a prediction.
- **P06/P14/P15: true.** `trust.mjs:58` scores `DECIDED[status] === predicted_verdict`, so a predicted defer the person
  accepts counts as a miss, and 18 snooze-matches plus 2 failed accepts reach 0.9 at L0 and earn L1 with no correct
  accept (no reversal can fire at L0 because nothing is pre-triaged). A keep is not recorded anywhere
  (`SKILL.md` section 7 step 2: "no move"; `triage.mjs:167` `if (!d.to) continue`). There are 11 sized slices, and the
  largest holds 12 items.
- **P16: true, re-measured.** All 36 decisions in the store were made out of `verified` (29 accepted, 6 snoozed,
  1 merged); none of those cards has an `external_ref`, and the 13 pushed cards carry no decision. Forge refuses any
  status but verified/pushed (`forge/src/core/push.mjs:114`). On a non-fresh store an unknown-fp verdict stays pending
  for good (`sync.mjs:584-588`); hydrate runs only when `init` says `fresh` (`dowser.mjs:195`, `SKILL.md:113-119`).
  So a teammate's Jira decisions on cards this machine never held never become memory.
- **P07: true.** Rules reach the lens as text only (`memory.mjs:199-200`). No code checks a candidate against a rule or
  `direction.exclude`. Hydrate stores a pulled rule with no cluster (`hydrate.mjs:131`). An accepted rule is terminal
  (`memory.mjs:450`).
- **P04/P09: true.** The only formation path is 3+ reasoned rejections on (lens, reason, token) (`memory.mjs:368-391`).
  Every store holds 0 rejections and 0 rules (census). Snoozes and accepts never form anything. I did not re-run the
  backtest numbers in P04 (39 predicates, 1 reaching 2/0), so they count as reported, not verified.
- **P02/P08/P12: true.** Exemplars are the 5 newest accepted cards whatever happened next (`memory.mjs:202-205`).
  Deliveries in the store: 29 rechecked (2 resolved, 24 partly, 3 present), re-measured. Forge classifies abandoned
  resolutions (`forge/src/core/delivery.mjs:20`), but the reflect response returns only rules and outcomes
  (`forge/src/core/reflect.mjs:94-109`), and nothing in `skill/scripts/lib` reads `jira_state` (grep).
- **P03: partly.** "The near tier is consulted only when the agent chooses" is wrong: `SKILL.md` section 6 step 3
  runs `similar` on every verified card. What holds: the judgment is thrown away ("Distinct: do nothing"),
  `propose`'s created branch reports no near hit, and no share of known work is measured. The 22/41 is an upper bound
  from a loose predicate (reported; I did not re-run it).
- **P10: true about the code** (`ticketItem` drops status and resolution, `forge/src/core/sources.mjs:69-79`). Its
  value premise (token overlap between topics and Jira summaries finds useful precedents) is untested.
- **P11: true; superseded by P16**, which sends the whole decided card instead of a receipt that only suppresses.
- **P18: unverified.** It claims a quote-omitted hydrate changes evidence keys and a resurfacing baseline disagrees
  between Forge and the skill. I could not reproduce that in the time I had. If true it is a defect, not a value move.
- **P05, P13, P19: true about the code**; their value premises are hypotheses.

## Triage

Score = value x confidence / effort weight (S 1, M 1.6, L 2.5). Peers are round-2 means, own seat excluded; fusions have none.

| id | premise | already | value | conf | effort | fit | peers | score | verdict |
|---|---|---|---|---|---|---|---|---|---|
| P01 | true | - | 4 | 5 | S | builds on pre-registered prediction | 8.0 | 20.0 | kept: C1 |
| P16 | true | hydrate exists (fresh only) | 5 | 5 | M | inbox as memory of record | - | 15.6 | kept: C2 (lead) |
| P11 | true | - | 3 | 4 | M | same | 4.5 | 7.5 | kept, folded into C2 |
| P15 | true | - | 5 | 4 | M | the ladder | - | 12.5 | kept: S1 (lead) |
| P06 | true | - | 4 | 4 | M (new table) | the ladder | 5.5 | 10.0 | kept, folded into S1 |
| P14 | true | - | 3 | 4 | M | the ladder | 5.0 | 7.5 | kept, folded into S1 |
| P09 | true | - | 4 | 3 | S | offerRules clustering | 6.0 | 12.0 | kept: C4 |
| P07 | true | suppression is mechanical already | 4 | 4 | M | the gate lives in the store | 5.5 | 10.0 | kept: C3 |
| P04 | true (backtest reported) | - | 5 | 2 | L | the ladder's shape for rules | 7.0 | 4.0 | kept, split across C3, C4, L1 |
| P17 | true (numbers reported) | - | 5 | 3 | L | two-tier fingerprint + ladder | - | 6.0 | kept: L1 (lead) |
| P03 | partly | `similar` runs per verified card | 3 | 3 | M | two-tier fingerprint | 7.0 | 5.6 | kept: S2 |
| P02 | true | - | 3 | 3 | M | delivery truth | 7.5 | 5.6 | kept: S3 (lead) |
| P08 | true | - | 3 | 3 | M (seam + table) | delivery truth | 4.0 | 5.6 | kept, folded into S3 |
| P12 | true | - | 3 | 3 | S | outcomes | 4.5 | 9.0 | kept, folded into S3 |
| P10 | true (code) / untested (value) | - | 3 | 2 | L | inbox memory | 2.5 | 2.4 | dropped |
| P13 | true | - | 3 | 2 | L | rule offers | 4.5 | 2.4 | kept as a member of L1 (replay only; the UI is left out) |
| P05 | true | `similar`/`show` locally | 2 | 2 | M | inbox memory | 4.5 | 2.5 | dropped, belongs to triage-inbox |
| P18 | unverified | - | 2 | 2 | M | resurfacing | - | 2.5 | dropped (possible defect to backlog) |
| P19 | true | - | 2 | 2 | M | pretriage | - | 2.5 | kept as a member of S1 (shadow rung only; sampling left out) |

Overrules of peer scores:
- **P06 (peers 5.5) is ranked above P02 (7.5).** Its census premise is the sharpest in the pool: accept precision is
  10/10 where the store reports 46 %. And it is the only proposal that lets a product slice climb at all. P02 improves
  what the lens reads, without a measured effect.
- **P08 (peers 4.0) is kept.** Its fate feed is the one negative signal an accept-heavy team actually produces. It is
  folded into S3, behind P02's lead.
- **P04 (peers 7.0) is not built as one L item.** It and P07 propose the same rule lifecycle (cluster with P17), and
  it ships in slices: formation (C4), binding (C3), shadow ledger (L1).

## Clusters (cross-seat agreement)

- **Trust measures the wrong thing:** P01, P06, P14, then fusions P15 and P19. Three independent round-1 proposals
  found the same flaw: placeholder or abstention scored as a miss, and the earn test not measuring what L1 does. This is the
  strongest cluster.
- **Rules must form from the decisions teams actually make, bind in the store, and be able to leave:** P04, P07, P09,
  P13, then fusion P17.
- **Accepted work should teach by how it turned out:** P02, P08, P12.
- **Team memory leaks decisions:** P11, P16 (and P18 on resurfacing parity).
- **Ask memory from Jira:** P05, P18 (thin).

## The scope (summary; detail in scope.md)

Thesis: turn Dowser's memory from a log the prompt may read into a team model the store enforces and scores: every
verdict, wherever it is made, reaches the team's memory, steers the next scan, binds at the store door, and is
measured honestly.

Core: C1 P01 -> C2 P16 -> C4 P09 -> C3 P07. Supporting: S1 P15, S2 P03, S3 P02. Leap: L1 P17.

## Left out

- P10 Jira history cold start: lowest peer score (2.5). It reads Jira text into the skill against the retention promise,
  and its value premise is untested. C2 and C4 attack the empty-memory problem with data Dowser already owns.
- P05 memory ask in Jira/Rovo: a Jira-side lookup surface. It belongs to the sibling `triage-inbox` hunt (Rovo agent
  and inbox UI), and the Rovo agent is not live-tested.
- P13 rehearsal UI: its useful core, replaying a draft rule over stored cards (`would_hold`), is in L1. The
  counterexample-picking UI is an L item on top.
- P18: not reproduced. If its double-baseline claim holds, it is a resurfacing defect, so it goes to the backlog as a
  check, not an item.
- P19 sampling audit: S1's `would_pretriage` shadow and accept precision answer the same question without asking the
  runner extra questions.

## Found outside the scope (operator)

- Temper's local-recorded verdicts (2026-11-06, delegation forbidden) never reached any Dowser store: 221 cards in
  three temper homes are all `pushed` with no decision. Fixing that is temper tooling (`tools/temper-verdicts.mjs`),
  not this area. C2's returning-runner pull would not help either, because those verdicts never reached Forge.
- Technical slices start at L1 with no record (`trust.mjs:32-40`). `earned-autonomy-tiers` says a standing is earned on
  a record and that no record resolves below the ladder. S1 records the start as an event, but whether technical slices
  should start at L1 at all is the operator's call.

## Seat mapping (attached after the scope was written)

- GPT 6.2 Astra (codex): P11, P12, P13, P14; fusions P18, P19.
- Claude Opus 5.5: P06, P07, P08, P09, P10; fusion P17.
- Claude Fable 5.2: P01, P02, P03, P04, P05; fusions P15, P16.

Item leads: Fable leads C1, C2, S1, S2, S3; Opus leads C3, C4, L1; GPT leads none. The judge is an Anthropic model, so
I checked for family bias. No GPT proposal scored >= 6 with peers (P14 5.0, P11/P12/P13 4.5), so no Anthropic item was
ranked over a GPT proposal that peers rated well. GPT's ideas still carry weight inside four items: P11 is the seed
C2 was fused from, P14's fixture is S1's main verify, P12 is in S3, and P13's replay is in L1. Fable's P16 led C2 over
P11 because it sends the whole decided card, which feeds suppression, `near` and rule offers. P11's receipt only
suppresses, and only by exact fingerprint.

Cross-family agreement: every main cluster includes all three seats. Trust: P01 Fable, P06 Opus, P14 GPT. Rules:
P04 Fable, P07/P09 Opus, P13 GPT. Outcomes: P02 Fable, P08 Opus, P12 GPT. Team memory (two seats): P11 GPT, P16 Fable.
