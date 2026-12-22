// @ts-check
// Wire types of the Dowser Forge app: the forge-mcp-2 tool payloads (docs/contracts/forge-mcp-2.md), the
// resolver contract the Custom UI calls, and the Forge SQL row shapes. Types only, plus the closed enums.
//
// Absent values: a key with no value is OMITTED, in both directions. SQL NULL becomes an omitted key; `null`
// is never sent, and `0` is never sent for something unmeasured.

/** Inbox item statuses on the Forge side. `open` covers new, evidence-grew and reopened items. */
export const INBOX_STATUSES = /** @type {const} */ (['open', 'accepted', 'rejected', 'snoozed', 'merged']);
/** Verdict statuses as forge-mcp-2 sends them to the skill. */
export const VERDICT_STATUSES = /** @type {const} */ (['accepted', 'rejected', 'merged', 'snoozed']);
export const PUSH_RESULTS = /** @type {const} */ (['created', 'updated', 'merged-existing', 'refused']);
/** `forbidden` (additive to forge-mcp-2): signed in, but not allowed to see this inbox or do this in Jira. */
export const ERROR_CODES = /** @type {const} */ (['bad-input', 'bad-cursor', 'unknown-project', 'unauthorized', 'forbidden', 'unavailable',
  // the backlog check (core/audit)
  'not-found', 'too-large', 'busy', 'site-limit', 'quota', 'no-tickets', 'no-repo']);
/** Where a verdict was made; stored on the verdict row, never sent to the skill. `mcp` = a delegate's
 * `dowser_verdicts_record` (core/delegate.mjs); `local` = a runner's local sheet, filed by `dowser_reflect_sync`
 * (`decided_json`, core/reflect.mjs fileDecided). */
export const VIAS = /** @type {const} */ (['inbox', 'panel', 'rovo', 'mcp', 'local']);
/** Inbox ref format: `DW-<n>`, unique per installation. */
export const REF_RE = /^DW-[1-9][0-9]*$/;
/** Rule states as the skill keeps them (`offered` until a person decides). */
export const RULE_STATES = /** @type {const} */ (['offered', 'accepted', 'declined', 'retired']);
/** A rule's kind (the skill's memory.mjs RULE_KINDS): exclude (do not propose), later (hold until a date, then it
 * expires on its own), focus (look for more). An absent kind is an exclude (every rule before kinds was one). */
export const RULE_KINDS = /** @type {const} */ (['exclude', 'later', 'focus']);
/** How an accepted item turned out, as the person who owns the issue rates it. */
export const OUTCOME_RATINGS = /** @type {const} */ (['right', 'partly', 'wrong']);
export const RULES_MAX = 50;
export const OUTCOMES_MAX = 200;
export const PUSH_MAX = 50;
/** Longest decision note (reject, accept, snooze, outcome) and rule text, in characters. */
export const NOTE_MAX = 2000;
export const RULE_TEXT_MAX = 2000;
export const RULE_TITLES_MAX = 10;
/** `trust_json` caps (dowser_reflect_sync): slices, and the newest events the skill sends (skill reflect.mjs). */
export const TRUST_SLICES_MAX = 200;
export const TRUST_EVENTS_MAX = 50;
export const AREAS_MAX = 200;
/** Lens direction caps: focus and exclude items each, one line of at most DIRECTION_LINE_MAX characters. */
export const DIRECTION_ITEMS_MAX = 10;
export const DIRECTION_LINE_MAX = 120;
/** Confluence space keys a doc-drift direction may name. */
export const DIRECTION_SPACES_MAX = 10;
export const SPACE_KEY_RE = /^[A-Za-z0-9_~-]+$/;
/** Inbox page size (the Custom UI invoke payload cap is 500 KB). */
export const PAGE_SIZE = 50;
/**
 * The reserved project key of the sample inbox (core/sample.mjs): the key IS the sample predicate (no flag column).
 * Only `sample.load` writes to it; every MCP tool and Rovo write refuses it. No skill-generated key can equal it
 * (the skill's keys are `<host>-<owner>-<repo>` or `local-<12 hex>`).
 */
