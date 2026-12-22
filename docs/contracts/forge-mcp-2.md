# Forge MCP contract, version 2 (`forge-mcp-2`)

This is the seam between the Dowser local skill and the Dowser Forge app (`forge/`). The Forge app
implements these thirteen tools on its `rovo:mcp` server (the original six plus `dowser_reflect_sync`,
`dowser_direction_get`, `dowser_memory_pull`, the three work-queue tools and `dowser_verdicts_record`, added without a version change). `tools/mock-forge-mcp.mjs` implements the same tools locally, so the skill can be
tested without a Jira site.

**What changed from `forge-mcp-1`.** Version 1 was never deployed, so version 2 replaces it rather than
being served alongside it:

- A Forge `rovo:mcp` tool accepts only scalar inputs (`string`, `integer`, `number`, `boolean`). The push
  therefore takes `proposals_json`, a JSON string, in place of the `proposals` array.
- A push no longer creates a Jira issue. It files the proposal in the Dowser inbox. `external_ref` is the
  inbox item (`DW-12`), and the Jira issue appears only when a person accepts: the `accepted` verdict carries
  `issue_ref` and `issue_url`.
- The push gains `repo_url` and `head_sha`, so the inbox can link code evidence to the exact revision.
- A sixth tool, `dowser_areas_push`, sends per-directory churn and author counts for the opportunity map.

**Who calls what (D11).** The agent calls the tools. The harness (Claude Code or Codex CLI) owns the MCP
connection and its auth. The Dowser scripts never open a connection. They build the push payload (`outbox`)
and ingest what the tools return (`ingest-push`, `ingest-verdicts`, `ingest-sources`). The agent saves each
response verbatim to a work file and passes it with `--file`.

**Auth assumption.** The harness manages OAuth for the Forge app's `rovo:mcp` server: the person signs in
once, and the harness attaches the token to every call. Dowser holds no credentials. The server URL is
`https://mcp.atlassian.com/forge/<appId>`. Access from external clients (Claude Code, Codex CLI) is an
Atlassian early-access feature, and a site admin must enable it for the app (Admin > Apps > Sites >
Connected apps). It is unproven until the first smoke test; if it fails, the same tools still serve the
Rovo agent inside Jira, and the mock keeps the skill testable. The skill treats a missing tool as
**unconnected**, not as an error.

**Who decides.** Every tool runs as the signed-in person. Forge takes the caller from the invocation
context (`context.accountId`), never from an argument. The one verdict a person did not make is a delegate's
(`dowser_verdicts_record`, decided by `delegate:temper`): it runs as the signed-in account too, with that
account's permissions, and only while a person has switched on delegated triage for the inbox in Dowser Settings.

## Conventions

- **Transport.** MCP over the harness's transport, with tool names exactly as below. A harness may add a
  server prefix (`mcp__dowser__dowser_proposals_push`), so the skill matches on the name's ending.
- **Results.** A tool returns one JSON object. It is sent as `structuredContent` and also as a single `text`
  content item that holds the same JSON. The agent saves that JSON verbatim. The ingest commands also accept a
  saved MCP result envelope (`{content: [{type: "text", text}]}` or `{structuredContent}`) and unwrap it.
- **Absent values: omit the key.** `null` is never sent, and `0` is never sent for something unmeasured. This
  holds in both directions.
