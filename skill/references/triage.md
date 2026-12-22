# Triage - statuses, moves, reasons, memory

`dowser.mjs` holds the status of every proposal. Every move is compare-and-set: it names the
status it expects to move from. A move that is illegal, or that comes from a stale status, exits
2 and prints the current status. Read that status, tell the runner, and never force the move.

## Statuses and moves

| From | To | Who | How |
| --- | --- | --- | --- |
| (new) | `candidate` | script | `propose` |
| `candidate` | `verified` | script | `verify`: every code and doc quote was found, and every ticket, page, goal and dep ref was fetched this run |
| `candidate` | `dropped` | script | `verify`: a quote was missing (note `verify-failed:<ref>`), or a ticket, page, goal or dep ref was not fetched this run (note `ref-not-ingested:<type>:<ref>`) |
| `verified` | `rejected` | human | `move --to rejected --reason <code>` (pre-triage) |
| `verified` | `snoozed` | human | `move --to snoozed [--until YYYY-MM-DD]` |
| `verified` | `merged` | human, or agent for a same-work duplicate | `move --to merged --into <fp>` |
| `verified` | `pushed` | script | `ingest-push`, after `dowser_proposals_push` |
| `verified` | `accepted` | human only (`--by human:<name>`) | `move --to accepted` (offline acceptance, see below) |
| `pushed` | `accepted` / `rejected` / `merged` / `snoozed` | human in Jira (`forge:<jira-user>`), or a delegate in Jira (`delegate:temper`) | `ingest-verdicts`, after `dowser_verdicts_pull` |
| `snoozed` | `candidate` | script | `propose` with any new evidence key (resurfacing) |
| `snoozed` | `verified` | human | `move --to verified` (the runner un-snoozes it) |
| `snoozed` | `verified` | store (`skill:dowser`) | `run start`, once the `--until` date has passed |
| `rejected` | `candidate` | script | `propose` that passes the rejected-resurfacing test |
| `dropped` | `candidate` | script | `propose` with a new evidence key (a retry after a failed verify) |

A resurfaced item goes back through `verify` like a new one. `decided_by` is always
`kind:name`: `human:<name>` for the runner, `agent:<harness>` for the scanning agent,
`forge:<jira-user>` for a verdict pulled from Jira, `delegate:<name>` for a delegate's verdict
pulled from Jira, and `skill:dowser` / `skill:dowser-verify` for the store's own moves.
`machine:dowser` is not a decider of any move: it only marks a card `pretriaged_by` (see
"Predicted verdicts and trust").

A **delegate verdict** (`delegate:temper`) is one Temper, Dowser's daily improvement loop,
recorded in the Jira inbox while a person had switched on delegated triage for that inbox in
Dowser Settings (until a day, within daily caps). It is not a person's decision. It arrives only
through `ingest-verdicts`, so it moves only `pushed` cards. The memory learns from it like any
verdict (precedents, rule offers), but trust never counts it. `show` marks its transition
`delegate: true`. Say it so: in dev mode, the decider plus "(delegate)", e.g.
`accepted by delegate:temper (delegate)`; in guided mode, see `guided-mode.md` "Ask-why patterns".

An **evidence key** is what makes evidence "new". For `code` and `doc` it is the path plus the
quote with whitespace collapsed. The line number is only a hint, so the same quote at a shifted
line is not new evidence. For every other type, the key is the `ref`.

**`accepted` is a human act.** It normally arrives from Jira: a person accepts the item in the
Dowser inbox, which creates the Jira issue, and the pulled verdict records that issue on the card
(`issue_ref`, `issue_url`). Offline, the runner may say
explicitly "accept this one". Only then record `move <fp> --to accepted --by human:<name>`.
If that move exits 2, the transition table does not allow it from the current status. Say so;
the item stays kept and is pushed on the next connected run.

## Reason codes (closed)

