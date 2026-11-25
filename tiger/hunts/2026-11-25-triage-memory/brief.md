# Territory dossier - Triage memory loop (`triage-memory`)

Area paths: `skill/scripts/lib/memory.mjs`, `reflect.mjs`, `sync.mjs`, `triage.mjs`, `trust.mjs`, `direction.mjs`;
`forge/src/core/memory.mjs`, `reflect.mjs`, `verdicts.mjs`, `direction.mjs`.

Commit: 9b60614 - written 2026-11-25

## Why this area

Dowser finds what a product should do next: a skill scans a checked-out repo through four lens packs
(opportunity, ux-friction, doc-drift, security-cra), writes verified, fingerprinted cards, a person pre-triages them,
and the survivors go to a Jira inbox (the Forge app "Dowser for Jira"). This area is the loop where the person's
verdicts - local in the triage dialog, or in Jira - become a per-project memory in `~/.dowser/` that the next scan
reads: what it must not re-propose, what the team's rules are, how accepted work turned out, and how far the machine
may pre-triage on its own. The operator chose it as the compounding differentiator: **Dowser learns what this team
wants.** Every other scanner forgets; this one is supposed to get better each run. The product status doc lists it as
"Reject reasons tune the lens - Done (local): rule offers after 3 matching rejections; exemplars from accepted items"
(`docs/concepts/project-status-and-next-steps.md:65`). Heat: 50 commits touched these ten files since 2026-08-25
(`git log --since=2026-08-25 -- <paths> | wc -l`), the last on 2026-11-06; 3,387 lines across the ten files (`wc -l`).

## Who uses it, for what

- **The runner** (a developer or product person running `/dowser` in Claude Code or Codex): wants the second scan to
  be shorter and sharper than the first - no card they already turned down, cards shaped like the ones they accepted,
  and fewer cards to read by hand once Dowser has shown it predicts their verdict. Two modes: dev and guided (plain
  language for product people, `skill/references/guided-mode.md`).
- **The team in Jira**: triages the inbox (Accept creates a Jira issue; Reject with a closed reason code; Snooze, with
  an optional date; Merge), decides rule offers and rates built items `right|partly|wrong` on the Learning tab, and
  sets a per-lens direction (focus, exclude, notes, Confluence spaces) in Settings.
- **A teammate, a reinstall or a CI runner**: starts with an empty store and must not re-propose what the team
  already rejected (`dowser_memory_pull` + `hydrate`).