- **Timestamps** are ISO 8601 UTC strings (`2026-10-27T10:00:00.000Z`).
- **`project_key`** is the key Dowser derives from the repo's `origin` URL (`github-com-Acme-Shop`; see
  `docs/data-model.md`). The agent takes it from the `init` output. Forge keeps one inbox per
  `project_key` and creates it on the first push. **`dowser-sample` is reserved** for the app's sample inbox
  (a bundled scan of Dowser's own repository, loaded from the Jira inbox): `dowser_proposals_push`,
  `dowser_areas_push`, `dowser_reflect_sync`, `dowser_direction_get` and `dowser_verdicts_record` with that key answer `bad-input`
  "dowser-sample is reserved for the sample inbox", before any access check. No key the skill derives can
  equal it.
- **`fp`** is the 16-hex fingerprint of a proposal. It is the identity of a proposal across both sides.
- **`external_ref`** is the Dowser inbox item (`DW-12`, unique per installation). **`external_url`** is a
  link to that item in the inbox.
- **`issue_ref`** is the Jira issue key (`SHOP-123`) created when the item was accepted. **`issue_url`**
  is a link to it. Both appear only on an `accepted` verdict.
- **JSON-string inputs.** An input whose name ends in `_json` is a string holding JSON. Forge parses it
  and answers `bad-input` when it does not parse or has the wrong shape. Its parsed size is capped at
  4 MB.

## Errors

A failure the caller can act on is a tool result whose JSON is:

```json
{"error": "<code>", "message": "<one sentence for a person>"}
```

The `error` key is the signal. The MCP result's `isError` flag is not: the mock and the local server set it, and the
Forge app does not (one live failing call answered without it; the gateway's own behaviour is not documented here).

| `error` | meaning |
|---|---|
| `bad-input` | arguments are missing or have the wrong shape |
| `bad-cursor` | the `cursor` was not issued by this server, or it expired. Pull again without `cursor`; re-ingesting is idempotent |
| `unknown-project` | Forge has no inbox for `project_key` |
| `unauthorized` | the token is missing, expired or lacks scope: the harness signs in again. Or (the scan source tools, which read as the person) the person has not granted Dowser access to read on their behalf; signing in does not create that grant, so the message says to open Dowser in Jira once and allow access |
| `forbidden` | signed in, but this account may not open the inbox for `project_key` (see "Inbox access"), or may not make that change in Jira, or (`dowser_verdicts_record`) the inbox has no delegated triage that holds today. Not retried; the message says what would allow it. Additive (2026-10-30) |
| `unavailable` | Jira, Confluence or TWG did not answer. Retry on the next run, not in a loop |

### Inbox access

An inbox follows Jira's own permissions; there is no Dowser user list, and `project_key` is a name, never a
secret.

- An inbox with a Jira project set in Dowser settings is open to every account that may **browse** that
  project.
- An inbox without one is open to its **creator**, the account whose first push (proposals or areas) created
  it, until a project is set. Setting one needs Browse and Create issues there.
- The **sample inbox** (`dowser-sample`) is open to every account that can use the app: it is a scan of a public
  repository, and everyone on a site may try it. Accept and merge from it still need the caller's own Jira
  permission; removing it stays with the person who loaded it and Jira admins.
- A **Jira admin** may open every inbox.

Every tool that names a `project_key` checks this as the calling account, and so do the inbox, the panel, the
byline and the Rovo agent. A push to a key that has no inbox yet creates it for the caller. Accept and merge
write to Jira as the app, but only after checking that the caller holds Create issues (accept) or Add comments
(merge into an issue) there. Anything else answers `forbidden`.

A tool that names an item by `ref` (a DW ref or an fp) answers the same `forbidden` for an item the caller may not
open and for one that does not exist, and the message names neither the inbox nor its Jira project: a closed inbox
reveals nothing, not even that it holds the item. An fp is looked up among the inboxes the caller may open only.

A protocol fault (unknown method, malformed JSON-RPC) is a JSON-RPC `error`, not a tool result. When any tool
errors, the skill says so in plain words and continues **unconnected**. A failed `dowser_verdicts_pull` also
disables the push for that run (a half-synced memory must not push). `unknown-project` from a read tool before any
push is not such a failure: there is no inbox yet and nothing to half-sync, so a first connected scan goes on connected
and its push creates the inbox. Any other pull error disables the push.

## Read tools (sources)

The agent calls these during a lens pass and then runs
`ingest-sources --run <run_id> --type ticket|page|goal --file <saved response>`. That caches the items in
`sources_cache` and prints `{run_id, type, cached, refs: [{type, ref, url, title}]}`. The agent cites only
those refs, as evidence `{type, ref, url}`. An item without `ref` is skipped and reported (exit 1).

### `dowser_sources_tickets`

Input:

```json
{"query": "export OR csv", "since": "2026-09-01T00:00:00Z", "limit": 50}
```

| field | type | rule |
|---|---|---|
| `query` | string | required. Free text; `OR` between terms means any of them |
| `since` | string | optional ISO timestamp. Only tickets created at or after it |
| `limit` | integer | required, at least 1. Forge may cap it (50 recommended) |

Output: `{items: [{ref, title, url, body, created_at?, labels?, components?}]}`

| field | type | rule |
|---|---|---|
| `ref` | string | the Jira key (`SUP-1`) |
| `title` | string | the summary |
| `url` | string | link to the issue |
| `body` | string | the description as plain text, trimmed by Forge to a sensible length |
| `created_at` | string | optional ISO timestamp. Omitted when Jira gives no valid creation date |
| `labels` | string[] | optional. Omitted when the issue has none |
| `components` | string[] | optional, the component names. Omitted when the issue has none |

An absent list is an omitted key, never `[]`. The skill's `ingest-sources` returns `components`, `labels` and
`created_at` in its `refs[]` rows so the agent can group tickets into a demand table; it caches only `ref`,
`title`, `url` and `body`.

### `dowser_sources_pages`

Input: `{query, space?}`. `query` is required free text. `space` is an optional Confluence space key.

Output: `{items: [{ref, title, url, body, updated_at}]}`. `ref` is the page id, `body` is the page as plain
text, and `updated_at` is the last edit time.

### `dowser_sources_goals`

Input: `{}`.

Output: `{items: [{ref, title, url, body, status?}]}`. These are the team's goals (TWG). `status` is `archived`
for an archived goal and is omitted otherwise: TWG's `AtlassianGoal` lists no state field. A state TWG adds later is passed on
as it names it (`at-risk`).

### `dowser_direction_get`

The eighth tool, additive to `forge-mcp-2`. A team steers each lens from Forge Settings, per inbox: what the
lens should focus on, what it should leave out, notes on the team's intent and, for Doc drift, which
Confluence spaces to search. The agent calls this once after `run start`, saves the response and runs
`ingest-direction --run <run_id> --file <saved response>`. That caches each lens's direction on the run, and
`context --run <run_id> --lens <lens>` then carries it as `direction`.

Input: `{project_key, lens?}`.

| field | type | rule |
|---|---|---|
| `project_key` | string | required. The inbox must exist (a push creates it), else `unknown-project`; the caller must be able to open it, else `forbidden` |
| `lens` | string | optional. One lens id, or `all` (the default) for every lens. When a transport gives no tool name, a call with `lens` is routed here by its shape (a bare `project_key` is a pull), so send `"all"` rather than omitting it |

Output:

```json
{"lenses": {"opportunity": {"focus": ["checkout", "exports"], "exclude": ["admin pages"], "notes": "Q4 is about retention."},
  "doc-drift": {"spaces": ["DOCS", "ENG"]}}}
```

| field | type | rule |
|---|---|---|
| `lenses` | object | one entry per lens that has a direction. A lens with nothing set is omitted, and `{}` means no direction at all |
| `lenses.<lens>.focus` | string[] | optional, at most 10 items, each one line of at most 120 characters. Topics the lens looks at first |
| `lenses.<lens>.exclude` | string[] | optional, at most 10 items, each one line of at most 120 characters. Topics the lens does not propose |
| `lenses.<lens>.notes` | string | optional, at most 2000 characters. The team's intent in their words |
| `lenses.<lens>.spaces` | string[] | optional, `doc-drift` only, at most 10 Confluence space keys (`^[A-Za-z0-9_~-]+$`). The agent passes each as `space` to `dowser_sources_pages` |

Each key is omitted when it is not set; an empty list is never sent. A direction is read-only over MCP: only
a person changes it, in Settings. A local `--focus` still applies on top of it for one run.

## `dowser_proposals_push`

The agent runs `outbox --run <run_id>`, calls this tool with that output **exactly as printed**, saves the
response, and runs `ingest-push --file <saved response>`.

Input:

```json
{"project_key": "github-com-Acme-Shop", "run_id": "r-20261027100000-ab12",
 "repo_url": "https://github.com/Acme/Shop", "head_sha": "3f2c...", "proposals_json": "[{...}]"}
```

| field | type | rule |
|---|---|---|
| `project_key` | string | required. 1-191 letters, digits or hyphens, starting with a letter or digit (`^[A-Za-z0-9][A-Za-z0-9-]{0,190}$`, the shape the skill derives), else `bad-input` |
| `run_id` | string | required. The Dowser run that pushed. Forge records it per push |
| `proposals_json` | string | required. A JSON array; each element a full `dowser-proposal/2` record (`skill/schema/dowser-proposal-2.schema.json`; a `dowser-proposal/1` record, which lacks the scan-finding/1 fields, is still accepted): identity, card, every evidence item, sizing, risk, the optional `artifacts` (supporting views), the optional scan-finding/1 fields (`impact`, `impact_why`, `risk`, `category`, `score`, `score_parts`, `band`, `mvp`, `mvp_rule`, `mvp_why`, `predicted_verdict`, `predicted_why`, `predicted_by`, `pretriaged_by`; `docs/contracts/scan-finding-1.md`), provenance and triage fields, with `status` `verified` (a first push) or `pushed` (a re-push after evidence grew). At most 50 records. Each record is held to the field caps below; a record over a cap is `refused` with a `why` naming the field |
| `repo_url` | string | optional. The repo's web URL, credentials stripped (`https://github.com/Acme/Shop`): an absolute `https://` URL, or `http://` for a repo whose `origin` is an `http://` remote. Any other scheme, a URL with credentials, or one over 2000 chars is `bad-input`. Omitted when the repo has no `origin` |
| `lens_kinds_json` | string | optional, additive (2026-10-31). A JSON object `{"<lens>": ["<kind>", ...]}` for every lens pack (the skill's `outbox --kinds`). When present, each record's `kind` must be one of its lens's kinds and its lens must be declared, else that record is `refused` with a `why` naming lens and kind; a map that is not such an object is `bad-input` and nothing is filed. When absent, kinds are not checked (a 0.2.0 skill still pushes) |
| `head_sha` | string | optional. The commit the run scanned. Forge links `code`/`doc` evidence to `<repo_url>/blob/<head_sha>/<path>#L<line>` (GitHub) or `<repo_url>/src/<head_sha>/<path>#lines-<line>` (Bitbucket), and shows the plain ref for any other host |

Output: `{results: [{fp, result, external_ref?, external_url?, why?}]}`, one per input proposal, in input order.

| `result` | meaning | `external_ref` / `external_url` | `why` |
|---|---|---|---|
| `created` | a new inbox item was filed | required | omitted |
| `updated` | an item for `(project_key, fp)` already existed. Its card was refreshed and its evidence united | required (the existing item) | omitted |
| `merged-existing` | a person already merged this fp into another item in the inbox; no item was made | required (that surviving item) | optional |
| `refused` | not accepted (invalid record, quota, policy) | omitted | required, one sentence |

**Field caps.** Forge checks each record with the skill's own validator (`validateCandidate`,
`FIELD_LIMITS` in `skill/scripts/lib/model.mjs`, mirrored as `maxLength`/`maxItems` in the schema), so the
skill refuses an oversize card at `propose` before it is ever pushed. Strings count characters:

| field | cap |
|---|---|
| `kind` | 64 |
| `topic` | 160 |
| `anchors` | 12 items, each at most 300 |
| `title` | 80, one line |
| `rationale` | 2000 |
| `body` | 12000 |
| `confidence_why` | 1000 |
| `evidence` | 100 items (a record carries all its accumulated evidence) |
| `evidence[].ref` | 500 |
| `evidence[].quote` | 2000 |
| `evidence[].url` | 2000, and an absolute `https://` URL: any other scheme is refused |
| `doc_impact`, `effort.basis` | 20 items, each at most 300 |
| `artifacts[].refs` | 100 items (the view caps are in `skill/references/cards.md`) |
| `impact_why`, `mvp_why` | 200, one line |
| `predicted_why` | 300 |
| `predicted_by` | 200, one line |
| `impact`, `risk`, `effort.score` | integers 1-10 |
| `score` | a number above 0, at most 100; `score_parts` only with `score`, all five keys |
| each `provenance` string | 200 |

**scan-finding/1 on the inbox side.** Forge stores the record as pushed and never recomputes a score. It copies
`score`, `band`, `mvp` and `pretriaged_by` to sortable columns (Forge SQL migrations v019-v022) on every push.
Inside a push group the inbox orders each lens's MVP first, then ranked before reserve, then `score` descending
with unscored cards after every scored one, then the older confidence / evidence count / first seen order; a
record without these fields (a /1 record) keeps the old order among its peers. The Custom UI's `inbox.list` takes
`pretriaged: true` to list only the cards the skill's L1 trust gate marked `pretriaged_by: machine:dowser`. The
mark changes nothing about a decision: every such card is still accepted, rejected or snoozed by a person.

**Idempotency.** Push is idempotent on `(project_key, fp)`. A re-push never creates a second item: it
updates the card of the existing one, unites its evidence and returns `updated`. Evidence on the Forge side
is a union by evidence key (the same key rule as `docs/data-model.md`), never a replacement that loses rows.

**Quoted lines (`quotes=omit`).** The skill quotes every `code`/`doc` line it proposes, and `verify` re-checks
each quote against the file. By default the quote travels with the record, and the inbox and the Jira issue
show it. A team that must not send source lines to Jira sets `prefs set quotes=omit`: `outbox` then sends each
`code`/`doc` evidence item with `quote_sha` (the first 16 hex of sha256 of the whitespace-normalised quote) in
place of `quote`; `type`, `ref` and `url` stay. The local store keeps the quote, so `verify` and ask-why are
unchanged. Forge accepts a `code`/`doc` item with `quote` or `quote_sha` (never neither) and shows the ref and
its link. Its evidence key is the path plus `#sha:<quote_sha>`, so it stays stable across line shifts and two
withheld quotes in one file stay two items. A quoted and a withheld copy of the same line have different keys:
switching a team between modes gives its already-pushed items new evidence keys once, which reads as one
evidence-grew push (an `updated`, and a snoozed item reopens). That one-time growth is expected.

**Done roles (`role`, additive, 2026-11-25).** A `code`/`doc` evidence item may carry `role`: `change` (the line
must be gone when the work is done) or `keep` (the line must still be there: a plug-in place, the code a doc must
match). Any other value, or `role` on another type, is `bad-input` for that record. It is not part of the evidence
key. Forge keeps the newest push's roles per evidence key (in the stored record, not on the append-only evidence
row), so a corrected role replaces the old one; the card returns each item with its `role`, omitted when it has none.

**Reopening.** When an `updated` push grew the evidence of an item a person snoozed, the item returns to the
inbox as reopened. So does a dated snooze whose day has come when the skill wakes it and pushes it again, even
with no new evidence (Forge does not reopen it on the date by itself). A rejected item returns only under the store's resurfacing rule (a new evidence type and
at least twice the evidence it had when rejected). An accepted or merged item only gains evidence. A reopen
writes no verdict; the item is simply open again.

