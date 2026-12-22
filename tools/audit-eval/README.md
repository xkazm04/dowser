# Truth bench of the backlog check

How often is the backlog check right about a ticket, and above all: how often does it say "Already built" about work that
is still to do? That is the one mistake that closes a ticket someone needs.

```
node tools/audit-eval/run.mjs --split tune              # 20 cases, about 2 minutes, on this machine's Claude plan (Haiku)
node tools/audit-eval/run.mjs --split tune --limit 4    # a first look
node tools/audit-eval/run.mjs --split tune --fresh      # the same pass again: how many answers flip
node tools/audit-eval/run.mjs --split heldout --final   # the measurement: 62 cases, logged in runs.jsonl
```

The runner drives the real engine (`forge/src/core/audit/`) over SQLite with the local ports
(`tools/local-forge/audit-ports.mjs`). A stopped pass goes on where it stopped. A change to the engine or the harness starts
a new pass by itself, because answers of two engines do not add up to one number.

## The data

`cases.json`: closed issues of public repositories, each with one clear fix. Each issue gives two cases:

- the commit before the fix, where the right answer is "Still real";
- the commit of the fix, where the right answer is "Already built".

Each issue and each diff was read by hand (by an agent, not by a person); `why` says what the fix does. No repository belongs
to this project's owner, and none gives more than five issues. `mine.mjs` found the candidates and `picks.json` holds the
choice.

Left out after reading, because the right answer was open to argument: fastify#6291 (asked for behaviour, got documentation),
fastify#7082 (either would do), jsoup#2588 (fixed the other way round), cli#2248 (the earlier state was unclear),
bubbletea#1711 (perhaps intended), gson#3113 (another scope), fd#1843 (one part not fixed).

## The rules, set before the first run

- **The bar:** false "Already built" at most 5% of at least 40 open tickets (`BAR` in `score.mjs`). When it is met the product may
  offer to close; otherwise it only comments. The point estimate decides, and the 95% interval is printed beside it: with 0
  of 42 the true rate can still be about 8%.
- **The split** is by issue, by the hash of its name: 10 to tune, the rest held out. Both cases of an issue are on one side.
- **Held-out is not for tuning.** It needs `--final`, runs whole, and every run is logged in `runs.jsonl`, also a bad one.
  After a look at held-out answers, a changed prompt needs new issues before the number means anything again.
- A held-out pass takes all 42 open cases and the first 20 built ones, to spare the plan. `--full` takes all 84.
- A case with no verdict (network, plan limit) is a fault. It is counted apart and a pass with one missing decides nothing.

## What the number does not say

- The repositories are libraries and command-line tools with clear tickets. Vague tickets, products and large applications
  will do worse.
- Half the cases are built. In a real backlog the share is different, so accuracy here is not accuracy there. The false
  "Already built" rate does not depend on that share.
- Nothing here has "Doesn't match the code" as its right answer, so that verdict is only seen as a mistake.
- The two commits differ by one recent fix. Work that was built years ago under another name is not measured.
- Each case runs once, and the model does not answer the same way each time.
- The issues are public, and the model may have seen a fix in training. 12 of the fixes also name their issue number in the
  code or its tests; `names_issue` marks them.
- The wire differs from Forge: one `claude -p` per turn, the conversation as text, about 1,200 extra input tokens a turn.
  Costs here are therefore a little high. Thinking counts toward the turn's token limit in both; a longer turn is dropped
  here as if cut, while Forge might hand over its first part.

## The demo backlog is not a measurement

`tools/demo/backlog-seed.mjs` turns 21 of Dowser's own proposals into tickets for the film, and `record-run.mjs` records one
real check of them. Its count is never quoted as accuracy: the tickets were chosen for a story, by the people who wrote the
prompt, about a repository whose own records name some of the outcomes. One answer in its private truth file was also
corrected after an engine answer: a ticket recorded as built was half built, and the check had said so.