export const SAMPLE_KEY = 'dowser-sample';
/** The Jira label an accepted sample card's issue carries. */
export const SAMPLE_LABEL = 'dowser-sample';
/** The `bad-input` message a tool or Rovo write to SAMPLE_KEY answers. */
export const SAMPLE_RESERVED = `${SAMPLE_KEY} is reserved for the sample inbox`;

/**
 * Delegated triage (core/delegate.mjs). A person switches it on per inbox in Settings (`settings.set`, never an MCP
 * tool): until a day, at most N accepts and M other verdicts a UTC day. `dowser_verdicts_record` then records verdicts
 * as DELEGATE_DECIDER, and an accept's Jira issue carries DELEGATE_LABEL.
 */
export const DELEGATE_KIND = 'delegate';
export const DELEGATE_DECIDER = `${DELEGATE_KIND}:temper`;
export const DELEGATE_LABEL = 'dowser-delegate';
/** Highest per-day cap Settings accepts (0 is allowed: none of that verdict). */
export const DELEGATE_CAP_MAX = 200;
/** Verdicts one `dowser_verdicts_record` call takes. */
export const RECORD_MAX = 50;

/**
 * @typedef {typeof INBOX_STATUSES[number]} InboxStatus
 * @typedef {typeof VERDICT_STATUSES[number]} VerdictStatus
 * @typedef {typeof PUSH_RESULTS[number]} PushResult
 * @typedef {typeof ERROR_CODES[number]} ErrorCode
 * @typedef {typeof VIAS[number]} Via
 * @typedef {Record<string, any>} ProposalRecord  a full `dowser-proposal/2` record (skill/schema/dowser-proposal-2.schema.json; a
 *   /1 record is a /2 record without the scan-finding/1 fields): score, score_parts, band, mvp, impact, impact_why, risk,
 *   category, predicted_verdict/why/by and pretriaged_by ride on the card as the skill computed them
 */