| Code | Use when | Example |
| --- | --- | --- |
| `false-positive` | The evidence does not show what the card claims. | "The 'missing retry' is handled by the queue wrapper in jobs/runner.ts." |
| `already-known` | The team already tracks it or already decided it. | "That is PAY-311, planned for next sprint." |
| `not-our-direction` | True, but not where the product is going. | "We are dropping the desktop export, not extending it." |
| `not-worth-it` | True and in direction, but the gain does not pay for the cost. | "Four users a year hit this screen." |
| `wrong-size` | The idea is right but it is scoped too big or too small to act on. | "Split this: the API part is S, the UI part is L." |
| `other` | None of the above. **A note is required.** | `other` + note "legal is reviewing this flow; ask again in Q2" |

Ask for the code first, then offer an optional note. For `other`, keep asking for the note
until the runner gives one or picks another code. The move is refused without it.

## Known work

`propose` names a new card that strictly re-words held-back work: `near_held` lists the rejected
or snoozed cards it shares a symbol anchor with (`path#symbol`, any lens), or, in its own lens, an
anchor and two non-generic topic words. On the sheet, the row's `lookalike` shows the nearest one.
The runner's answer on a lookalike row is kept: a reject or snooze writes a human `duplicate-of`
edge to it (the same work), a keep the runner names writes `distinct-from` (different work), and
`rest keep` judges nothing. `similar` and the lookalike skip a pair judged distinct. `run finish`
(per lens, `known_work`), `quality` (`known_work`, over every run) and `reflect export` (inside
`trust_json`) carry `{emitted, suppressed, near_held, judged_same, judged_distinct, unjudged}`:
the share of the output that was known work.

## Deciding a sheet at once

`triage sheet --run <id>` numbers the run's cards (ranked rows for the person, then the reserve,
then the machine pre-triaged) and gives each row its prediction and its nearest rejected or
snoozed lookalike. `triage apply --run <id> --by human:<name> --decisions "<line>"` records the
runner's decisions on those numbers. What it guarantees:

- **Validated whole, before any move.** Every entry is checked first: the card number is on the
  sheet and decided once, the verb is keep, reject, snooze or merge, and the move's own rules
  hold (a reject has a code from the table above, `other` has a note, a snooze date is a real date
  after today, a merge target exists and is not the card itself or a card this line merges
  too). One bad entry refuses the line: exit 2, `problems` names each entry, nothing moved.
- **Same moves as `move`.** Each entry is a compare-and-set move from `verified`, one
  `transitions` row each, all inside one store transaction, so no other writer lands between
  them. Keep, and every number the line leaves out, records nothing.
- **A card decided elsewhere meanwhile** (a verdict pulled from Jira after the sheet was read) is
  refused with its `current` status; the other entries still apply (exit 1). Trust is updated
  once for the batch.
- `--dry-run` prints `would_apply` and `would_refuse` and changes nothing.

The numbers do not shift when cards move, so a second line on the same sheet uses the same numbers.

## Snooze

"Not now, but tell me if it gets stronger." The item is held back from later scans until its
evidence grows: **any new evidence key** at the same fingerprint resurfaces it as `candidate`.
Snoozing is not a soft reject, and it teaches no rule.