**What `ingest-push` does locally.**

| `result` | local effect | outcome printed |
|---|---|---|
| `created`, `updated` | `external_ref`/`external_url` recorded. A `verified` item moves to `pushed` (CAS, decider `skill:dowser-sync`). A `pushed` item stays pushed | `pushed` or `updated` |
| `merged-existing` | if a local item already owns that `external_ref`, the item moves to `merged` with `merged_into` = that local fp | `merged` |
| `merged-existing` | if no local item owns it, the item is linked to that inbox item (`external_ref` set) and moves to `pushed`, so its verdicts arrive normally | `linked` |
| `refused` | status unchanged | `refused` with `why` |

An unknown `fp`, a malformed result, a ref that already belongs to another local item, or an item whose local
status is no longer `verified`/`pushed` is reported (`unknown`, `invalid`, `conflict`) and never forced.
Exit 0 when every result applied, 1 when any was refused, unknown, invalid or in conflict. Refused items stay
`verified` and go out on the next run's push. A run's outbox does not send again what Forge refused in that run
(sync_state `refused:<run_id>`), so a page of refused cards cannot repeat forever and the pass ends.

**What goes into the outbox.** Every `verified` item that was not pushed yet, plus every `pushed` item whose
evidence grew since its last push. Only evidence `verify` has checked goes out: a row a re-propose added to a
`verified` or `pushed` item waits until the next `verify` finds it, and one it does not find is held back for good. Pushed evidence is tracked in `sync_state` (`push_seq:<fp>` = the fp's
highest evidence id at its last push; `outbox` snapshots the ids it sent in `outbox:last`, and `ingest-push`
records those). Rejected, snoozed, merged, dropped and candidate items are never pushed.