/**
 * forge-mcp-2 tool inputs and outputs.
 * @typedef {{query: string, since?: string, limit: number}} TicketsInput
 * @typedef {{query: string, space?: string}} PagesInput
 * @typedef {{ref: string, title: string, url: string, body: string, created_at?: string, updated_at?: string, labels?: string[], components?: string[], status?: string}} SourceItem
 * @typedef {{items: SourceItem[]}} SourcesOutput
 * @typedef {{project_key: string, run_id: string, proposals_json: string, repo_url?: string, head_sha?: string, lens_kinds_json?: string}} PushInput
 * @typedef {{fp: string, result: PushResult, external_ref?: string, external_url?: string, why?: string}} PushResultRow
 * @typedef {{results: PushResultRow[]}} PushOutput
 * @typedef {{project_key: string, cursor?: string}} PullInput
 * @typedef {{fp: string, status: VerdictStatus, reason?: string, note?: string, merged_into?: string, decided_by: string,
 *   decided_at: string, external_ref: string, issue_ref?: string, issue_url?: string, snooze_until?: string, ask?: string, blind?: boolean}} Verdict
 *   `snooze_until` (YYYY-MM-DD) only on a snoozed verdict decided with a date: the day it comes back.
 * @typedef {Verdict & {decided_by_name?: string}} HistoryRow  a Verdict as the Custom UI reads it (never sent to the skill)
 * @typedef {{verdicts: Verdict[], cursor: string}} PullOutput
 * @typedef {{path: string, files: number, churn_90d: number, authors_90d?: number, last_change?: string}} Area
 * @typedef {{project_key: string, run_id: string, areas_json: string}} AreasInput
 * @typedef {{stored: number}} AreasOutput
 * @typedef {{error: ErrorCode, message: string}} ToolError
 *
 * Reflection (additive to forge-mcp-2; tool 7). `dowser_reflect_sync` is one idempotent round trip: the skill
 * pushes its `offered` rules, Forge answers every rule a person decided in Forge and every outcome recorded.
 * @typedef {typeof RULE_STATES[number]} RuleState
 * @typedef {typeof OUTCOME_RATINGS[number]} OutcomeRating
 * @typedef {typeof RULE_KINDS[number]} RuleKind
 * @typedef {{lens: string, tokens: string[]}} RuleMatch  the cards a rule holds: every token among a card's topic tokens
 * @typedef {{id: string, lens: string, kind?: RuleKind, text: string, titles?: string[], until?: string, match?: RuleMatch, offered_at: string}} RuleOffer
 *   `titles` at most 10; `until` (YYYY-MM-DD) only on a `later` rule
 * @typedef {{project_key: string, rules_json?: string, trust_json?: string}} ReflectInput  rules_json = JSON array of RuleOffer, at most RULES_MAX;
 *   trust_json = a Trust object (the skill store's per-slice trust), stored whole for the Learning tab
 * @typedef {{slice: string, level: number, ceiling: number, start: number, n: number, agreement?: number, precision?: number, explicit?: number,
 *   coverage?: number, changed_at?: string, reason?: string}} TrustSlice
 *   slice = `<category>|<lens>|<risk_class>|<size>` (scan-finding/1; Dowser pools sizes: `-`); level 0-1 for Dowser (ceiling L1); n, precision
 *   (kept or accepted / predicted accepts) and explicit over the current window; agreement from skills before S1; coverage = predicted share
 * @typedef {{by_name?: string, verb: string, ref?: string, title?: string}} TrustReversal  a reversal's reason, resolved for reading (reflect.data only)
 * @typedef {{slice: string, from: number, to: number, reason: string, agreement?: number, n: number, item_id?: string, at: string, reversal?: TrustReversal}} TrustEvent
 * @typedef {{slices: TrustSlice[], events: TrustEvent[], known_work?: Record<string, Record<string, number>>, overrules?: Record<string, number>}} Trust  known_work: per lens, the share of the
 *   skill's output that was known work {emitted, suppressed, near_held, judged_same, judged_distinct, unjudged}; overrules: per accepted
 *   rule id, the distinct cards a person kept over its hold (the Learning tab lists a rule with RETIRE_OVERRULES or more first)
 * @typedef {{id: string, lens: string, kind?: RuleKind, state: 'accepted' | 'declined' | 'retired', text: string, until?: string, match?: RuleMatch, decided_by: string, decided_at: string}} RuleDecision
 * @typedef {{id: string, result: 'retired' | 'present' | 'conflict' | 'refused', current?: string, why?: string}} RetireAnswer  a local retirement
 *   (`retired_json`): retired (the CAS accepted -> retired ran), present (already retired), conflict (`current` names the rule's state, or
 *   not-found) or refused (malformed, or not a human's)
 * @typedef {{ref: string, fp: string, rating: OutcomeRating, note?: string, issue_ref: string, decided_by: string, recorded_at: string}} Outcome
 * @typedef {{ref: string, fp: string, fate: 'abandoned' | 'recurred', status?: string, at: string}} Fate  what became of an accepted item in Jira (S3)
 * @typedef {{rules: RuleDecision[], outcomes: Outcome[], outcomes_more?: true, decided?: {fp: string, result: string, external_ref?: string, external_url?: string,
 *   current?: string, why?: string}[], fates?: Fate[], fates_more?: true, retired?: RetireAnswer[]}} ReflectOutput  decided: C2's filing answers; retired: the answers to retired_json; fates: S3, paged by fates_since; outcomes: newest OUTCOMES_MAX, or with outcomes_since the oldest OUTCOMES_MAX at or after it (outcomes_more when more follow)
 *
 * Lens direction (additive to forge-mcp-2; tool 8). What a team set in Settings, per inbox and per lens: what the
 * lens should focus on and leave out, the team's intent, and (doc-drift only) the Confluence spaces to search.
 * Every key is optional; a lens with nothing set has no row and is omitted from `lenses`.
 * @typedef {{focus?: string[], exclude?: string[], notes?: string, spaces?: string[]}} LensDirection
 * @typedef {{project_key: string, lens?: string}} DirectionInput  lens = one lens id, or `all` (the default)
 * @typedef {{id: string, kind: RuleKind, text: string, until?: string}} LearnedRule  an accepted steering rule (read-only)
 * @typedef {{lenses: Partial<Record<string, LensDirection>>, learned?: Partial<Record<string, LearnedRule[]>>}} DirectionOutput
 *   `learned` (direction.get only, never dowser_direction_get): per lens, the accepted rules that hold today
 *
 * Delegated triage (additive to forge-mcp-2; tool 13). A delegate records verdicts while the inbox's delegation holds.
 * @typedef {'accept' | 'reject' | 'snooze' | 'merge'} DelegateVerb
 * @typedef {{ref: string, verdict: DelegateVerb, reason?: string, note?: string, into?: string, until?: string}} DelegateVerdict
 * @typedef {{project_key: string, verdicts_json: string}} RecordInput  verdicts_json = JSON array of DelegateVerdict, at most RECORD_MAX
 * @typedef {{ref: string, result: 'recorded' | 'refused', why?: string, issue_ref?: string}} RecordResult
 * @typedef {{results: RecordResult[], more?: true}} RecordOutput  `more`: the time budget ran out; the verdicts after the
 *   last result were not looked at, so send them again
 */