A date is optional: "not until after the release" is
`move <fp> --to snoozed --by human:<name> --until YYYY-MM-DD`. The date must be a real calendar
day after today, and `--until` is refused on any move that is not to `snoozed` (exit 2). On the
first `run start` on or after that day (the runner's local date), the item wakes: it moves
`snoozed -> verified` by `skill:dowser` with the note `snooze until <date> passed`, and
`run start` lists it under `woke`. Tell the runner which items woke; a woken item is kept and is
pushed on the next connected run like any other. New evidence still resurfaces a dated item
early. Leaving `snoozed` by any route clears the date. Without a date, only new evidence brings
the item back. `list --status snoozed` shows each item's `snooze_until` when it has one.

A dated snooze can also come from Jira: a person who snoozes in the inbox may pick an **Until** day,
and the pulled verdict carries it as `snooze_until`. `ingest-verdicts` records it as the card's date.
If that day has already passed by the time the skill pulls it, the snooze is still recorded with its
date, and the next `run start` wakes it as above. Only a sync can record a past date; a person's
`move --until` keeps refusing one.

## Merge

"This is the same work as that one." Merging moves the item to `merged`, records `merged_into`,
and holds its fingerprint back from later scans. Merge only same-work items: the same
capability or defect in the same place. Two cards about one screen that propose different
changes are distinct.

- The **agent** may merge a verified item into an open or accepted item it judged to be the same
  work (SKILL.md section 6). It tells the runner in the next triage batch.
- The agent **never** merges into a `rejected` or `snoozed` item. That would hide a decision.
  The runner decides.
- In Jira, a merge into an existing issue arrives as a `merged` verdict.

## Resurfacing (who comes back, and when)

- `snoozed`: comes back on any new evidence key, or (as `verified`) once its `--until` date passes.
- `rejected`: comes back only if **both** of these hold:
  - a new evidence **type** appears that the item did not have when it was rejected (for
    example a `ticket` where there was only `code`);
  - the number of distinct evidence keys is at least **double** the count at rejection time.
- Otherwise `propose` answers `suppressed`. Report suppressed counts per lens in dev mode, and
  never as findings.
- `dropped`: comes back as `candidate` when `propose` adds a new evidence key, such as a
  corrected quote. `verify` then checks only the evidence on that newest line. Re-proposing the
  same quote, even at another line, leaves it `dropped`.
- `merged` does not resurface.

## Rule offers

`rules offer` turns repeated verdicts of every kind into steering offers. Each item counts by its
latest decision only; generic words (`docs`, `md`, `lens`, ...) never make a cluster.

| Kind | Formed when | Draft text |
| --- | --- | --- |
| `exclude` | three items of one lens were rejected with the same reason code and share a topic token, or **one** item was rejected as `not-our-direction` | "Do not propose ux-friction items about onboarding (rejected 3x as not-worth-it)" |
| `later` | two items of one lens that are still snoozed share a topic token | "Hold opportunity items about dark mode until 2026-12-15 (snoozed 2x)". It holds until the latest snooze date, then expires on its own. A snooze with no date counts as 30 days after the day it was made (`UNDATED_SNOOZE_DAYS`) |
| `focus` | three accepted items of one lens share a topic token, decided on at least two different days | "Look for more opportunity work like webhook (accepted 3x over 2 days)" |

A fourth path forms rules from the runner's own same-work calls (**shadow rules**). After a single
reject or snooze (the seed), each later card the runner confirms as the same work on the sheet (a
reject or snooze of a `lookalike` row, which writes `duplicate-of`) is one `support` for the
seed's shadow rule; a re-wording of a re-wording supports the same seed. The rule's predicate
narrows to what the seed and its re-wordings share: topic words and anchors. A keep they name
(`distinct-from`) or an accept of a re-wording is one `counter`. A shadow rule is never shown and
never binds. At 2 support and 0 counter it becomes one offer with its record, e.g. "re-proposed
what you snoozed 2x in 3 runs; would hold 3; spares nothing you accepted" (`record.support`,
`counter`, `runs`, `would_hold`, `spares` = accepted cards it would also hold). The ledger lives
in `rule_events` (one row per rule, card and kind; sync_state `rules_through` is the replay
cursor), so replaying adds nothing. Today's clusters (the table above) write their items into the
same ledger as support.

At most **two** new offers per run (shadow rules that earned it first, then excludes, later, focus);
the rest come on the next run. An accepted offer reaches the lens's `context` twice: as text under `rules`, and under
`direction.learned` with its rule id, kind, tokens and, for `later`, its `until` date. A `later`
rule drops out of both on its date.

- Present each new offer **once**, with its draft text and the titles it came from.
- An offer the runner left unanswered on an earlier run is still `offered`: `rules offer` returns
  it again under `earlier` (each marked `earlier: true`). Present those after the new offers, once
  per run, with the same accept or decline choice. An unanswered offer is an open question, not a
  no; only `rules decline` closes it.
- The runner accepts (`rules accept <id> --by human:<name>`, optionally with
  `--text "<edited wording>"`) or declines (`rules decline <id> --by human:<name>`).