- **A delegate** (`delegate:temper`, the operator's daily loop, switched on per inbox in Settings): decides in Jira;
  its verdicts teach memory but never move trust.
"Done well" = a rejection made once, anywhere, is never re-proposed; repeated rejections become a standing rule the
team approved; the machine earns the right to skip the person's pre-triage only on evidence, and loses it fast.

## What it does today

**Suppression and near-duplicates.** `contextPack` (`skill/scripts/lib/memory.mjs:169-230`) hands each lens:
`suppressed` fps (rejected, snoozed, merged; `:174-176`), `near` items with the person's `reason` and `note`
(up to 40 open/held-back plus 20 accepted, `:179-197`), accepted `rules` (`:199-200`), 5 accepted `exemplars` with
their evidence types (`:202-219`), `outcomes` counts and notes (`:221-225`), and the team's `direction`
(`:228`, from `direction.mjs:123-132`). `propose` holds back a suppressed fingerprint mechanically
(`skill/scripts/lib/proposals.mjs:267-269`), using the pure resurfacing predicate (`skill/scripts/lib/model.mjs:703-716`:
snoozed comes back on any new evidence key; rejected only on a NEW evidence type AND >= 2x the keys).
`similar` (`memory.mjs:247-271`) is the near tier: same lens by shared anchor or 2+ topic tokens, cross-lens only by
shared symbol anchor, with generic tokens ignored (`:277`).

**Rule offers.** `offerRules` (`memory.mjs:366-431`) clusters rejected items by (lens, reason code, topic token),
counting each item by its latest decision only (`:368-374`); a cluster of >= `RULE_THRESHOLD = 3` items (`:44`)
becomes one `offered` rule with a deterministic id (`:343`) and a draft text "Do not propose <lens> items about
<token> (rejected Nx as <reason>)" (`:406`). An unanswered offer returns each run as `earlier` (`:411-429`). Only a
`human:` may accept/decline locally, optionally rewording (`:442-459`); Forge can decide the same offer
(`forge/src/core/reflect.mjs:470-497`), first decision wins. Accepted rules reach the lens prompt as text; there is no
code path that checks a candidate against an accepted rule or against `direction.exclude` - both bind only through
the prompt (`skill/SKILL.md:222-236`; `grep -n "FROM rules\|exclude" skill/scripts/lib/proposals.mjs verify.mjs` finds none).
An accepted rule is terminal: no command retires or edits it (`decideRule` moves only from `offered`, `memory.mjs:450`).

**Reflect round trip.** `exportOffers` (`skill/scripts/lib/reflect.mjs:58-85`) sends offered rules (<= 50),
per-slice trust, `outcomes_since`, and delivery re-checks; Forge's `reflectSync` upserts offers, stores trust and
returns decided rules plus outcomes paged from `outcomes_since` (`forge/src/core/reflect.mjs:81-110`).
`ingestReflect` applies decisions by compare-and-set and appends outcomes, idempotent on (fp, recorded_at)
(`skill/scripts/lib/reflect.mjs:93-172`). Outcomes feed `context` per lens (`:187-218`). Forge records one outcome per
accepted ref, never overwritten (`forge/src/core/reflect.mjs:507-531`), and lists rating candidates with Jira status
and code re-check (`:347-379`). The Learning tab (`reflectData`, `:386-457`) shows totals, reject reasons by lens,
notes, push retros with time to triage, lens yield, rules, candidates, outcomes, trust, and verdicts split
human vs delegate.

**Verdict sync.** `ingestVerdicts` (`skill/scripts/lib/sync.mjs:485-511`) applies Jira verdicts through the store's
CAS `move`, idempotent per (fp, decided_at), keeps a conflicting/unknown verdict pending and retries it each ingest
(`:584-634`), and handles a fresh store (`:490`, `:507-509`). Forge's side: decisions are a CAS `open -> to` with a
verdict log row (`forge/src/core/verdicts.mjs:123-155`), bulk reject/snooze is set-based (`:306-354`), `pullVerdicts`
pages by seq (`:469+`). A delegate's verdict is applied but never counts for trust (`skill/scripts/lib/trust.mjs:53`).

**Team memory.** `memoryPull` (`forge/src/core/memory.mjs:22-57`) pages the inbox's decided items with their full
record and evidence, plus decided rules on page one; the skill's `hydrate` stores them as decided cards
(`skill/scripts/lib/hydrate.mjs`, 143 lines), so a fresh machine suppresses what the team rejected.

**Predicted verdict and trust.** Each card is stored with a predicted verdict before any person sees it (shadow mode):
the lens judge's own, else the closest decided precedent's, else `defer` (`skill/scripts/lib/predict.mjs:146-159`,
precedent search `:103-117`). Trust (`skill/scripts/lib/trust.mjs:1-23`) is per slice
`<category>|<lens>|-|<size>` (`model.mjs:577-579`). Technical slices START at L1 (`trust.mjs:32-40`: contract start 2
capped by `CEILING = 1`); product slices start at L0 and earn L1 at >= 90 % agreement over the last 20 decided items
(`:41-42`, `:124-125`). A person rejecting/snoozing a machine-pre-triaged card is a reversal: down one level and the
window resets (`:119-123`). Every change is an append-only `trust_events` row. `pretriageRun` (`:200-228`) marks
`pretriaged_by: machine:dowser` on verified, ranked, predicted-`accept` cards in L1 slices, and unmarks stale marks.
Acceptance stays a person's click (`model.mjs:110-116` DECIDER_GUARDS).

**Pre-triage sheet.** `triageSheet` / `applyDecisions` (`skill/scripts/lib/triage.mjs:67-214`): stable numbering,
a `lookalike` per row (nearest rejected/snoozed `similar` hit, `:55-58`), one decision line
(`2 reject not-worth-it; 5 snooze 2026-12-01; rest keep`) validated whole before any move, applied in one transaction.
Only `verified` cards are decided here (`:204`); a `pushed` card's verdict comes from Jira.

**Direction.** A team sets per-lens focus/exclude/notes (and doc-drift spaces) in Forge Settings
(`forge/src/core/direction.mjs:191-218`); the skill caches it per run (`skill/scripts/lib/direction.mjs:87-114`) and
`context` hands it to the lens. Direction and rules are separate stores that never meet.

**What it does unusually well.** Every move is compare-and-set with an append-only history; verdicts are idempotent and
never forced; the gate lives in the store, not the prompt ("the agent's claim of a level is never read",
`trust.mjs:3`); the prediction is pre-registered before a person decides; the delegate is kept from earning trust;
memory survives a new machine through the inbox. The plumbing is rigorous. What it learns from is thin (below).

## Measured state

- Tests: `npm test` 394 pass / 0 fail; `npm run forge:test` 301 pass / 0 fail (run 2026-11-25 at 9b60614). Area tests
  include `memory*.test.mjs`, `reflect*.test.mjs`, `triage-*.test.mjs`, `sync*.test.mjs`, `hydrate.test.mjs`,
  `delegate-verdicts.test.mjs`, `direction.test.mjs`.
- Registry map (`.ai/registry-map.json`): contexts `triage-memory` (memory.mjs; subject agent-memory, probable),
  `skill-scripts` (sync.mjs; mcp-tools), `proposal-model` and `skill-procedure` (agent-memory, strong). Every pair is
  `unknown`; no deviation recorded; `staleVerdicts: 0`.
- **Real stores, read-only census on 2026-11-25** (node:sqlite `readOnly` over every `dowser.db` under `~/.dowser/projects`
  and `~/.temper/homes/*/projects`):
  - Rules: **0 rules (offered, accepted or declined) in every store.** Rejected cards: **0** in every store.
  - Outcomes: **0** rows in every local store. Trust events: **0** in every store.
  - The Dowser repo's own store (4 runs, 2026-10-30..11-05): 29 accepted, 6 snoozed, 1 merged, 13 pushed, 14 verified;
    36 decisions, all `human:`. Decided items with a prediction: 35 over **11 slices; the largest slice holds 12**, no
    slice is near the 20 the ladder needs. Agreement 16/35 = 46 %: 19 cards predicted `defer` were accepted. 22 of 63
    predictions came from `memory` (no judge verdict, so `defer`). 5 technical slices sit at L1 with no trust event and
    18 cards were machine pre-triaged.
  - Temper homes (dowser-temper 62, bp-temper 69, personas-temper 90 cards): **every card is `pushed`; not one carries a
    decision**, although the temper records (`docs/evals/temper/2026-11-06.md:5-7`) show ~50 accepts per repo over two
    days. On 2026-11-06 delegation was refused (`~/.temper/verdicts-forbidden.json`), so verdicts were kept
    `recorded: "local"` in temper's cycle files only (`docs/evals/temper/README.md:68-71`) and never reached any store.
- Campaign (`docs/evals/campaign/REPORT.md:14-17`, 10 waves, n=65 cards): 58 accepted, 3 snoozed, 2 merged, 2 rejected;
  outcomes 48 right / 10 partly / 0 wrong; every merged/snoozed/rejected item stayed suppressed across later scans; `partly`
  ratings visibly changed later scans. The report's own caveat (`:80-81`): "rejections are Dowser's only negative signal",
  and the acceptance rate was above a real team's.
- Not measured: whether any accepted rule or direction `exclude` is obeyed by a lens (no check exists); how often a lens
  re-words a suppressed item into a new fingerprint; cost of memory in the prompt (context size per lens).

## Recent history

- 2026-10-27/28: triage memory (WP2), reflect export/ingest, outcomes table, per-lens direction (`d01d803`, `dfbd001`,
  `678614e`, `9a8cb5c`).
- 2026-10-30/31: scan-finding/1 - predicted verdict, earned L1 pre-triage, start-level slices; unanswered rule offers
  come back as `earlier`; accepted items reach `near` (`f9e75bf`, `7b6f408`, `366c848`, `f4b560b`).
- 2026-11-04: triage sheet + one-line apply (`cc5b8b1`); `dowser_memory_pull` + hydrate (`af0090d`); outcomes paged from
  `outcomes_since` (`f75dd20`); delivery truth (issue events, code re-check) on the Learning tab (`dcf4984`).
- 2026-11-05: trust fixes (window counts items; lose rule matches the contract; stale marks re-checked: `e929fc5`,
  `a703c7b`); rule offers count an item by its latest decision (`eea1ad9`); delegated triage, delegate never moves trust
  (`f290e63`, `d342346`).
- 2026-11-06: pending verdicts kept and retried, refused cards skipped (`49d90f4`); Trust drop explained in plain words.
- Since 2026-11-06 nothing in the area changed. The temper loop is paused since 2026-11-07.
- Rejected or settled directions - do not re-propose: Dowser never marks anything `accepted` (acceptance is a person's
  click in Jira); trust ceiling stays L1 (no machine acceptance, no machine push past a person); a delegate never earns
  trust; scanning on Forge / BYOM / code access from Forge was dropped by design (the scan runs locally); a scan never
  writes into the scanned repo; new lenses (tech debt, decision consistency) belong to another hunt.

## Known limits and open questions

- The learning signal is starved. Rules need 3 rejections sharing lens + reason + token; real teams (and the campaign)
  reject little, and the census finds zero rules and zero rejections in every store. Accepts, snoozes, merges, notes
  and outcomes teach nothing structural.
- Rules and direction bind only through the prompt; nothing measures or enforces obedience. Rules never expire, cannot
  be retired, and are not scoped beyond lens + token. Direction (team-set) and rules (learned) are two stores that do
  not meet.
- Trust: slices split by size scatter the evidence (11 slices from 35 decisions); a `defer` prediction counts as
  disagreement when the person accepts, so a product slice whose judge defaults to `defer` never earns L1; technical
  slices hold L1 without any record.
- Memory is per project key and per machine (Forge's inbox is the team copy). Nothing carries a lesson across repos.
- Verdicts decided outside the store (temper `recorded: local`) never become memory; a `pushed` card has no local
  decision path in the triage sheet.
- Outcome ratings are per lens in aggregate; a `wrong` outcome does not point at what made the card wrong.
- Open: what share of a lens's output in a second scan is re-worded known work? No instrument answers it today.

## Constraints

- AGENTS.md Rules, verbatim in substance: plain ESM `.mjs` with `// @ts-check` and JSDoc; **zero runtime
  dependencies**; Node 22.13+ (`node:sqlite`). **A scan never writes into the scanned repository** (memory in
  `~/.dowser/`, `DOWSER_HOME` in tests; work files in OS temp). **Store writes go through `skill/scripts/dowser.mjs`
  only**; every status move is **compare-and-set**; `evidence` and `transitions` are **append-only** (as are
  `outcomes`, `trust_events`). **Absent values: omit the key; never write `null`, never `0` for something unmeasured.**
  **Strings are English only; card copy lives in lens packs and SKILL.md, not scripts.**
- `forge/src/shared/` holds byte copies of the skill's pure modules (`model.mjs` etc.), checked by
  `npm run forge:check-shared`; a change to a shared module changes both sides.
- The seam is `docs/contracts/forge-mcp-2.md` (thirteen tools, scalar inputs, additive changes only; `tools/mock-forge-mcp.mjs`
  is its executable spec). Forge SQL has no transactions (single-statement CAS, `forge/src/core/direction.mjs:63-64`).
- Gates: `npm run typecheck`, `npm test`; with `forge/` changes `forge:typecheck`, `forge:test`, `forge:check-shared`;
  a Custom UI change also `forge:build-ui` plus a fixture render.
- Guided mode: every runner-facing output needs its plain-language form (`skill/references/guided-mode.md`).
- Acceptance is always a person's (or a person-enabled delegate's) act in Jira; the trust ceiling is L1.
- Out of scope for this hunt (sibling hunts own them): the Jira inbox UI and its backend flows other than verdict,
  memory, reflect and direction (`triage-inbox`); the lens packs, evidence verification, scoring and budget
  (`scan-engine`).
- Governing standards (registry, read for this dossier): `agent-memory` (techniques worth knowing: memory-governance,
  gap-directed-elicitation, coverage-instrumentation, decay-and-forgetting, exposure-is-not-credit,
  filter-at-the-id-door, cross-context-promotion), `earned-autonomy-tiers` (effective-tier-is-the-lowest-bound,
  asymmetric-promotion-and-demotion, shadow-next-rung, recomputable-promotion-trial), `hitl-approval`
  (decision-records). Known gaps against them, not yet recorded in the map: technical slices hold L1 with no record
  (earned-autonomy-tiers: a standing is earned on a record; no record resolves below the ladder); rules never decay or
  retire (decay-and-forgetting); memory has no coverage instrument (coverage-instrumentation).