/**
 * Rovo-only actions.
 * @typedef {{project_key?: string, lens?: string, status?: InboxStatus, limit?: number}} InboxListInput
 * @typedef {{ref: string}} ExplainInput  `ref` is a DW ref or an fp
 * @typedef {{ref: string, status: VerdictStatus, reason?: string, note?: string, merged_into?: string}} VerdictRecordInput
 */

/**
 * The card the Custom UI renders: the proposal record plus inbox state.
 * @typedef {{type: string, ref: string, url?: string, quote?: string, link?: string, new?: true, role?: 'change' | 'keep', gone?: true}} CardEvidence
 *   `gone` marks a quoted code/doc line the skill's newest re-check no longer found (inbox C3); never on a `keep` line.
 *   `new` marks an item the card's `delta` counts (added since the decision, or by the push that grew it); omitted otherwise.
 *   `role` is the item's done role (evidence roles): `change` must be gone when the work is done, `keep` must still be there.
 * @typedef {{status: 'rejected' | 'snoozed', reason?: string, note?: string, decided_by: string, decided_at: string, snooze_until?: string, ask?: string}} CardDecision
 *   the decision a reopened card had, as its row still holds it (a reason means rejected, else snoozed)
 * @typedef {{status: 'done' | 'blocked', note: string, at: string, url?: string}} CardAnswer  a coding agent's answer to an ask
 *   (`done` = checked, `blocked` = cannot be checked locally): the agent's word; evidence it pushed counts in new_evidence
 * @typedef {{since: 'decision' | 'previous-push', new_evidence: number, decision?: CardDecision, answer?: CardAnswer}} CardDelta
 *   why an open card is back: `since: 'decision'` on a reopened card (`new_evidence` may be 0: a dated snooze back on its
 *   day), `since: 'previous-push'` on a card whose evidence grew (no `decision`). Absent on a new or decided card.
 * @typedef {ProposalRecord & {ref: string, status: InboxStatus, project_key: string, evidence: CardEvidence[],
 *   reopened?: boolean, change?: 'new' | 'grew' | 'reopened', delta?: CardDelta, ask?: string, issue_ref?: string, issue_url?: string, snooze_until?: string, first_seen: string, last_push_at: string,
 *   sample?: true, revision: string, code_found?: number, code_total?: number, code_at?: string, code_sha?: string}} Card
 *   `code_found` of `code_total` quoted lines were still in the code at the skill's newest re-check (`code_at`, at commit
 *   `code_sha` when reported); all four absent when no re-check arrived (inbox C3).
 *   `change` is set on open cards inside an InboxGroup: what that push did to the item. `delta` is set on every read of
 *   an open card that was reopened or grew (inbox.list, proposal.get, the Rovo explain). `sample` is set by the server
 *   on every card of the sample inbox (SAMPLE_KEY), omitted otherwise. `revision` is the content revision (cards.mjs
 *   revisionOf: title, rationale and body, evidence keys); `verdict.accept` takes it back to refuse a card revised since.
 * @typedef {{run_id: string, at: string, head_sha?: string, items: Card[]}} InboxGroup
 * @typedef {{run_id: string, at: string, head_sha?: string, created: number, updated: number}} LastPush
 * @typedef {{repo_url?: string, head_sha?: string, scanned_at?: string, next?: {head_sha: string, scanned_at: string}}} SampleSource  what the sample is a scan of;
 *   `next` = the bundled later scan `sample.next` would replay (dowser-sample/2), omitted when there is none left
 * @typedef {{project_key: string, repo_url?: string, jira_project_key?: string, issue_type_id?: string, open: number,
 *   by_status: Record<InboxStatus, number>, last_push?: LastPush, sample?: true, source?: SampleSource,
 *   delegate_until?: string, delegate_accepts_per_day?: number, delegate_rejects_per_day?: number, blind_verdicts?: true}} InboxSummary
 *   `sample` and `source` only on the sample inbox. The three `delegate_*` keys come together (the delegation as set,
 *   also once `delegate_until` has passed) or not at all.
 */

