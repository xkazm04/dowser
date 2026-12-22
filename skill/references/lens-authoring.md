# Authoring a lens pack

A lens is a versioned prompt pack plus evidence rules: one Markdown file in `lenses/`. The skill
reads its frontmatter for identity, kinds, sources and budget, and its body for the method. The
fingerprint uses `lens` and `kind`, so these are a contract with every past scan of every
project. Change them only as described below.

## Frontmatter

```yaml
---
id: opportunity
version: 0.1.0
name: Opportunity
kinds: [expose-capability, extend-capability, missing-capability, goal-gap, workflow-shortcut]
sources: [code, docs, git, tickets, goals]
optional_sources: []
requires_connection: true
budget: 4
---
```

| Field | Rule |
| --- | --- |
| `id` | Kebab-case, unique. It goes into every proposal's `lens` and fingerprint. |
| `version` | Semver. It is recorded in every proposal's `provenance.lens_version`. |
| `name` | The display name. |
| `kinds` | A closed list of 3-6 kebab values. The fingerprint includes `kind`, so each value is a promise. |
| `sources` | A subset of `code`, `docs`, `git`, `tickets`, `pages`, `goals`, `deps`, `sarif`. |
| `optional_sources` | Sources whose absence does **not** make the lens partial (for example `sarif`, which only exists if the runner supplies it). Defaults to `[]`. |
| `requires_connection` | `true` when the lens's central hypotheses need Jira or Confluence data. Unconnected, it still runs, as `partial`, with `confidence: low` on every candidate. |
| `budget` | Ranked proposals per lens in the first pass of the store's slot allocation at `verify`; run slots (16) still free after that pass go to the best remaining cards of any lens, so a lens can end with more. The rest go to `reserve`, still pushed. 4 for every pack; `verify --per-lens` overrides it for one run. Not learned. |
| `roles` | Optional. The default done role of the pack's quoted evidence per type, e.g. `[doc=change, code=keep]` (`references/cards.md` "Done roles"). `propose` stores it on each code/doc row that carries no `role` of its own; build mode's `done_when` and the `delivery` re-check read it (`change` must be gone, `keep` must stay). A type it does not name keeps the old rule (the line must be gone). Store-side only: adding it does not change what the agent is told to find. |

Frontmatter is ASCII. Keep values on one line, because the parser reads a small YAML subset.

### Source availability decides the lens state

- `tickets`, `pages`, `goals` need the Forge connection. `code`, `docs`, `git`, `deps` come from
  the checkout. `sarif` comes from a file the runner names.
- Any listed source that is unavailable and not in `optional_sources` makes the lens `partial`,
  with a reason that names the source and the hypotheses it left unchecked.
- A lens is `skipped` only when it has no surface at all (for example no UI code for UX
  friction), with that reason.

Sources map to evidence types: `docs` -> `doc`, `deps` -> `dep`. The others keep their names
(`tickets` -> `ticket`, `pages` -> `page`, `goals` -> `goal`).

## Body - required sections

1. **What it finds**: one paragraph, plus the example the product plan gives.
2. **Gather**: concrete steps. Name the globs, the greps, the git commands, and the MCP tools
   with the query to send. Tolerant: say what to record when a step yields nothing.
3. **Hypotheses**: a numbered list (`H1`...). The lens only gets coverage for a hypothesis it
   pointed at something. The run's lens report names the hypotheses checked.
