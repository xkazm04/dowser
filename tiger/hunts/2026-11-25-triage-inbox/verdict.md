# Verdict - triage-inbox (2026-11-25)

Judge: claude-opus-5-5, reading pool.md blind (seats hidden) until this file was written. Score =
value x confidence / effort weight (S 1, M 1.6, L 2.5). Peer = round-2 peer mean (own ratings excluded; round-2
fusions are unrated).

## Premise checks (read at the anchors, commit 9b60614)

- Sample is one run of 6 cards, no `trust_json` (`forge/src/sample/self-scan.json` keys); `loadSample` replays
  only `s.source.run_id` (`forge/src/core/sample.mjs:112-147`); the empty state sends the judge to `/dowser`
  (`routes/inbox/states.jsx:105`); the retro waits for a second push (`routes/reflect/index.jsx:431`). TRUE.
- `predicted_verdict` is read in the Custom UI only at `routes/inbox/Detail.jsx:113`; `appendVerdict` stores no
  prediction (`verdicts.mjs:75-91`); Forge stores the skill's trust and never computes agreement
  (`reflect.mjs:136-138`); `putTrust` overwrites one row per inbox, last sync wins (`reflect.mjs:184-196`); the
  skill counts agreement on decisions made with the prediction visible (`skill/scripts/lib/trust.mjs:49-62`). TRUE.
- Merge dialog lists inbox items only; a Jira target is a typed key (`dialogs.jsx:205-217`, `:281-285`);
  `sourcesTickets` builds `textClause` JQL as the user (`sources.mjs:136-154`); `deps.sources` reaches every
  resolver (`forge/src/index.js:27`); `read:jira-work` is granted (`manifest.yml:319`). TRUE.
- `panelForIssue` selects only `WHERE issue_ref = ?` (`cards.mjs:347-353`), so a card merged into an existing
  Jira key (stored in `merged_into`) never shows in that issue's Dowser panel. TRUE (P19's repro is consistent).
- `storeCodeDeliveries` keeps re-checks for `status = 'accepted'` only (`delivery.mjs:116`). TRUE.
- `workList` lists accepted items only and accepts `queue` open|all (`work.mjs:41-64`). TRUE.
- Method / Falsified-if live only in the collapsed "Full write-up" (`Detail.jsx:155-160`); `bodyParts` exists
  (`labels.js:103-111`). TRUE.
- Accept builds the issue from the row as it is at claim time (`verdicts.mjs:170-206`), not from what the
  preview showed, so a same-fp push between preview and confirm changes the issue. TRUE by reading; the seat's
  in-memory repro is consistent with the code.
- P15/P17 quote re-check counts at 9b60614 (4 partly, 2 present, 0 resolved): seat measurements, plausible, not
  re-run by the judge; to be re-measured at the captured commit before C2 is built.

## Triage

| id | title (short) | premise | already | value | conf | effort | fit | peer | score | call |
|---|---|---|---|---|---|---|---|---|---|---|
| P01 | Sample second act (replay later scan) | true | no | 5 | 4 | M (seat S: a real capture is needed) | strong | 8.5 | 12.5 | kept: lead of C2 |
| P07 | Judge runs a real second scan | true | no | 5 | 4 | M | strong | 7.0 | 12.5 | kept -> C2 (cluster) |
| P17 | Score sample verdicts + replay (fusion) | true | no | 5 | 4 | M | strong | - | 12.5 | kept -> C2 (deterministic re-check fix), C1, C3 |
| P06 | Score verdicts against prediction | true | no | 4 | 4 | S | strong | 6.0 | 16 | kept -> C1 |
| P16 | Blind calls by lens and method (fusion) | true | no | 4 | 3 | M | strong | - | 7.5 | kept -> C1 (method axis) + L2 |
| P02 | Seal prediction, keep score | true | no | 4 | 2.5 | M | strong | 6.0 | 6.3 | kept -> L2 |
| P15 | Per-quote "not in code" marks + Fixed (fusion) | true | partly (delivery truth for accepted) | 4 | 3.5 | M | strong | - | 8.8 | kept -> C3 (slice 1 only) |
| P09 | Fixed-since-scan exit | true | no | 3 | 2 | M | good | 4.0 | 3.8 | partly kept -> C3; status dropped |
| P03 | Jira look-alikes on the card | true | no | 4 | 3 | M | strong | 7.5 | 7.5 | kept -> S1 |
| P08 | Already in Jira? merge in one key | true | no | 4 | 3 | M | strong | 6.5 | 7.5 | kept -> S1 (cluster) |
| P19 | Merged evidence reaches the issue panel | true | no | 3 | 4 | S | strong | - | 12 | kept -> S2 (effort corrected M->S for the panel half; the suggestion half is S1) |
| P11 | Show what would disprove each proposal | true | no | 3 | 4 | S | strong | 6.0 | 12 | kept -> S3 |
| P13 | Accept creates what the owner approved | true | no | 3 | 4 | M | good (verdict-writeback) | 4.0 | 7.5 | kept -> S4 (overrules peers, see below) |
| P18 | Falsifier -> agent question (fusion) | true | no | 4 | 2.5 | M | strong (MCP seam) | - | 6.3 | kept -> L1 lead |
| P04 | Ask for proof snooze | true | no | 4 | 2.5 | M | strong | 6.5 | 6.3 | kept -> L1 (cluster) |
| P20 | Send falsifier, bring back result (fusion) | true | no | 4 | 2.5 | M | strong | - | 6.3 | kept -> L1 (request id / pending-on-unrelated-growth detail) |
| P05 | Capacity cut line per push | true | no | 3 | 2 | S | fair | 4.5 | 6 | dropped |
| P12 | Compare two plans for N days | true | no | 2 | 2 | M | weak (planning tool) | 3.0 | 2.5 | dropped |
| P10 | Re-proven decision ledger, CRA | true | partly | 4 | 1.5 | L | fair | 2.5 | 2.4 | dropped (backlog) |
| P14 | Review a past fix (curated) | true | no | 2 | 2 | S | weak | 2.5 | 4 | dropped |