/**
 * The first-run screen (core/sample.mjs).
 * @typedef {{project_key: string, created: number, already?: true, more?: true}} SampleLoadOutput  `created` = items this
 *   call filed (0 with `already` when the sample was complete and nothing was left to do); `more` = the call's time
 *   budget ran out with work left: call again (the next call resumes)
 * @typedef {{removed: true, issues_kept: number}} SampleRemoveOutput  `issues_kept` = sample items with a Jira issue
 *   (a measured count: 0 is sent); the issues stay in Jira
 * @typedef {{project_key: string, created: number, run_id?: string, head_sha?: string, scanned_at?: string, updated?: number, reopened?: number,
 *   held?: number, rechecked?: number, already?: true, more?: true}} SampleNextOutput  `sample.next`: the later scan it replayed
 *   (`run_id`, `head_sha`, `scanned_at`) and what its push did - `created` new cards, `updated` re-found ones, `reopened`
 *   cards back from a snooze, `held` re-found cards that stay rejected, `rechecked` cards whose quotes were re-checked at
 *   its head; `already` (and nothing else) when every bundled later scan is replayed; `more`: call again
 * @typedef {{mcp_url?: string, tools: {calls: number, last_at?: string, last_tool?: string}, sample: {loaded: boolean}}} SetupStatus
 *   `tools` counts the MCP tool calls that reached the app (`calls` 0 when none: measured), not whether tools are enabled
 */