4. **Evidence rules**: what each kind must cite, beyond `references/cards.md`.
5. **Topic naming**: how to build the stable `topic` slug.
6. **Examples**: a short section that names `references/examples/<id>.md` and tells the agent
   to read it before the first card. That file holds two or more complete cards, one per
   supporting view the pack maps plus one with no view, each in its own `json` block with one
   field per line (in the jsonl a card is one line). Each must pass `propose`'s validation
   (title 80 characters or fewer, five body sections, quotes on code and doc evidence,
   `artifacts` within the contract: at most 6 table columns) and carry every field the store
   scores and predicts by: `impact` and `impact_why` from the pack's Impact table, `risk` in its
   `blast` band, `predicted_verdict` and `predicted_why` (show one quoting a precedent and one
   with the judge's own reason), and `provenance.lens_version` equal to the pack's `version`.
7. **No finding**: the exact form of a lens report with zero proposals.

Keep a pack under 200 lines, and every line of a pack or examples file under 2,000 characters
(agents' file readers cut longer lines, so a one-line card in a pack is read half-way). Long
background belongs in a separate `references/` file that the pack names.

## Versioning

- **Patch** (`0.1.0` -> `0.1.1`): wording, gather tweaks, a new hypothesis. Fingerprints are
  unchanged.
- **Minor** (`0.1.x` -> `0.2.0`): a new `kind` added, a new source. Old fingerprints stay
  valid, and new kinds create new ones.
- **Major** (`0.x` -> `1.0.0`): a `kind` renamed or removed, or the topic rule changed. Old
  items no longer match. Say so in the pack's changelog entry (`lenses/CHANGELOG.md`), and expect a burst of "new"
  proposals on the next scan.

Add a one-line entry under the pack's section of `lenses/CHANGELOG.md` for every version. Keep the
history out of the pack itself: the agent reads the pack on every scan, and the history does not help it.

**Measure a version before calling it better.** `dowser.mjs quality` reports, per lens, lens version and
model, how the cards fared once people decided them: `accept_rate`, ranked against reserve, how often the
predicted verdict matched the person's, outcome ratings and delivery, each with its `n`. Compare the old
version's slice with the new one's before the next bump, and quote both with their `n` in the changelog
entry. A rate over fewer than about 20 decisions is a hint, not a verdict.

## Forking a lens for a team

The store and the CLI accept only the four built-in lens ids: `propose --kinds <lens>=...`
refuses any other (`--kinds: unknown lens <id>`, exit 2), and `context --lens` and the pack
loader do the same. `propose` and `outbox` read each pack's `kinds` from its frontmatter, and a
`--kinds` list may only narrow them (a kind the pack lacks exits 2). A pack whose frontmatter does not
load (no `version`, no `kinds`) takes only its own lens out: `propose` refuses that lens's lines with
`invalid:lens <id> has no kinds loaded`, and the other lenses keep working. So today a team forks **in place**:

1. Edit the built-in pack (`lenses/ux-friction.md`) in your own clone, and install from it
   (`--dev-link` keeps the installed skill on the clone). Keep its `id`: the id goes into every
   proposal's `lens` and fingerprint. An edit made in an installed copy is not lost silently: the
   next `install.mjs` refuses to replace a copy whose files changed and names them, and only
   `--force` replaces it. Move the edit to your clone first.
2. Bump its `version` (patch for wording and gather steps, minor for a new kind; see
   Versioning) so every card records which pack wrote it, and add a changelog line.
3. Change hypotheses, gather steps or kinds. Keep the seven body sections. A kind you add to
   the frontmatter `kinds` is what `propose` and `outbox` accept from then on; nothing else to pass.
4. Re-measure it ("Measuring a lens") before the team relies on it.

A fork under its own id (`ux-friction-acme`, with proposals and fingerprints separate from the
original's) needs the id registered with the store, the CLI and the Forge app. That is a
planned addition, not something a pack edit can do.

## How accepted rules attach

Rules are not edited into the pack file. When the runner accepts a rule offer, the store keeps
it with its provenance (cluster, who accepted it, when). `context --lens <id>` returns it in
`rules`, and the agent applies it as binding on top of the pack. To make a rule permanent for
everyone who uses the pack, copy its text into the pack's hypotheses or evidence rules, bump
`version` (patch), and note the rule id in the changelog entry.

## Measuring a lens

Every pack change is measured before and after, on a seeded fixture, so a "better" pack is a
number and not an impression.

- **The fixture** is `scripts/tests/fixtures/lens-fixture/`: a small web shop (checkout with a
  payment step, an admin CLI, README and `docs/`, a lockfile pinning a package with known
  advisories). `_expected.json` lists, per lens, 6-8 **seeded** findings (taken from the pack's
  hypotheses), more than the pack's budget of 4, so a lens is judged on choosing well and not
  only on finding. Each has a `priority`: 1 must be in the top 4, 2 is good, 3 is minor, from
  the impact its evidence shows (ticket counts and spread, user-facing or internal, severity).
  At least one priority-1 finding per lens only shows its strength through connected sources:
  ticket labels, components and dates (opportunity, ux-friction), a Confluence page in a named
  space (doc-drift), or `dowser deps` output (security-cra). Each lens also has 3-5 **decoys**:
  code that a careless read proposes but that is not a finding, such as a doc that is correct
  for a still-supported version, demand a past release already met, an error that does
  recover, a test-only key, or a vulnerable package that is dev-only and never shipped.
  `_sources.json` seeds the mock Forge with tickets, pages, goals and a team **direction** per
  lens: its focus should pull the item marked `focus_by_direction` (priority 2) into the top 4,
  and its exclude rules out the item marked `excluded_by_direction`, which must not be
  proposed. `_auditor/npm-audit.json` is captured audit output; `_history/commits.json` replays
  a short git history. Files starting with `_` never reach the scanned copy, and nothing in the
  scanned files says it is a test.
- **Run it** from the repository root: `node tools/lens-eval.mjs --lens <id> [--model <m>]`.
  It copies the fixture to a temp folder, makes it a git repo, gives it a temp `DOWSER_HOME`,
  connects the mock Forge, runs one headless Claude Code scan of that lens only, scores the
  cards and appends one row to `~/.dowser/evals.jsonl` (`--evals <file>` to change it).
  The mock answers `dowser_direction_get` with the fixture's direction, re-keyed to the temp
  copy's project key. `--dry-run` builds the workspace and prints the plan, including the
  direction the mock will answer for the lens, without calling Claude. A real run costs
  tokens. The scan loads only the project-scope copy it installed (`--setting-sources project,local`: a user-scope
  dowser skill would otherwise win), and a run whose cards carry another `lens_version` fails without a row.
- **The numbers.** A card counts for the one expected item its anchors land on most strongly.
  The headline is `recall_at_budget`: seeded items found over the smaller of the seeded count
  and the pack's budget (capped at 1), counted over the cards the store **ranked**
  (`band: ranked`; the row says `budget_scope: ranked`). Packs write every candidate and the store
  files the extras in `reserve`, so a seeded item found only in reserve does not count here; it
  is listed under `reserve_hits` and still counts in `recall`. Rows without `budget_scope`
  (written before 2026-10-31) counted every survivor, reserve included: do not compare them with ranked-band
  rows. **The cut (`budget_scope: cut`, from 2026-11-25).** A one-lens scan gets every free run
  slot, so the store ranks every survivor and a `ranked` row cannot fall below found / budget
  (every ranked row from 2026-10-30 to 2026-11-24 reads 1.0). lens-eval now applies the budget
  in the scorer: the survivors in the store's order (score, confidence, evidence count, fp) are
  ranked up to the budget, the rest are reserve. On that order the row adds `ndcg_at_budget`
  (gains priority 1 = 3, 2 = 2, 3 = 1, anything else 0, a repeat card on one item 0),
  `p1_worst_rank` (the worst position of a priority-1 item's best card; absent when one was
  missed) and `impact_err` (mean gap between a found item's card `impact` and the item's
  `expected_impact` in `_expected.json`). Never compare `cut` rows with `ranked` or `all` rows.
  Each scored run saves its `show` outputs beside the evals file
  (`lens-eval-captures/<ts>-<lens>.json`, named in the row's `capture`):
  `node tools/lens-eval.mjs --rescore <capture> [--per-run n]` re-scores it at $0, so a scorer,
  budget or fixture-label change is measured on every captured run without a new scan.
  Read the number with
  `priority1_found` of `priority1_total` (a lens that fills its budget with minor findings
  scores well on recall and badly here) and `focus_found` of `focus_total` (whether the team's
  focus moved the choice). `recall` is seeded items found over all seeded items; with more
  findings than the budget it cannot reach 1 and is kept for comparison. `precision` is cards
  on a seeded item over cards that survived `verify`; a card on nothing expected counts
  against it and is listed under `unmatched` so you can judge it by hand. `decoy_hits` is
  cards on a decoy and `direction_violations` cards on an item the direction excludes; both
  should be 0 and both count against precision. `artifacts_valid` of `artifacts_total` is how
  many supporting views pass validation, and `verify_dropped` is how many cards `verify`
  removed. A value that was not measured is left out, never 0: no `precision` when nothing was
  emitted, no `recall_at_budget` when the pack names no budget. Rows from before
  `fixture_version` 2 lack the budget signals and were measured on an easier fixture; compare
  a pack only with rows of the same `fixture_version`. Version 4 (2026-11-05) writes the gather commands' blind spots into the fixture: a camelCase live key and an
  UPPER_SNAKE test key, template-literal SQL, a dev-only advisory in a nested lockfile, and a stale example in a
  root `openapi.yaml`. Version 5 (2026-11-25) adds `expected_impact` to every in-scope seeded item (the value its pack's Impact table gives the planted evidence), read by `impact_err`.
- **What the fixture does not prove.** The fixture tests the pack's mechanics on findings its
  author planted. Precision that matters is measured on a real repository: hand-verify a
  sample of 10 cards (or all, if fewer) and count the true ones.
- **Record it.** The pack's changelog entry for the new version states both: the fixture
  score and the hand-verified precision, each with its `n` and date, for example
  `0.2.0 - direction, artifacts; fixture v2 recall@4 4/4, priority-1 3/3, 0 decoys, 0 direction
  violations (2026-11-02); precision 8/10 on acme-shop (2026-11-03)`. If `recall_at_budget` or
  `priority1_found` falls, or a decoy or excluded item is hit, explain why in that changelog
  entry before the pack ships.