- When Dowser for Jira is connected, an offered rule is also sent to Forge (`reflect export`,
  `dowser_reflect_sync`, `reflect ingest`). A person can accept (with edited wording) or decline it
  there. Whoever decides first wins; a rule that is no longer `offered` locally is never
  overwritten. A Forge decision is recorded as decided by `forge:<account>`.
- Only accepted rules reach a lens's `context` pack. A declined cluster is never offered again.
- **Accepted rules bind in the store.** Each `exclude` rule, and each `later` rule before its
  date, carries a predicate `match {lens, tokens}` (what its cluster shares). The team's direction
  `exclude` lines compile to the same predicate. A NEW card of that lens whose topic holds every
  token answers `held` at `propose`, with `held_by` (a rule id, or `exclude:<line>`): it is stored,
  never allocated or pushed, and listed on the sheet under `held`. `focus` rules never hold. A
  security-cra card is never held, only flagged (`flagged_by`).
- A named `keep` on a held row is an **overrule**: one append-only `rule_events` row, and the card
  goes out with the next outbox. A rule overruled on two different cards is listed under `retire`
  by `rules offer`. Only a person retires it: `rules retire <id> --by human:<name>` (a compare-and-
  set accepted -> retired); a retirement in Forge reaches the store through `reflect ingest`, and a
  local one reaches the inbox through `reflect export` (`retired_json`, the same compare-and-set there). A
  retired rule holds nothing and leaves `context`.
- `run finish` counts what the rules held per lens (`held: {n, by: [{id, n, about}]}`).
- When the runner asks which rules Dowser follows, run `rules list` (add `--lens <id>` for one
  lens): every rule with its state (`offered`, `accepted`, `declined`), its kind, its wording, the
  decisions it came from, and when it was offered and decided. Answer from that, not from
  memory of earlier runs.
- Rules change **what** a lens proposes and **how**, never how many. The budget stays 16 ranked
  per run, at most 4 per lens in the first pass (free run slots then go to the best remaining
  cards of any lens), enforced by the store at `verify` (the rest is filed in `reserve`).

## Budget, MVP and reserve

`verify` ends by allocating the run's verified cards (`lib/budget.mjs`): (1) each lens with a
verified card gets one ranked slot, its **MVP** (its top card by score); (2) the remaining slots
go by `score` across lenses, at most the pack's `budget` (4) per lens and 16 per run
(`--per-lens`, `--per-run` override them); (3) run slots still free after that pass go to the
highest-scored remaining cards of **any** lens, past the per-lens cap (a run where one lens found
most of the work still fills its 16); (4) every other verified card is `band: reserve`. Order in
every pass: score desc, then confidence (high, medium, low), then evidence count, then fp.
Reserve cards are stored, pushed and shown collapsed in the inbox as "N in reserve"; nothing
verified is lost. Unscored cards (no `impact`) rank after every scored card. `run finish` writes
the allocation into the lens record (`ranked`, `reserve`, `reserve_titles`) and `status` prints
"top N of M". Pre-triage the ranked cards card by card; offer the reserve as one list of titles.

## Predicted verdicts and trust

Every card carries a `predicted_verdict` recorded at `propose`, before anyone sees it: the lens
judge's own `accept`, `reject` or `defer`, with its reason in `predicted_why` (written from
`context`'s `near` reasons and notes and the `outcomes` notes; required on every line,
`references/cards.md`). The store keeps that verdict as given; a precedent, when one exists, is
quoted in `predicted_why`. When the judge's text names no precedent at all (no fp, not the found
one's title), the store appends the one it found: as `closest precedent` when its decision
matches the verdict, as `counter-precedent` when it contradicts it. A precedent the judge named
is kept as written. No
precedent is no reason for `defer`: on a fresh store the judge still judges. A line without a
verdict is flagged (`warning: no-predicted-verdict`) and falls back to the precedent's decision.
With no precedent either, the card is stored with no prediction (absent, never a store-made
`defer`); re-propose it with the judge's verdict. An unpredicted card counts neither for nor
against a slice. Stores written before this rule hold such cards as `defer` by `...:memory` with
"no recorded decision on similar work"; trust and `quality` read those as unpredicted too. Both
report `coverage` beside the agreement: the share of decided cards that carried a real prediction.
Nothing acts on a prediction at level 0: it is measured.