/**
 * The Learning tab. All of it is derived from existing tables plus `rules` and `outcomes`. Absent = omitted.
 * `dup_rate` = updated / (created + updated) of one push, omitted when the push had neither.
 * `history` rows gain `decided_by_name` (a resolved display name; omitted when Jira will not say).
 * @typedef {{lens: string, reason: string, count: number}} RejectCount
 * @typedef {{ref: string, title: string, status: 'accepted' | 'rejected' | 'snoozed', note: string, decided_by_name?: string, decided_at: string}} DecisionNote
 * @typedef {{run_id: string, at: string, head_sha?: string, created: number, updated: number, dup_rate?: number,
 *   open: number, accepted: number, rejected: number, snoozed: number, first_decided_at?: string, decided_at?: string,
 *   deciding_minutes?: number, triage_minutes?: number}} PushRetro
 *   open..snoozed = today's status of that push's items. `first_decided_at` / `decided_at` = the earliest / latest
 *   decision among them; `deciding_minutes` = whole minutes (rounded up) from the first decision to the last (the
 *   time spent deciding, what goal G-1 reads) and `triage_minutes` = whole minutes (rounded up) from the run's
 *   earliest push to the last decision (includes the time the inbox waited). All four only once none is open and
 *   at least one is accepted, rejected or snoozed (a push of merged items only has none of them).
 * @typedef {{lens: string, proposed: number, accepted: number, rejected: number, snoozed: number, open: number}} LensYield
 * @typedef {{id: string, lens: string, kind?: RuleKind, text: string, titles?: string[], state: RuleState, until?: string, offered_at: string,
 *   decided_by_name?: string, decided_at?: string, overrules?: number, retire?: true}} RuleRow  overrules / retire (reflect.data, an accepted
 *   rule only): the skill's overrule count as last synced, and `retire: true` at RETIRE_OVERRULES or more
 * @typedef {{ref: string, title: string, issue_ref: string, issue_url: string, issue_status: string, done: boolean,
 *   delivery?: 'open' | 'in_progress' | 'delivered' | 'abandoned', code_state?: 'present' | 'partly' | 'resolved',
 *   still_in_code?: true, recurred?: true}} OutcomeCandidate  accepted, no outcome yet; `done` = delivered in Jira (an
 *   issue event, else the polled status category); `delivery` from issue events, `code_state` from the skill's
 *   re-check (core/delivery.mjs); `still_in_code` = done in Jira while the quoted problem is still present
 * @typedef {{n: number, agreed: number, overrated: number, underrated: number, rate?: number}} PredictionCount
 *   "Did Dowser call it?" over n scored decisions: `agreed` matched the predicted verdict (accept = accepted, reject =
 *   rejected, defer = snoozed); `overrated` = predicted above the decision, `underrated` = below. `rate` (agreed / n, two
 *   decimals) only from n = 5: below that the figure is counts only.
 * @typedef {{ref: string, title: string, lens: string, predicted: 'accept' | 'reject' | 'defer', predicted_why?: string,
 *   status: 'accepted' | 'rejected' | 'snoozed', reason?: string, note?: string, decided_at: string}} PredictionMiss
 * @typedef {{n: number, agreed: number, rate?: number}} PredictionAxis  agreement on one axis (rate from n = 5)
 * @typedef {PredictionCount & {lenses: (PredictionCount & {lens: string})[], misses: PredictionMiss[], blind?: PredictionAxis,
 *   seen?: PredictionAxis, methods: (PredictionAxis & {method: string})[]}} Prediction
 *   `blind` / `seen` (L2): decisions made with the prediction sealed / visible, each omitted until one exists (verdicts
 *   from Rovo, a delegate or before v050 are in neither); `methods`: by the card's checking method (quote, count, run,
 *   test, measure, other)
 *   scored on people's accept / reject / snooze verdicts of cards that carried a prediction, as stamped at decision time
 *   (merges and a delegate's verdicts apart); misses = the newest 5. Omitted from ReflectData until one is scored.
 * @typedef {{totals: Record<InboxStatus, number>, rejects: RejectCount[], notes: DecisionNote[], pushes: PushRetro[],
 *   lens_yield: LensYield[], rules: RuleRow[], candidates: OutcomeCandidate[], outcomes: (Outcome & {title: string, decided_by_name?: string})[],
 *   trust?: Trust & {updated_at: string}, verdicts_by: {human: Record<VerdictStatus, number>, delegate: Record<VerdictStatus, number>},
 *   prediction?: Prediction}} ReflectData
 *   verdicts_by: every verdict in the inbox's log, counted apart for people and for a delegate (`delegate:` decider).
 *   pushes: newest 8. notes: newest 10 that carry a note. candidates: done ones first, at most 20. trust: as the
 *   skill last synced it (omitted until it sends one).
 */