## `dowser_verdicts_pull`

The agent calls it before every connected scan, saves the response, and runs
`ingest-verdicts --file <saved response>`.

Input: `{project_key, cursor?}`. `cursor` is the `verdicts_cursor` from the `init` output; omit it when
`init` printed none (the first pull returns every verdict).

Output:

```json
{"verdicts": [{"fp": "...", "status": "rejected", "reason": "already-known", "note": "tracked as SEC-12",
  "decided_by": "forge:712020:7d1c", "decided_at": "2026-10-27T10:00:00.000Z", "external_ref": "DW-1"},
  {"fp": "...", "status": "accepted", "decided_by": "forge:712020:7d1c", "decided_at": "2026-10-27T10:05:00.000Z",
  "external_ref": "DW-2", "issue_ref": "SHOP-41", "issue_url": "https://acme.atlassian.net/browse/SHOP-41"}],
 "cursor": "17"}
```

| field | type | rule |
|---|---|---|
| `verdicts[].fp` | string | required |
| `verdicts[].status` | string | required: `accepted`, `rejected`, `merged` or `snoozed` |
| `verdicts[].reason` | string | required for `rejected`: `false-positive`, `already-known`, `not-our-direction`, `not-worth-it`, `wrong-size` or `other`. Omitted otherwise |
| `verdicts[].note` | string | optional. Required when `reason` is `other` |
| `verdicts[].merged_into` | string | required for `merged`: the fp of the surviving proposal, or the Jira key of an existing issue the evidence was folded into. Omitted otherwise |
| `verdicts[].decided_by` | string | required: `forge:<accountId>` for a person's verdict, `delegate:temper` for a delegate's (`dowser_verdicts_record`). The name is `[A-Za-z0-9._@:-]+`, so a raw Atlassian account id (`712020:uuid`) passes unchanged |
| `verdicts[].decided_at` | string | required ISO timestamp of the decision in Jira. Unique per fp per decision |
| `verdicts[].external_ref` | string | required: the inbox item (`DW-12`) |
| `verdicts[].issue_ref` | string | required for `accepted`: the Jira issue the accept created or updated. Omitted otherwise |
| `verdicts[].issue_url` | string | required for `accepted`: a link to that issue. Omitted otherwise |
| `verdicts[].snooze_until` | string | optional, only on `snoozed`: the day (`YYYY-MM-DD`) the person chose for the item to come back. Omitted when the snooze has no date |
| `cursor` | string | required. Opaque. Pass it back on the next pull. Returned even when `verdicts` is empty |

A verdict is recorded only after it has landed: an accept that could not create its Jira issue writes no
verdict, and the item stays open in the inbox. Verdicts made through the Rovo agent arrive the same way; the
decider is the person who asked the agent. A delegate's verdicts (`dowser_verdicts_record`) arrive the same way
too, with `decided_by` `delegate:temper`.

Verdicts are returned oldest first. A verdict appears once per decision; a changed decision is a new verdict
with a new `decided_at`.

