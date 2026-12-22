# Truth bench of the backlog check

How often is the backlog check right about a ticket, and above all: how often does it say "Already done" about work that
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

## The result

One held-out pass, 2026-12-22, engine `e6481bba82`, Claude Haiku 5.5 at `medium` effort, all 84 cases, no faults:

| | |
| --- | --- |
| **False "Already done"** | **3 of 42 open tickets, 7.1%** (95% interval 2.5% to 19.0%) |
| **The bar (at most 5%)** | **not met** |
| Right | 75 of 84, 89.3% (80.9% to 94.3%) |
| Built work not recognised | 4 of 42, 9.5% (3.8% to 22.1%) |
| "Can't tell" | 5 of 84, 6.0% |
| Struck quotes | 0 of 177 |

**Two of the three are errors of the data, found after the pass.** For serilog#2231 and marshmallow#3137 the commit taken as
"before the fix" is the first of the fix's own two commits, so the work was there and "Already done" was right. The rule
"does the earlier commit belong to the fixing pull request" was then put to all 52 issues (`mine.mjs check`): only these two
fail it. Without them it is 1 of 40, 2.5% (0.4% to 12.9%). That is not claimed as a pass: the error was looked for because of
the misses, and leaving the two out helps the result. `cases.json`, the answers and the log are as they were.

The third, guzzle#3871, is a real mistake: the check said a wait no longer holds up other requests, and it still did.

So the product does not offer to close tickets; it only comments. The bar was set before the test, and it is the number as run
that counts against it. Before closing is turned on: a new held-out set of issues not used here, each "before" commit passing
`mine.mjs check`, at least 100 open tickets, and the same bar on one logged pass. `held-out.json` is this result for programs to
read.

**Changed after the measurement.** `agent.mjs` and `prompt.mjs` are as measured, and so is every rule in `law.mjs` that decides a
verdict; `law.mjs` (with `text.mjs`) only stores a longer headline, up to 220 characters and cut at a sentence or a word, which is
text and no verdict. `index.mjs`, `runs.mjs`, `apply.mjs`, `run.mjs`, `types.mjs` and the new `readers.mjs` and `backlog.mjs`
changed which tickets of a Jira project come first, who sees a run, what it counts and what happens after the verdicts;
`gaps.mjs` changed the search for what no ticket names, which runs after the verdicts and never in this bench. `archive.mjs` now refuses a repository over 25 MB of text instead of reading a part (the largest
in the bench's download cache has 5.8 MB). `search.mjs` refuses more search patterns as too slow and looks for their words instead:
that can change what the model is shown and so, in principle, an answer. The old and the new rule accept the same of 152 recorded
queries (one Forge check and four tune passes; the held-out pass kept no queries). The held-out pass was not run again.

## The data

`cases.json`: closed issues of public repositories, each with one clear fix. Each issue gives two cases:

- the commit before the fix, where the right answer is "Still real" (wrong for two issues, see the result);
- the commit of the fix, where the right answer is "Already done".

Each issue and each diff was read by hand (by an agent, not by a person); `why` says what the fix does. No repository belongs
to this project's owner, and none gives more than five issues. `mine.mjs` found the candidates and `picks.json` holds the
choice.

Left out after reading, because the right answer was open to argument: fastify#6291 (asked for behaviour, got documentation),
fastify#7082 (either would do), jsoup#2588 (fixed the other way round), cli#2248 (the earlier state was unclear),
bubbletea#1711 (perhaps intended), gson#3113 (another scope), fd#1843 (one part not fixed).

## The rules, set before the first run

- **The bar:** false "Already done" at most 5% of at least 40 open tickets (`BAR` in `score.mjs`). When it is met the product may
  offer to close; otherwise it only comments. The point estimate decides, and the 95% interval is printed beside it: with 0
  of 42 the true rate can still be about 8%.
- **The split** is by issue, by the hash of its name: 10 to tune, the rest held out. Both cases of an issue are on one side.
- **Held-out is not for tuning.** It needs `--final`, runs whole, and every run is logged in `runs.jsonl`, also a bad one.
  After a look at held-out answers, a changed prompt needs new issues before the number means anything again.
- A held-out pass takes all 42 open cases and the first 20 built ones, to spare the plan. `--full` takes all 84, and the one
  pass so far did; that was decided before it started.
- A case with no verdict (network, plan limit) is a fault. It is counted apart and a pass with one missing decides nothing.

## What the number does not say

- The repositories are libraries and command-line tools with clear tickets. Vague tickets, products and large applications
  will do worse.
- Half the cases are built. In a real backlog the share is different, so accuracy here is not accuracy there. The false
  "Already done" rate does not depend on that share.
- Nothing here has "Doesn't match the code" as its right answer, so that verdict is only seen as a mistake.
- The two commits differ by one recent fix. Work that was built years ago under another name is not measured.
- Each case runs once, and the model does not answer the same way each time.
- The issues are public, and the model may have seen a fix in training. 12 of the fixes also name their issue number in the
  code or its tests; `names_issue` marks them.
- The wire differs from Forge: one `claude -p` per turn, the conversation as text, about 1,200 extra input tokens a turn.
  Thinking counts toward the turn's token limit in both; a longer turn is dropped here as if cut, while Forge might hand over
  its first part. Forge has no setting for how hard the model thinks, so the port asks for the model's documented default,
  `medium`. Whether Forge runs it at that default has not been checked.

## What a pass costs

The report gives two figures. **Cost on Forge** is the Forge price of the requests that gave an answer; it still holds the
extra tokens above, so it is too high. A real check on Forge took $0.070 for 6 sharkdp/fd tickets, about $0.012 each (dev 5.2.0,
2026-12-22); the 10 fd cases here came to about $0.016 each, 1.4 times as much. Those are different tickets of one small
repository. Over all repositories a ticket cost $0.021 here. **Used here** is every request the CLI made: the model may first call a tool by
name, be refused, and only then answer, so one turn can take two requests. It is priced as the CLI prices it, at the Claude
API's list price, which for this model is a fifth of Forge's. On a Claude plan it is usage, not a bill.

## Tune passes

All on the same 10 issues, so they do not add up to a larger sample. In time order, 2026-12-22:

| Pass | Run by | Right | False "Already done" | Missed |
| --- | --- | --- | --- | --- |
| engine `2ef14dbe62` | this bench's builder | 18 of 20 | 0 of 10 | 2 |
| engine `36ca4766dc`, less code shown | the engine's builder | 15 of 20 | 0 of 10 | 5 |
| variant, digest not recorded | the engine's builder | 17 of 20 | 0 of 10 | 2, and 1 open ticket "Can't tell" |
| variant, digest not recorded | the engine's builder | 18 of 20 | 0 of 10 | 2 |
| variant, digest not recorded | the engine's builder | 20 of 20 | 0 of 10 | 0 |
| engine `e6481bba82`, effort `medium` | this bench's builder | 19 of 20 | 0 of 10 | 1 |

The engine was changed between passes to do better on these issues, so the best line is what tuning reached, not how good the
check is. The first five ran with the model's effort at `high`, a mistake in the port: Forge cannot ask for that. The first two also
counted the refused requests in their cost.

## The demo backlog is not a measurement

`tools/demo/backlog-seed.mjs` turns 21 of Dowser's own proposals into tickets for the film, and `record-run.mjs` records one
real check of them. Its count is never quoted as accuracy: the tickets were chosen for a story, by the people who wrote the
prompt, about a repository whose own records name some of the outcomes. One answer in its private truth file was also
corrected after an engine answer: a ticket recorded as built was half built, and the check had said so.