/**
 * Resolver contract (invoke key -> payload -> result). Every resolver answers `{error, message}` on failure.
 * @typedef {{
 *   'inbox.list': [{project_key?: string, status?: InboxStatus, lens?: string, area?: string, cursor?: string, pretriaged?: boolean}, {inboxes: InboxSummary[], groups: InboxGroup[], next?: string}],
 *   'proposal.get': [{ref: string}, {card: Card, history: HistoryRow[]}],
 *   'verdict.accept': [{ref: string, jira_project_key?: string, issue_type_id?: string, note?: string, revision?: string, blind?: boolean}, {card: Card}],
 *   'verdict.reject': [{refs: string[], reason: string, note?: string, blind?: boolean}, {cards: Card[]}],
 *   'verdict.snooze': [{refs: string[], note?: string, until?: string, ask?: boolean, blind?: boolean}, {cards: Card[]}],
 *   'verdict.merge': [{ref: string, into: string, target?: 'jira' | 'item', blind?: boolean}, {card: Card}],
 *   'jira.related': [{ref: string}, {issues: {key: string, title: string, url: string, status?: string, shared: string[]}[], cited: {key: string, url?: string}[]}],
 *   'settings.get': [{}, {inboxes: InboxSummary[]}],
 *   'settings.set': [{project_key: string, jira_project_key?: string, issue_type_id?: string, delegate_until?: string,
 *     delegate_accepts_per_day?: number, delegate_rejects_per_day?: number, blind_verdicts?: boolean}, {inbox: InboxSummary}],
 *   'jira.projects': [{}, {projects: {key: string, name: string, issue_types: {id: string, name: string}[]}[]}],
 *   'panel.forIssue': [{issue_key: string}, {card?: Card, history: HistoryRow[], merged?: Card[]}],
 *   'map.data': [{project_key: string}, {areas: (Area & {proposals: {lens: string, open: number, accepted: number}[]})[], points: {ref: string, lens: string, effort: string, confidence: string, blast?: string}[]}],
 *   'byline.forPage': [{page_id: string}, {count: number, cards: Card[], page_edited_at?: string}],
 *   'byline.draftFix': [{page_id: string, ref: string}, {comment: {page_id: string, id: string, ref: string}}],
 *   'reflect.data': [{project_key: string}, ReflectData],
 *   'rule.decide': [{project_key: string, id: string, state: 'accepted' | 'declined' | 'retired', text?: string}, {rule: RuleRow}],
 *   'outcome.record': [{ref: string, rating: OutcomeRating, note?: string}, {outcome: Outcome & {title: string, decided_by_name?: string}, candidates: OutcomeCandidate[]}],
 *   'direction.get': [{project_key: string}, DirectionOutput],
 *   'direction.set': [{project_key: string, lens: string} & LensDirection, {lens: string, direction?: LensDirection}],
 *   'sample.load': [{}, SampleLoadOutput],
 *   'sample.next': [{}, SampleNextOutput],
 *   'sample.remove': [{}, SampleRemoveOutput],
 *   'setup.status': [{}, SetupStatus],
 * } & import('./audit/types.mjs').AuditContract} ResolverContract
 *   `panel.forIssue` `merged`: the findings merged into the issue that the caller may open, oldest first; evidence added
 *   after the merge carries `new`. Omitted when there are none.
 *   `jira.related`: at most 3 issues of the inbox's Jira project (open, or resolved in the last 90 days) sharing at least 2
 *   topic words with the card, searched as the caller; `cited` = the card's own ticket evidence. Read-only.
 *   `verdict.merge` `target`: `jira` makes `into` a Jira issue key even when it looks like a DW ref; omitted = inferred.
 *   `direction.set` replaces the lens's direction whole; all four fields absent or empty clears it (`direction` omitted).
 *   `settings.set` sets the accept target (`jira_project_key` with `issue_type_id`), the delegation (`delegate_until`
 *   with both caps; `delegate_until: ''` alone switches it off), or both in one call.
 */

export {};