## Clusters (cross-seat agreement)

- **Sample second act**: P01, P07, P17 (+ P15 step 5). The strongest cluster: independent round-1 proposals from
  two seats, re-fused in round 2, and the top peer score in the pool (P01 8.5). Fix carried from P17: run 2 always
  carries a deterministic quote re-check for all six run-1 fps, so the act has content even if the later LLM scan
  re-finds no fingerprint.
- **Prediction scorecard**: P06, P02, P16, P17 step 1. Two seats in round 1 (P02 and P06 make the same
  observation: the prediction is printed and discarded), two fusions in round 2. Split by the judge into a core
  (after-the-fact score, never in the decision bar: P06) and a leap (sealing: P02/P16), because sealing risks
  goal G-1 and contradicts the triage-queues focus-mode rule "full context in place".
- **Jira look-alikes / merge**: P03, P08, P19. Two seats in round 1 with near-identical mechanisms; round 2 adds
  the panel gap (P19), which is a verified defect of today's merge path and is split out as S2.
- **Falsifier -> agent question**: P04, P11, P18, P20. One round-1 proposal each for the two halves, then two
  independent round-2 fusions of the same pair: strong agreement that the falsifier should be visible (S3) and
  that a doubt should become an MCP task (L1).
- **Code re-check on every card**: P09, P15, P17 step 3-4. Agreement on widening `storeCodeDeliveries`;
  disagreement on the exit. P15's own measurement (0 of 6 sample cards resolved, 4 partly) undercuts a
  `resolved`-only Fixed status, so the scope keeps the per-quote marks and drops the new status.

## Overrules and judge-bias notes

- **P13 (peer 4.0) kept as S4.** Peers rated it as hygiene; the judge keeps it because the defect is verified in
  code and a Jira issue that differs from the previewed one breaks the verdict-writeback wall at the exact moment
  a judge or owner trusts the product most. It is supporting, not core.
- **P05 (peer 4.5) and P09 (peer 4.0) dropped or shrunk** in line with peers.
- **P02 (peer 6.0) demoted to a leap** below P06 (peer 6.0) on equal peer scores: the judge's reason is the G-1
  deciding-time risk and the focus-mode conflict, not preference.
- Two of three seats share the judge's family. Family-level checks are in the report once seats are unmasked.

## Dropped, with reasons

- P05 capacity line: useful, but it informs a planning judgment the inbox does not own, and the only evidence is
  the agent's own over-acceptance; revisit after a real team's accept rate exists.
- P12 compare plans: a planning surface bolted onto the inbox; weakest fit, low peer score.
- P10 decision ledger / CRA register: L effort, overclaim risk on compliance, and it stands on the widened code
  re-check that C3 delivers first; carry to backlog as a post-Dec-22 leap.
- P14 curated past fix: a staged one-off; C2/C3 show the same thing on the judge's own cards with real data.
- P09/P15 `fixed` status: measured 0 of 6 sample cards resolved; a new terminal status also widens the status
  vocabulary across UI, counts and contract for no exits on today's data. Backlog until real inboxes send
  re-checks for open cards (triage-memory hunt).

## After unmasking (written after the triage above)

Seats: A = claude-fable-5-2 (P01-P05, P15, P16), B = claude-opus-5-5 (P06-P10, P17, P18), C = codex
gpt-6.2-astra (P11-P14, P19, P20).
- Sample second act (P01 A, P07 B) and prediction scorecard (P02 A, P06 B) are same-family agreement (both
  Anthropic) - weaker evidence. The GPT seat's ratings are the cross-family check: P01 8, P07 6, P06 5, P02 6.
- Jira look-alikes (P03 A, P08 B) gained cross-family support: GPT rated P03 9 and built P19 on it.
- Falsifier -> agent question is the one cluster with independent cross-family fusions: P18 (B) and P20 (C) both
  fuse P04 (A) with P11 (C); GPT rated P04 8.
- L1 lead is P18 (Opus) over P20 (GPT, unrated fusion): P18 specifies the CAS reopen through `work_report` and the
  exact additive contract keys, while P20 leaves storage and the MCP shape unspecified; P20's request-id point
  (unrelated growth must not count as the answer) is folded in.
- Items led: A (Fable) 4 - C2, C3, S1, L2; B (Opus) 2 - C1, L1; C (GPT) 3 - S2, S3, S4.
  Core items are led A, A, B: all judge-family; the GPT seat leads only supporting items.