Trust is kept per **slice** `<category>|<lens>|-|-` (`lib/trust.mjs`; sizes pool), from the
person's signals only: verdicts (`human:` and `forge:` moves to accepted, rejected or snoozed; a
`delegate:` verdict never counts, so the ladder stays human-earned) and sheet answers (every
numbered card a `triage apply` answered, a keep included, is an append-only `triage_marks` row;
`rest keep` marks the cards it swept as `swept`). A card's category
is its lens pack's default (opportunity and ux-friction `product`, doc-drift and security-cra
`technical`); the judge may move a card `technical` -> `product`, never `product` -> `technical`.
`propose` stores a product lens's card as `product` whatever the line says and reports
`clamped`, so a relabel never lands a product card in a technical slice that skips the person.

- Every slice starts at **L0**, `technical` included: a level is earned on a record (Dowser's
  overlay in `docs/contracts/scan-finding-1.md`). A slice reaches **L1** on **accept precision**:
  of its last 20 ranked cards the judge predicted `accept` that a person answered, at least 18 were
  kept or accepted, with at least 5 explicit answers (a verdict, or a keep, reject, snooze or merge
  the runner named; `rest keep` alone never earns it). Per card a verdict outranks a sheet answer.
  `trust` reports `n`, `precision`, `explicit` and `coverage` per slice. At L0, `pretriage` lists
  under `would_pretriage` the cards L1 would skip, so the runner sees the next rung before it is
  earned. Dowser's ceiling is L1:
  a scan never writes into the repo, and a Jira issue leaves the system, so nothing is ever built
  or accepted by the machine on the strength of trust. (A delegate's accept is a person's
  delegation, set in Dowser Settings for one inbox, and it never raises trust.) Build mode
  (SKILL.md section 12) builds only what a person accepted, when a person asks for it.
- At L1, `pretriage --run <id>` marks the slice's ranked cards predicted `accept`
  `pretriaged_by: machine:dowser`. They skip the runner's pre-triage and go to the inbox marked
  "machine pre-triaged". No status moves: the person still accepts, rejects or snoozes each in
  Jira, and `verified -> accepted` stays a human-only move.
- A person rejecting or snoozing a machine pre-triaged card is a **reversal**: the slice drops one level (to L0) and its
  window starts over. A reversal at L0 restarts the window too, so it never counts toward the next promotion.
- Every level change is an append-only `trust_events` row; `trust` prints the slices and the
  events, and `reflect export` sends them to the inbox's Learning tab.

## Exemplars

Accepted items teach by how they turned out. Five per lens, local or pulled from Jira, arrive in
`context` as `exemplars` (with their fp): the proven ones first (rated `right`, or their quoted
problem resolved in the code), then the unrated, then those rated `partly`, newest first in each.
An accept that ended badly is never an exemplar: rated `wrong`, or (with no `right` or `partly`
rating, since a person's rating outranks Jira) abandoned in Jira (closed Won't Do, Duplicate,
Obsolete, or deleted) or found again after delivery. Up to 3 of those arrive as
`counter_exemplars` with `why` (the person's note or the Jira resolution), and a lookalike of one
is predicted `reject` with that reason as its counter-precedent. Jira's fates reach the store
through `dowser_reflect_sync` (`fates`, paged by `fates_since`, stored append-only); a fate never
moves a status or trust. Every accepted item, up to 20 per lens, is also in `near` with its
fp, topic and anchors, so a re-found accepted item reuses its topic and a prediction quotes it. Use them as the bar: match their evidence depth, their sizing honesty and their
title style. Do not propose re-worded variants of them; the same work reuses the accepted item's
`topic` and `anchors` from `near`. An accepted item is
already decided.

## What the runner sees per card

Keep / Reject (then the reason) / Snooze / Merge, plus "keep the rest" once per batch. Keep
records nothing. It leaves the item `verified` for the push.
