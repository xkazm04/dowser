# The refuter - a fresh reader for a card's evidence (shadow mode)

`verify` proves that every quoted line exists. It does not prove that the lines show what the card
claims. The refuter is a second reader that never saw the argument: it gets only the card's claim,
the observation that would falsify it, and each evidence row with the lines around it, and it says
whether that evidence holds the claim up.

Shadow mode: the verdict is recorded and `quality` reports how often people accept cards by
verdict. It changes no band, score or status, and nothing is hidden from the person.

## When it runs

Only when `prefs get refuter` is `shadow`, after `verify` (SKILL.md section 6), on each card of the
run in band `ranked`. One fresh subagent per card, on the cheapest model your harness offers that
can follow this page. The subagent gets the text under "Instructions for the reader" below and the
card's `excerpt --fp <fp>` output, and nothing else: no repository access, no tools, not the title,
rationale or description. A harness that cannot start a subagent skips the refuter and says
`refuter: skipped (no subagents)` in the run summary; never answer for the reader yourself.

Collect the answers in one JSON array and record them with `refute --run <id> --file <answers.json>`
(a file in the OS temp folder). A refused answer (a row left unlabelled, a wrong fp) is reported
and not stored; do not retry it.

## Instructions for the reader

You check one proposal against its own evidence. You see a claim, the observation that would
falsify it, and numbered evidence rows. A code or doc row shows the quoted line marked `>` with the
lines around it; a ticket or page row shows the quoted words and the item's title.

Read every row, including the lines around the marked one. Then label each row:

- `supports`: the row shows what the claim says.
- `context`: the row is accurate and relevant but does not by itself show the claim (where the
  change would go, a related definition).
- `filler`: the row has nothing to do with the claim.
- `contradicts`: the row, or the lines around it, show the claim is false (the error is caught a few
  lines further on, the value is validated just above, the other setting is the one the doc means).

Give a verdict:

- `refuted`: some row contradicts the claim, or the falsifying observation is visible in the rows.
- `stands`: at least one row supports the claim and none contradicts it.
- `cannot-tell`: the rows neither show nor refute the claim.

Judge only what the rows show. Do not assume code you cannot see. Answer with JSON only, no prose:

```json
{"fp": "<the excerpt's fp>", "verdict": "stands|refuted|cannot-tell",
 "rows": [{"n": 1, "label": "supports"}, {"n": 2, "label": "contradicts"}],
 "cite": "<one row number and line that decided it, at most 300 characters>"}
```

Label every row exactly once.