**What `ingest-verdicts` does locally.** Each verdict goes through the store's compare-and-set `move` with
`by` = `decided_by`. The card's `decided_at` becomes the Jira one. It is idempotent per `(fp, decided_at)`:
re-ingesting the same file is a no-op (`already-applied`). A verdict that matches the local status already
is `in-sync`. An unknown `fp` (`unknown`), a malformed verdict (`invalid`) or a transition the local status
does not allow (`conflict`, with the `current` status) is reported and never forced; for example
`verified -> accepted` needs a `human:` decider, so a `forge:` acceptance of an item that is still `verified`
locally is a conflict. A `delegate:` verdict may move a `pushed` item like a `forge:` one; it never moves a
`verified` one, and it never counts toward trust (the skill's ladder stays human-earned), while the memory
still learns from it. An `accepted` verdict also records `issue_ref` and `issue_url` on the local item.
A `conflict` or an `unknown` verdict is kept (sync_state `pending_verdict:<fp>@<decided_at>`), because no later pull
repeats it: it is retried oldest first at the start of each `ingest-verdicts` and at the end of each `ingest-push`, the
output lists it under `pending` until it lands (a landed retry is under `retried`), and a newer verdict of the same `fp`
that applies drops it. Exit 0 when every verdict is `applied`, `already-applied` or `in-sync`, and also `unknown` on a
fresh store (no proposal yet, with `fresh_store: true`; those are not kept). Exit 1 otherwise, for a verdict first seen
in this ingest: one still pending is listed, not a new failure. The `cursor` is stored in
`sync_state` key `verdicts_cursor`, and `init` prints it as `verdicts_cursor`.

## `dowser_areas_push`

The opportunity map joins proposals to how the code around them changes. After the push, the agent runs
`areas --run <run_id>`, calls this tool with that output exactly as printed, and needs no ingest step.

Input: `{project_key, run_id, areas_json}`.

| field | type | rule |
|---|---|---|
| `project_key` | string | required |
| `run_id` | string | required |
| `areas_json` | string | required. A JSON array of at most 200 `{path, files, churn_90d, authors_90d, last_change?}` |
| `areas_json[].path` | string | a repo-relative directory, at most two levels deep, forward slashes, no trailing slash (`src/checkout`) |
| `areas_json[].files` | integer | tracked files under the path, at least 1 |
| `areas_json[].churn_90d` | integer | commits touching the path in the 90 days before `head_sha` |
| `areas_json[].authors_90d` | integer | distinct author emails in those commits. Omitted when `churn_90d` is 0, since it was not measured |
| `areas_json[].last_change` | string | ISO timestamp of the newest commit touching the path. Omitted when there is none |

Output: `{stored}`, the number of areas kept. The set replaces the project's previous areas whole.

## `dowser_reflect_sync`

The seventh tool, additive to `forge-mcp-2`. The skill learns rules from what people reject ("do not
propose `csv` items for the opportunity lens again") and offers them for a person to accept or decline.
Forge is where the person decides. This tool is one idempotent round trip: the skill pushes its `offered`
rules and reads back every rule decided in Forge and the recorded outcomes of accepted items.

Input: `{project_key, rules_json?, trust_json?, outcomes_since?, deliveries_json?, decided_json?, retired_json?, fates_since?}`.

| field | type | rule |
|---|---|---|
| `project_key` | string | required. The inbox must exist (a push creates it), else `unknown-project`; the caller must be able to open it, else `forbidden` |
| `rules_json` | string | optional. A JSON array of at most 50 offered rules. Send `"[]"` to only read (the skill's `reflect export` always does). When a transport gives no tool name, a call with `rules_json` is routed here by its shape and one without it is a verdict pull, so send `"[]"` rather than omitting it |
| `rules_json[].id` | string | required, 1-64 characters of letters, digits and `. _ : -`. Unique per `project_key` |
| `rules_json[].lens` | string | required: `opportunity`, `ux-friction`, `doc-drift` or `security-cra` |
| `rules_json[].text` | string | required, 1-2000 characters. The draft wording |
| `rules_json[].titles` | string[] | optional, at most 10, the titles of the rejected items behind the rule. Omitted when there are none |
| `rules_json[].kind` | string | optional: `exclude` (do not propose), `later` (hold until a date, then it expires on its own) or `focus` (look for more). Absent is `exclude`: every rule before kinds was one. Stored in `rules.kind` (migration v051). Additive |
| `rules_json[].until` | string | optional, `YYYY-MM-DD`, only with `kind: later`: the day the rule stops holding. Stored in `rules.until_date` (migration v052). Additive |
| `rules_json[].match` | object | optional `{lens, tokens}`: the cards the rule holds at the skill's `propose` (every token among a card's topic tokens). `lens` must be the rule's; 1-10 tokens. Stored in `rules.match_json` (migration v053) and returned with the rule, so a store hydrated from the inbox binds it too. Additive |
| `rules_json[].offered_at` | string | required ISO timestamp |
| `trust_json` | string | optional. A JSON object `{slices, events}`: the skill store's per-slice trust (`reflect export`, from `skill/scripts/lib/trust.mjs`), at most 200 slices and the newest 50 events. Forge stores it whole per inbox (table `trust`, migration v023) and shows it in the Learning tab; it never computes or acts on a level itself. Omitted (or empty) leaves the stored one. Malformed is `bad-input` |
| `trust_json.slices[]` | object | `{slice, level, ceiling, start, n, agreement?, changed_at?, reason?}`: `slice` `<category>\|<lens>\|<risk_class>\|<size>` (at most 200 chars), levels 0-3 (Dowser's ceiling is 1), `n` >= 0 decisions in the current window, `agreement` 0-1 (omitted when n is 0) |
| `deliveries_json` | string | optional. A JSON array of at most 500 `{fp, state, found, total, checked_at, commits?}`: the skill's newest re-check (`delivery`) of each accepted card, `state` `present` (every quoted code/doc line still at the scanned commit), `partly` or `resolved` (none left), `found` <= `total` >= 1, `commits` the number of commits that named its issue. An fp the inbox does not hold is skipped; since 2026-11-25 (inbox C3) an entry may name any card of the inbox, decided or not. Optional per entry, additive: `gone`, an array of at most 100 evidence keys (the shared `evidenceKey(e).key` of a `code`/`doc` item: path, a newline, the whitespace-squashed quote, or `#sha:<quote_sha>`) whose quoted line the re-check no longer found; a key whose item has the done role `keep` is never stored as gone. `head_sha`, the commit the re-check read (7-64 lowercase hex). Malformed is `bad-input` and stores nothing. Forge shows it in the Learning tab (`still_in_code` when Jira says Done and the state is `present`), and on every card: `code_found` / `code_total` / `code_at` / `code_sha?`, with `gone: true` on each evidence item in `gone`. Additive |
| `outcomes_since` | string | optional ISO timestamp, the newest `recorded_at` the caller holds (`reflect export` sends it). With it, `outcomes` are the OLDEST 200 recorded at or after it, oldest first, and `outcomes_more: true` says more follow: call again with the new newest. The boundary outcome comes back again; the skill counts it as seen. Not an ISO time is `bad-input`. Additive, so still forge-mcp-2 |
| `trust_json.events[]` | object | `{slice, from, to, reason, agreement?, n, item_id?, at}`: one level change; `item_id` is the fp that caused it (16 hex), `at` an ISO timestamp |
| `trust_json.slices[].precision`, `explicit`, `coverage` | number | optional, additive (skill S1): the window's accept precision 0-1 (predicted accepts kept or accepted), its explicit signals (>= 0), and the share of decided items that carried a prediction 0-1. Kept as sent |
| `trust_json.known_work` | object | optional, additive (skill S2): per lens `{emitted, suppressed, near_held, judged_same, judged_distinct, unjudged}`, counts >= 0: the share of the skill's output that was known work. Kept as sent |
| `decided_json` | string | optional, additive (skill C2, sent only when the runner set `share_decisions=on`). A JSON array of at most 50 records the runner rejected, snoozed or merged on their machine before the card was ever pushed: the dowser-proposal record (quotes withheld as `quote_sha` under `quotes=omit`) with `status` `rejected`, `snoozed` or `merged`, `reason?`, `note?`, `merged_into?` (required with merged), `snooze_until?` (YYYY-MM-DD, snoozed only), `decided_by` (`<kind>:<name>`), `decided_at` (ISO). Never an accept. Each new fp is filed as ONE proposals row already decided (never open, no Jira issue, `decided_before_push = 1`, migration v054; verdict `via: local`) with its evidence and one verdict row, so the verdict pull carries it. An fp the inbox holds is never overwritten |
| `retired_json` | string | optional, additive (follow-up 2026-11-25). A JSON array of at most 50 `{id, retired_by, retired_at, note?}`: the rules a person retired on their machine (`rules retire --by human:<name>`) that Forge has not answered yet. Each is ONE compare-and-set `accepted` -> `retired` on `(project_key, id)`, recorded with `decided_by = retired_by` and `decided_at = retired_at`, as a retirement in the Learning tab is. Only a person retires a team's rule: a `retired_by` that is not `human:<name>` (an `agent:` or `delegate:` decider) is `refused` and changes nothing. A retirement Forge made is never sent back. No migration: the rule's existing `state`, `decided_by` and `decided_at` hold it |
| `trust_json.overrules` | object | optional, additive (follow-up 2026-11-25): per accepted rule id, the distinct cards a person kept over its hold (counts >= 1). Kept as sent; `reflect.data` shows the count on each accepted rule and flags `retire: true` at 2 or more (`RETIRE_OVERRULES`, shared `model.mjs`) |

A single invalid rule refuses the whole call with `bad-input` (the message names its index) and stores nothing.

Output:

```json
{"rules": [{"id": "rule-3fa9", "lens": "opportunity", "state": "accepted", "text": "Do not propose csv items",
  "decided_by": "forge:712020:7d1c", "decided_at": "2026-10-27T11:00:00.000Z"}],
 "outcomes": [{"ref": "DW-2", "fp": "...", "rating": "partly", "note": "shipped without the filter",
  "issue_ref": "SHOP-41", "decided_by": "forge:712020:7d1c", "recorded_at": "2026-10-29T08:00:00.000Z"}]}
```

| field | type | rule |
|---|---|---|
| `rules[]` | | every rule a person decided in Forge, oldest decision first. Rules that are still `offered` are not returned |
| `rules[].state` | string | `accepted`, `declined` or `retired` (a person retired an accepted rule; `rule.decide` with `state: retired`, a CAS from `accepted`). The skill applies `retired` only to a rule it holds `accepted`. Additive |
| `rules[].match` | object | the rule's `{lens, tokens}` when the offer carried one. Additive |
| `rules[].kind` | string | `exclude`, `later` or `focus`; a rule offered without a kind answers `exclude`. Additive |
| `rules[].until` | string | only on a `later` rule: its `YYYY-MM-DD`. Additive |
| `rules[].text` | string | the wording on file: the person's edit when they edited it while accepting, else the offered text |
| `rules[].decided_by`, `decided_at` | string | like a verdict: `forge:<accountId>` and an ISO timestamp |
| `outcomes[]` | | without `outcomes_since`, the newest 200 outcomes of the project, newest first; with it, see `outcomes_since`. An outcome is how the person who owns the issue rates an accepted item |
| `outcomes_more` | boolean | only with `outcomes_since`, and only when more outcomes follow this page; omitted otherwise |
| `outcomes[].rating` | string | `right`, `partly` or `wrong` |
| `outcomes[].note` | string | optional. Omitted when the person gave none |
| `outcomes[].ref`, `fp`, `issue_ref` | string | the inbox item, its fingerprint and the Jira issue it created |
| `fates_since` (input) | string | optional ISO timestamp, additive (skill S3): the newest fate `at` the caller holds (`reflect export` sends it). With it, `fates` are the OLDEST 200 at or after it, oldest first, and `fates_more: true` says more follow. Not an ISO time is `bad-input` |
| `fates[]` | object | additive (skill S3), absent when there are none: what became of accepted items in Jira, from the delivery rows, `{ref, fp, fate, status?, at}`: `fate` `abandoned` (the issue closed with a resolution such as Won't Do, Duplicate, Obsolete, or deleted; `status` the Jira status or resolution) or `recurred` (a later push found a delivered card again). Without `fates_since`, the newest 200. The skill stores them append-only, unique (fp, at); they never move a status or trust, and a person's rating outranks them |
| `decided[]` | object | only when `decided_json` was sent: per record `{fp, result, external_ref?, external_url?, current?, why?}`, `result` `filed` (a new decided item), `present` (the inbox already holds it with that status), `conflict` (it holds the fp otherwise, `current` names its status; nothing changed) or `refused` (malformed, `why`). Additive |
| `retired[]` | object | only when `retired_json` was sent: per entry `{id, result, current?, why?}`, `result` `retired` (the CAS moved it), `present` (Forge holds it retired already: a replay, or a teammate retired it first), `conflict` (Forge holds it in another state, `current` `offered`, `declined` or `not-found`; nothing changed) or `refused` (malformed, or not a person's, `why`). The skill marks `retired` and `present`, and a `conflict` on `declined`, as sent; an `offered` or unknown rule goes again, since a person may still accept it in Forge. Additive |

**Idempotency and precedence.** Rules upsert by `(project_key, id)`. A rule that is still offered has its
`lens`, `kind`, `text`, `titles`, `until` and `offered_at` refreshed by a later push. A rule a person has decided in Forge
is **never reverted** by a push, and its decided text is never overwritten: the Forge decision wins.
Repeating a call changes nothing. The skill applies the returned decisions the way it applies verdicts
(accepted rule: the lens prompt carries it; declined: it is never offered again).

**Notes on every decision.** `Verdict.note` was already optional. Forge now also accepts a note when a
person **accepts** or **snoozes** an item (in the inbox and through the Rovo agent), and it arrives in the
verdict like a reject note. A note is at most 2000 characters on every decision.

## `dowser_memory_pull`

The inbox as the team's memory of record. A skill store is per machine, so a teammate's first run, a reinstall or
a CI runner starts with no decisions and would re-propose what the team already decided. This tool pages the
inbox's **decided** items, oldest item first; the skill's `hydrate` stores them as decided cards. Read-only.

Input: `{project_key, after}`.

| field | type | rule |
|---|---|---|
| `project_key` | string | required. The inbox must exist, else `unknown-project`; the caller must be able to open it, else `forbidden` |
| `after` | string | required. `"0"` for the first page, then the `cursor` of the previous page. Anything this server did not issue is `bad-cursor`. Required (not optional) so a transport that gives no tool name can route the call by its shape |

Output:

| field | type | rule |
|---|---|---|
| `items[]` | object | at most 50 decided items (`accepted`, `rejected`, `snoozed`, `merged`; never `open`). Each is the dowser-proposal record as it was pushed (its `evidence` as `{type, ref, quote?, url?}`), without the pushed `status`, plus the decision: `fp`, `external_ref`, `status`, `reason?`, `note?`, `merged_into?` (an fp, or a Jira key for a merge into an issue), `decided_by`, `decided_at`, `issue_ref?`, `issue_url?`, `snooze_until?` |
| `cursor` | string | pass it as `after` for the next page |
| `more` | boolean | only when another page follows; omitted otherwise |
| `fps` (input) | string | optional, additive (skill C2): a comma-separated list of 1-50 fingerprints. The answer is exactly those cards that are decided in the inbox (an open or unknown fp is left out), in inbox order, with `cursor` echoing `after` and no `rules`. A returning runner pulls the cards of verdicts it never held this way, then hydrates them |
| `rules[]` | object | first page only (`after: "0"`): the rules decided in Forge, `{id, lens, kind, state, text, until?, match?, offered_at, decided_by?, decided_at?}`, `state` `accepted`, `declined` or `retired`, `kind` as in `dowser_reflect_sync` (additive) |

The skill checks every item before storing it (the fingerprint must match the record) and leaves an fp it already
holds alone: local memory wins.

## The work queue: `dowser_work_list`, `dowser_work_get`, `dowser_work_report`

A person's Accept makes an item **work**. These tools let any coding agent connected to the server pick that work
up and report on it (the skill's build mode, `SKILL.md` section 12). Only accepted items are work: an open,
rejected, snoozed or merged item is `bad-input`. The inbox access rule applies to every call.

`dowser_work_list` - input `{project_key, queue}`, `queue` `open` (leaves out items Jira reports delivered or
abandoned, from issue events) or `all`; anything else is `bad-input`. Output `{items, more?}`: at most 50, oldest
decision first, each `{ref, fp, title, lens, score?, issue_ref, issue_url, decided_at, delivery?, code_state?,
work_status?}` (`work_status` = the newest report).

`dowser_work_get` - input `{ref}` (inbox ref or fp). Output `{card, issue_ref, issue_url, done_when?}`: `card` as
the inbox shows it (body, evidence with links to the scanned commit); `done_when` one line per quoted `code`/`doc`
evidence, `<ref> no longer contains: <quote>` for items with role `change` or no role, then `<ref> still contains:
<quote>` for items with role `keep` - what the skill's `delivery` re-check verifies on the next scan.

`dowser_work_report` - input `{ref, status, note?, url?}`: `status` `started`, `pr_open`, `done` or `blocked`;
`note` at most 2000 characters; `url` an `https` link (a pull request, a build), anything else `bad-input`. The
caller must be allowed to comment on the item's Jira issue (`forbidden` otherwise). The report is left as a comment
on the issue (it names the person the agent reports for by display name, else as a Jira mention, never by the raw
account id), then appended to `work_reports` (v028); when Jira refuses the comment the answer is `unavailable` and
nothing is recorded. Output `{report: {ref, issue_ref, status, note?, url?, by, at}}`. A report never changes the
item's status: delivery is what Jira and the code say.

**Asks (additive, "Ask for proof").** A reviewer who doubts a card snoozes it in the inbox as an *ask*: one item, the
snooze note is the question (pre-filled from the card's "Falsified if" line), and it is required. The question is
stored on the item until its next decision and on the verdict (`dowser_verdicts_pull` verdicts gain an optional
`ask`). Verdicts also gain an optional `blind` (additive, blind verdicts): `true` when the person decided in the inbox
with Dowser's predicted verdict sealed, `false` when it was shown; omitted for Rovo, a delegate and older verdicts. Asks are not work; they have their own queue:

- `dowser_work_list {project_key, queue: 'questions'}`: the asks no report has answered, oldest first, each `{ref, fp,
  title, lens, status, question, falsified_if?, asked_at}`. `status` is `snoozed`, or `open` when a push reopened the
  item before any answer (new evidence is not the answer, so it stays listed).
- `dowser_work_get {ref}` on an ask: `{card, question, falsified_if?, asked_at, answered?: {status, note, at}}`.
- `dowser_work_report {ref, status, note, url?}` on an ask: `status` is `done` (checked; the note says what was found)
  or `blocked` (cannot be checked locally; the note says why), and `note` is required; anything else is `bad-input`.
  The answer is appended to `work_reports` (no Jira issue exists yet, so no comment), then a snoozed item reopens by
  compare-and-set on `status = 'snoozed'` with `change_kind` `reopened`. Output `{report, reopened}`. The same answer
  sent again changes nothing (`reopened: false`, no second row). The reopened card's `delta` carries `decision.ask` and
  `answer {status, note, at, url?}`; the inbox shows the answer as the agent's word unless evidence was pushed with it.

Routing by shape (a transport that gives no tool name): `queue` -> work_list; `ref` with `status` -> work_report;
`ref` alone -> work_get.

## `dowser_verdicts_record` (delegated triage)

A delegate's door into the inbox: Temper, Dowser's daily improvement loop, records accept, reject, snooze and merge
verdicts on an inbox's open items, decided by `delegate:temper`, while a person has switched on **delegated
triage** for that inbox. The delegation lives in Dowser Settings (`docs/forge-app.md`, "Delegated triage"): a last
day and two per-day caps, set only by the Settings page's own resolver. **No MCP tool sets it**, this one included.

Input: `{project_key, verdicts_json}`.

| field | type | rule |
|---|---|---|
| `project_key` | string | required. The inbox must exist (`unknown-project`) and the caller must be able to open it (`forbidden`). `dowser-sample` is `bad-input` |
| `verdicts_json` | string | required. A JSON array of 1 to 50 `{ref, verdict, reason?, note?, into?, until?}`; any other key, or a malformed entry, is `bad-input` naming its index, and nothing is recorded |
| `verdicts_json[].ref` | string | the inbox item (`DW-12`) or its fp; it must be an item of `project_key` |
| `verdicts_json[].verdict` | string | `accept`, `reject`, `snooze` or `merge` |
| `verdicts_json[].reason` | string | required for `reject`, as in the inbox (`other` needs a `note`) |
| `verdicts_json[].note` | string | optional, at most 2000 characters |
| `verdicts_json[].into` | string | required for `merge`: a DW ref or fp of the same inbox, or a Jira key |
| `verdicts_json[].until` | string | optional for `snooze`: `YYYY-MM-DD` after today, the day it comes back |

The whole call is `forbidden` when the inbox has no delegation, or its last day (`delegate_until`, UTC) has passed;
the message says a person switches it on (or renews it) in Dowser Settings. Otherwise each verdict, in order, goes
through the same decision path as a person's in the inbox, with the caller's own checks (Create issues for an
accept, Add comments for a merge into a Jira issue), and is recorded with `decided_by` `delegate:temper`. An accept
creates the Jira issue labelled `dowser-delegate`, and its description opens with a line naming the delegate
("Accepted by Temper (delegate) through delegated triage, not by a person."), so the mark holds when a project's create
screen refuses the label and the issue is created without it.

Output: `{results: [{ref, result, why?, issue_ref?}], more?}`, one result per verdict looked at, in order.

| field | type | rule |
|---|---|---|
| `results[].result` | string | `recorded`, or `refused` with `why` |
| `results[].why` | string | only on `refused`: the cap that is reached ("today's delegate accept cap (3) is reached; it resets at 00:00 UTC", "today's delegate cap of 10 rejects, snoozes and merges is reached; ..."), or why the decision did not land (not open, another inbox, a missing reason, no permission, Jira refused). An `accept` of an item already accepted is not refused: an accept can be retried, so it answers `recorded` with the item's `issue_ref`, even when a person made that decision, and it counts toward the day's delegate accepts |
| `results[].issue_ref` | string | only on a recorded `accept`: the Jira issue it created |
| `more` | boolean | only when the call's time budget (15 s of the ~25 s a call has) ran out: the verdicts after the last result were not looked at, so send them again. Omitted otherwise |

**Caps.** Per UTC day and inbox, at most `delegate_accepts_per_day` accepts and `delegate_rejects_per_day` other
verdicts (reject, snooze and merge together), counted from the verdict log's `delegate:` rows. A verdict past its
cap is refused and the rest still run. Forge SQL has no transactions, so two calls at once can each pass the count;
one delegate runs one call at a time. A person's own decisions never use the caps.

**What the skill does with them.** `dowser_verdicts_pull` returns them like any verdict, with `decided_by`
`delegate:temper`, and `ingest-verdicts` applies them (see above). They teach the memory, never trust.

Routing by shape (a transport that gives no tool name): `verdicts_json` -> verdicts_record.

## Versioning

This is `forge-mcp-2`. An additive change (a new optional field, a new error code, a new tool) keeps the
version. A removed or renamed field, a new required field, or a changed meaning makes `forge-mcp-3`.

Additive amendments:

- **Supporting views (2026-10-28).** A record may carry `artifacts` (at most 3; `table`, `flow`,
  `before-after`, `matrix`). Forge validates them with the shared `validateCandidate`, so a push carrying an
  artifact whose `refs` are not in the record's own evidence is refused as `invalid`. Forge stores them with
  the card and renders them in the inbox, the issue panel and the issue that Accept creates.
- **Lens direction (2026-10-28).** An eighth tool, `dowser_direction_get {project_key, lens?}`, returns what a
  team set in Settings for each lens of the inbox (`focus`, `exclude`, `notes`, and `spaces` for doc-drift).
  A call carrying `lens` is routed to it by shape, so the skill sends `lens: "all"`.
- **Ticket fields (2026-10-28).** `dowser_sources_tickets` items gain optional `components` (component names);
  `created_at` is documented as optional, which the code already allowed. A skill that ignores the new key is
  unaffected.
- **Dated snooze (2026-10-29).** A snooze in the inbox may carry a date (`verdict.snooze {refs, note?, until?}`;
  `until` is `YYYY-MM-DD` after today, else `bad-input`). The verdict then carries `snooze_until`. The skill
  records it as the card's snooze date, even when the day has passed by the time it pulls, and the next `run start`
  wakes the item. A skill that ignores the new key keeps an undated snooze.
- **scan-finding/1 (2026-10-30).** A pushed record may be a `dowser-proposal/2` record: the optional
  scan-finding/1 fields (`docs/contracts/scan-finding-1.md`) ride on it and Forge validates them with the shared
  `validateCandidate` (wire mode); the inbox orders by the stored `score` (MVP first, reserve last) and filters
  on `pretriaged_by`; the issue Accept creates opens with a facts table (impact, score and its breakdown,
  confidence, effort, risk, lens and kind, MVP). `dowser_reflect_sync` takes an optional `trust_json` (the
  skill's per-slice trust) and the Learning tab shows it. A /1 record and a sync without `trust_json` behave as
  before.
- **Reserved sample key (2026-11-04).** The project key `dowser-sample` belongs to the sample inbox: the four
  tools that write to or read for one inbox (push, areas, reflect sync, direction get) answer `bad-input` for
  it. `dowser_verdicts_pull` still reads it for whoever may open it. A skill never derives that key, so nothing
  it sends changes.
- **Delegated triage (2026-11-05).** A thirteenth tool, `dowser_verdicts_record {project_key, verdicts_json}`,
  records a delegate's verdicts while a person has switched on delegated triage for the inbox in Settings; it
  refuses the sample key too. A pulled verdict's `decided_by` may now be `delegate:temper`. A skill that does not
  know the `delegate` kind reports such a reject or snooze as a `conflict`; this skill applies it and keeps it out
  of trust.
- **Local retirements (2026-11-25).** `dowser_reflect_sync` takes an optional `retired_json` and answers it under
  `retired[]`: a rule a person retired with the skill (`rules retire --by human:`) is retired in Forge too, by the same
  compare-and-set from `accepted`; an agent's or delegate's retirement is refused. `trust_json` may carry `overrules`.
  A skill that sends neither behaves as before.
