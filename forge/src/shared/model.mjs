// @ts-check
// The `dowser-proposal/2` record (design note "Data & API"), its closed enums, the status transition table
// (D4) as data, and the candidate validator. Pure: no I/O. The JSON Schema twin is
// ../../schema/dowser-proposal-2.schema.json - change both together. `dowser-proposal/1` records (no scan-finding
// fields) stay valid: every field /2 added is optional.
//
// /2 adds the scan-finding/1 fields (docs/contracts/scan-finding-1.md). The judge writes impact, impact_why, risk,
// category, effort.score and its predicted verdict on the candidate line; the store computes score, score_parts,
// band, mvp, mvp_rule, predicted_by and pretriaged_by (COMPUTED_KEYS: refused on a propose line, carried on the wire).
//
// Absent values: a key with no value is OMITTED. `null` is never written, and `0` is never written for
// something unmeasured (a missing `bus_factor` means "not computed"; a missing `score` means "unscored").

export const SCHEMA_ID = 'dowser-proposal/2';
/** Record versions this code reads: /1 records simply lack the /2 fields. */
export const SCHEMA_IDS = /** @type {const} */ (['dowser-proposal/1', 'dowser-proposal/2']);

/** The four gate lenses (D-wave 2). */
export const LENSES = /** @type {const} */ (['opportunity', 'ux-friction', 'doc-drift', 'security-cra']);
/** Every status a proposal can hold (D4). */
export const STATUSES = /** @type {const} */ (['candidate', 'verified', 'dropped', 'rejected', 'snoozed', 'merged', 'pushed', 'accepted']);
/** Closed reject reason codes (D5); `other` requires a note. */
export const REASONS = /** @type {const} */ (['false-positive', 'already-known', 'not-our-direction', 'not-worth-it', 'wrong-size', 'other']);
export const EVIDENCE_TYPES = /** @type {const} */ (['code', 'doc', 'git', 'ticket', 'page', 'goal', 'dep', 'sarif']);
/** A pushed record's `quote_sha` (wire mode): the first 16 hex of sha256 of the whitespace-normalised quote. */
export const QUOTE_SHA_RE = /^[0-9a-f]{16}$/;
/** A run's or card's `focus`: `goal:<text>` or `area:<path>` (the schema's provenance.focus pattern). */
export const FOCUS_RE = /^(goal|area):\S/;
/** Evidence types whose `quote` is mandatory and mechanically re-checked by `verify` (D8). */
export const QUOTED_TYPES = /** @type {const} */ (['code', 'doc']);
/**
 * A code/doc evidence row's optional done role (evidence roles, 2026-11-25): `change` is the line that embodies the gap
 * (done = it is gone or different), `keep` the plug-in place or the code truth a doc must match (done = it is still
 * there). Absent = today's rule: the line must be gone. The default comes from the lens pack's `roles` frontmatter.
 */
export const EVIDENCE_ROLES = /** @type {const} */ (['change', 'keep']);
export const SIZES = /** @type {const} */ (['XS', 'S', 'M', 'L', 'XL']);
export const CONFIDENCES = /** @type {const} */ (['low', 'medium', 'high']);
export const BLASTS = /** @type {const} */ (['low', 'medium', 'high']);
/** The five `## ` sections every card body carries. */
export const BODY_SECTIONS = /** @type {const} */ (['Summary', 'Description', 'Flow', 'Expected impact', 'Evaluation']);
export const RUN_MODES = /** @type {const} */ (['full', 'incremental', 'focused']);
export const RUN_STATUSES = /** @type {const} */ (['running', 'done', 'failed']);
export const LENS_STATES = /** @type {const} */ (['ran', 'skipped', 'partial']);
export const TITLE_MAX = 80;
/** scan-finding/1 `category`: technical = the codebase's own quality, product = what users get. */
export const CATEGORIES = /** @type {const} */ (['technical', 'product']);
/** The category a lens's findings default to when the judge did not set one. */
export const LENS_CATEGORY = Object.freeze({ opportunity: 'product', 'ux-friction': 'product', 'doc-drift': 'technical', 'security-cra': 'technical' });
/** scan-finding/1 `predicted_verdict`: the machine's verdict, recorded before any person sees the card. */
export const VERDICTS = /** @type {const} */ (['accept', 'reject', 'defer']);
/** scan-finding/1 `band`: `reserve` = verified and scored, but over the run's cap; filed, not discarded. */
export const BANDS = /** @type {const} */ (['ranked', 'reserve']);
export const MVP_RULES = /** @type {const} */ (['top-score', 'override']);
/** The decider of a machine pre-triage (an L1 slice, see the autonomy ladder in scan-finding/1). */
export const MACHINE_DECIDER = 'machine:dowser';
/** The scan-score/1 breakdown keys, in order. */
export const SCORE_PART_KEYS = /** @type {const} */ (['impact', 'confidence_w', 'effort_div', 'risk_factor', 'formula']);
/** The score formulas a consumer accepts. A formula change is a new name (scan-score/2), added here, never an edit. */
export const SCORE_FORMULAS = /** @type {const} */ (['scan-score/1']);
/**
 * Length caps on the free-text and list fields of a candidate (chars for strings, items for lists). They bound
 * what one record may store, here and on push. Each sits well above what real scans write (measured on a
 * 134-record campaign store, 2026-10: body 2978, rationale 416, quote 394, confidence_why 245, evidence 10 keys
 * accumulated over 10 waves, anchors 4, anchor 62, ref 58, url 58, kind 26, topic 42, doc_impact 5 x 63,
 * basis 4 x 62). `evidence` counts a record's accumulated evidence: an outbox record carries all of it.
 * `list`/`item` cap `doc_impact` and `effort.basis`; `provenance` caps each provenance string.
 */
export const FIELD_LIMITS = Object.freeze({
  kind: 64, topic: 160, anchors: 12, anchor: 300, rationale: 2000, body: 12000, confidence_why: 1000,
  evidence: 100, ref: 500, quote: 2000, url: 2000, list: 20, item: 300, provenance: 200,
  impact_why: 200, predicted_why: 300, mvp_why: 200,
});
/** Supporting views a card may carry (`artifacts[]`): one message each, drawn from the card's own evidence. */
export const ARTIFACT_KINDS = /** @type {const} */ (['table', 'flow', 'before-after', 'matrix']);
export const FLOW_MARKS = /** @type {const} */ (['friction', 'failure', 'missing', 'new']);
export const ARTIFACT_LIMITS = Object.freeze({
  perCard: 3, message: 120, alt: 400, label: 40, cell: 80,
  tableColumns: 6, tableRows: 12, flowSteps: 8, sideLines: 8, matrixRows: 8, matrixColumns: 6,
});

/**
 * Status transition table (D4): from -> the statuses it may move to. Every move is a compare-and-set
 * against this table.
 *  - candidate -> verified | dropped            (verify)
 *  - verified  -> rejected | snoozed | merged | pushed   (pre-triage, outbox)
 *  - verified  -> accepted                      (offline acceptance; decider kind `human` only, see DECIDER_GUARDS)
 *  - pushed    -> accepted | rejected | merged | snoozed (verdicts pulled from Forge; any decider kind)
 *  - snoozed   -> verified (unsnooze) | candidate (resurfaced: new evidence key, re-verified)
 *  - rejected  -> candidate (resurfaced: new evidence type AND >= 2x the keys at rejection)
 *  - dropped   -> candidate (retry: propose added a new evidence key)
 *  - merged, accepted: terminal
 * @type {Readonly<Record<Status, readonly Status[]>>}
 */
export const TRANSITIONS = Object.freeze({
  candidate: Object.freeze(/** @type {Status[]} */ (['verified', 'dropped'])),
  verified: Object.freeze(/** @type {Status[]} */ (['rejected', 'snoozed', 'merged', 'pushed', 'accepted'])),
  pushed: Object.freeze(/** @type {Status[]} */ (['accepted', 'rejected', 'merged', 'snoozed'])),
  snoozed: Object.freeze(/** @type {Status[]} */ (['verified', 'candidate'])),
  rejected: Object.freeze(/** @type {Status[]} */ (['candidate'])),
  dropped: Object.freeze(/** @type {Status[]} */ (['candidate'])),
  merged: Object.freeze(/** @type {Status[]} */ ([])),
  accepted: Object.freeze(/** @type {Status[]} */ ([])),
});

/**
 * Moves only some decider kinds may make: `<from>><to>` -> the allowed kinds. A move not listed is open to
 * every kind. `verified -> accepted` is a person's offline call; `pushed -> accepted` arrives as `forge:` (or
 * `delegate:`). A rejection or a snooze is a person's too (SKILL.md "Never self-approve", references/triage.md):
 * pre-triage records it as `human:`, a pulled verdict as `forge:`, never an agent or the store. The one exception is
 * a `delegate:` verdict pulled from Jira: a person switched the delegate on for that inbox in Dowser Settings, and it
 * arrives only through `ingest-verdicts` (so only from `pushed`). Waking a snooze (snoozed -> verified) and the
 * store's own moves stay open.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const DECIDER_GUARDS = Object.freeze({
  'verified>accepted': Object.freeze(['human']),
  'verified>rejected': Object.freeze(['human', 'forge']),
  'verified>snoozed': Object.freeze(['human', 'forge']),
  'pushed>rejected': Object.freeze(['human', 'forge', 'delegate']),
  'pushed>snoozed': Object.freeze(['human', 'forge', 'delegate']),
});

/** The decider kind of a delegate verdict (`delegate:temper`): decided in Jira under a person's delegation, never a person. */
export const DELEGATE_KIND = 'delegate';

/**
 * A decider is `<kind>:<name>`: `human:<name>` for people, `agent:<harness>` for the scanning agent,
 * `forge:<jira-user>` for verdicts pulled from Jira, `delegate:<name>` for a delegate's verdicts pulled from Jira,
 * `skill:dowser` / `skill:dowser-verify` for the store's own moves.
 */
export const DECIDER_RE = /^[a-z][a-z-]*:[A-Za-z0-9._@:-]+$/;

/**
 * True when decider `by` may make the move `from -> to` (DECIDER_GUARDS).
 * @param {string} from
 * @param {string} to
 * @param {string} by
 * @returns {boolean}
 */
export function deciderAllowed(from, to, by) {
  const kinds = DECIDER_GUARDS[`${from}>${to}`];
  return !kinds || kinds.includes(by.split(':')[0]);
}

/**
 * @typedef {typeof LENSES[number]} Lens
 * @typedef {typeof STATUSES[number]} Status
 * @typedef {typeof REASONS[number]} Reason
 * @typedef {typeof EVIDENCE_TYPES[number]} EvidenceType
 * @typedef {typeof SIZES[number]} Size
 * @typedef {typeof CONFIDENCES[number]} Confidence
 * @typedef {{type: EvidenceType, ref: string, quote?: string, quote_sha?: string, url?: string, role?: typeof EVIDENCE_ROLES[number]}} Evidence
 * @typedef {{size: Size, days_low?: number, days_high?: number, basis?: string[], score?: number}} Effort
 *   `score` = scan-finding/1 effort 1-10; the store fills it from `size` when the judge did not.
 * @typedef {{impact: number, confidence_w: number, effort_div: number, risk_factor: number, formula: string}} ScoreParts
 * @typedef {{blast: typeof BLASTS[number], bus_factor?: number}} DeliveryRisk
 * @typedef {{lens_version: string, model?: string, harness?: string, run_id?: string, focus?: string}} Provenance
 * @typedef {{columns: string[], rows: string[][], highlight?: number[]}} TableData
 * @typedef {{steps: {label: string, mark?: typeof FLOW_MARKS[number]}[]}} FlowData
 * @typedef {{measure: string, before: string[], after: string[]}} BeforeAfterData
 * @typedef {{rows: string[], columns: string[], cells: {v: string, level?: 0|1|2|3}[][]}} MatrixData
 * @typedef {{kind: typeof ARTIFACT_KINDS[number], message: string, alt: string, refs: string[],
 *   data: TableData | FlowData | BeforeAfterData | MatrixData}} Artifact
 * @typedef {{
 *   fp?: string, lens: Lens, kind: string, topic: string, anchors: string[],
 *   title: string, rationale: string, body: string,
 *   evidence: Evidence[], effort: Effort, confidence: Confidence, confidence_why: string,
 *   doc_impact?: string[], delivery_risk?: DeliveryRisk, artifacts?: Artifact[], provenance: Provenance,
 *   impact?: number, impact_why?: string, risk?: number, category?: typeof CATEGORIES[number],
 *   predicted_verdict?: typeof VERDICTS[number], predicted_why?: string
 * }} Candidate
 * @typedef {Candidate & {
 *   fp: string, status: Status, reason?: Reason, note?: string, merged_into?: string,
 *   external_ref?: string, external_url?: string, decided_by?: string, decided_at?: string,
 *   score?: number, score_parts?: ScoreParts, band?: typeof BANDS[number], mvp?: true, mvp_rule?: typeof MVP_RULES[number],
 *   mvp_why?: string, predicted_by?: string, pretriaged_by?: string
 * }} Proposal
 * @typedef {{ok: true, value: Candidate} | {ok: false, why: string}} Validation
 */

/** An error the CLI turns into an exit code; `detail` (if any) is printed as JSON on stdout. */
export class DowserError extends Error {
  /**
   * @param {string} message
   * @param {number} [code] 2 bad input / refused move, 3 store or connection unavailable
   * @param {Record<string, unknown>} [detail]
   */
  constructor(message, code = 2, detail) {
    super(message);
    this.name = 'DowserError';
    this.code = code;
    this.detail = detail;
  }
}

/** A refused status move (illegal per TRANSITIONS, or stale CAS). Exit 2; carries the current status. */
export class MoveRefused extends DowserError {
  /**
   * @param {string} message
   * @param {{fp: string, current: string, to: string, from?: string}} info
   */
  constructor(message, info) {
    super(message, 2, { error: 'refused', ...info });
    this.name = 'MoveRefused';
    this.fp = info.fp;
    this.current = info.current;
    this.to = info.to;
  }
}

/**
 * @param {readonly string[]} list
 * @param {unknown} v
 * @returns {boolean}
 */
export const isOneOf = (list, v) => typeof v === 'string' && list.includes(v);

/**
 * True when `from -> to` is a legal move.
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
export function canMove(from, to) {
  return isOneOf(STATUSES, from) && /** @type {readonly string[]} */ (TRANSITIONS[/** @type {Status} */ (from)]).includes(to);
}

const CANDIDATE_KEYS = ['fp', 'lens', 'kind', 'topic', 'anchors', 'title', 'rationale', 'body', 'evidence', 'effort',
  'confidence', 'confidence_why', 'doc_impact', 'delivery_risk', 'artifacts', 'provenance',
  'impact', 'impact_why', 'risk', 'category', 'predicted_verdict', 'predicted_why'];
/** Triage fields the store owns; a candidate line that carries one is refused. */
export const STORE_OWNED = ['status', 'reason', 'note', 'merged_into', 'external_ref', 'external_url', 'decided_by', 'decided_at'];
/**
 * scan-finding/1 fields the local store computes (score, the run's slot allocation, who predicted, a machine
 * pre-triage). A propose line that carries one is refused; a pushed record (wire mode) carries them.
 */
export const COMPUTED_KEYS = ['score', 'score_parts', 'band', 'mvp', 'mvp_rule', 'mvp_why', 'predicted_by', 'pretriaged_by'];

/**
 * The path of the first `null` inside `v`, or undefined.
 * @param {unknown} v
 * @param {string} at
 * @returns {string | undefined}
 */
function findNull(v, at) {
  if (v === null) return at;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const p = findNull(v[i], `${at}[${i}]`); if (p) return p; }
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) { const p = findNull(x, at ? `${at}.${k}` : k); if (p) return p; }
  }
  return undefined;
}

/** @param {unknown} v */
const str = (v) => typeof v === 'string' && v.trim().length > 0;
/** @param {unknown} v */
const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const strList = (v) => Array.isArray(v) && v.every(str);
/** @param {unknown} v */
const posNum = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
/**
 * @param {Record<string, unknown>} o
 * @param {string[]} allowed
 */
const extraKey = (o, allowed) => Object.keys(o).find((k) => !allowed.includes(k));

/**
 * The `## ` section headings present in a Markdown body, in order.
 * @param {string} body
 * @returns {string[]}
 */
export function bodySections(body) {
  return [...body.matchAll(/^##[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)].map((m) => m[1].trim());
}

/** @param {unknown} v @param {number} max */
const tooLong = (v, max) => typeof v === 'string' && v.length > max;
/**
 * True when `v` parses as an absolute `https:` URL.
 * @param {unknown} v
 */
export function isHttpsUrl(v) {
  if (typeof v !== 'string') return false;
  try { return new URL(v).protocol === 'https:'; } catch { return false; }
}

/**
 * Why an optional string list (`doc_impact`, `effort.basis`) breaks the list caps, or undefined.
 * @param {string} at
 * @param {unknown} v
 * @returns {string | undefined}
 */
function listProblem(at, v) {
  if (!Array.isArray(v)) return undefined;
  if (v.length > FIELD_LIMITS.list) return `${at}:at most ${FIELD_LIMITS.list} items`;
  const i = v.findIndex((x) => tooLong(x, FIELD_LIMITS.item));
  return i >= 0 ? `${at}[${i}]:longer than ${FIELD_LIMITS.item} chars` : undefined;
}

/** @param {unknown} v @param {number} max */
const short = (v, max) => str(v) && /** @type {string} */ (v).length <= max && !/[\r\n]/.test(/** @type {string} */ (v));
/** @param {unknown} v @param {number} maxItems @param {number} maxLen */
const shortList = (v, maxItems, maxLen) => Array.isArray(v) && v.length > 0 && v.length <= maxItems && v.every((x) => short(x, maxLen));

/**
 * Why `artifacts` is invalid, or undefined. Each artifact is one supporting view: a one-line message, a text
 * alternative, the refs of the card's own evidence it was drawn from, and kind-specific data within the caps.
 * @param {unknown} list
 * @param {string[]} evidenceRefs
 * @returns {string | undefined}
 */
export function artifactsProblem(list, evidenceRefs) {
  const L = ARTIFACT_LIMITS;
  if (!Array.isArray(list) || list.length === 0) return 'artifacts:must be a non-empty array (omit when none)';
  if (list.length > L.perCard) return `artifacts:at most ${L.perCard} per card`;
  for (let i = 0; i < list.length; i++) {
    const at = `artifacts[${i}]`;
    const a = list[i];
    if (!obj(a)) return `${at}:not an object`;
    const x = extraKey(a, ['kind', 'message', 'alt', 'refs', 'data']);
    if (x) return `${at}:unknown field ${x}`;
    if (!isOneOf(ARTIFACT_KINDS, a.kind)) return `${at}.kind:must be one of ${ARTIFACT_KINDS.join('|')}`;
    if (!short(a.message, L.message)) return `${at}.message:one line, at most ${L.message} chars`;
    if (!str(a.alt) || /** @type {string} */ (a.alt).length > L.alt) return `${at}.alt:required, at most ${L.alt} chars`;
    if (!strList(a.refs) || /** @type {string[]} */ (a.refs).length === 0) return `${at}.refs:at least one evidence ref`;
    if (/** @type {string[]} */ (a.refs).length > FIELD_LIMITS.evidence) return `${at}.refs:at most ${FIELD_LIMITS.evidence} refs`;
    const stray = /** @type {string[]} */ (a.refs).find((r) => !evidenceRefs.includes(r));
    if (stray) return `${at}.refs:${stray} is not in this card's evidence`;
    if (!obj(a.data)) return `${at}.data:required`;
    const d = /** @type {Record<string, unknown>} */ (a.data);
    if (a.kind === 'table') {
      const dx = extraKey(d, ['columns', 'rows', 'highlight']);
      if (dx) return `${at}.data:unknown field ${dx}`;
      if (!shortList(d.columns, L.tableColumns, L.label)) return `${at}.data.columns:1-${L.tableColumns} labels of at most ${L.label} chars`;
      const n = /** @type {string[]} */ (d.columns).length;
      if (!Array.isArray(d.rows) || d.rows.length === 0 || d.rows.length > L.tableRows) return `${at}.data.rows:1-${L.tableRows} rows`;
      const bad = d.rows.findIndex((r) => !Array.isArray(r) || r.length !== n || !r.every((c) => typeof c === 'string' && c.length <= L.cell && !/[\r\n]/.test(c)));
      if (bad >= 0) return `${at}.data.rows[${bad}]:must have ${n} one-line cells of at most ${L.cell} chars`;
      if (d.highlight !== undefined && !(Array.isArray(d.highlight) && d.highlight.length > 0
        && d.highlight.every((h) => Number.isInteger(h) && h >= 0 && h < /** @type {unknown[]} */ (d.rows).length))) {
        return `${at}.data.highlight:row indexes (omit when none)`;
      }
    } else if (a.kind === 'flow') {
      const dx = extraKey(d, ['steps']);
      if (dx) return `${at}.data:unknown field ${dx}`;
      if (!Array.isArray(d.steps) || d.steps.length < 2 || d.steps.length > L.flowSteps) return `${at}.data.steps:2-${L.flowSteps} steps`;
      for (let s = 0; s < d.steps.length; s++) {
        const st = d.steps[s];
        if (!obj(st) || extraKey(st, ['label', 'mark'])) return `${at}.data.steps[${s}]:{label, mark?}`;
        if (!short(st.label, L.label)) return `${at}.data.steps[${s}].label:at most ${L.label} chars`;
        if (st.mark !== undefined && !isOneOf(FLOW_MARKS, st.mark)) return `${at}.data.steps[${s}].mark:must be one of ${FLOW_MARKS.join('|')}`;
      }
    } else if (a.kind === 'before-after') {
      const dx = extraKey(d, ['measure', 'before', 'after']);
      if (dx) return `${at}.data:unknown field ${dx}`;
      if (!short(d.measure, L.label)) return `${at}.data.measure:at most ${L.label} chars`;
      if (!shortList(d.before, L.sideLines, L.cell)) return `${at}.data.before:1-${L.sideLines} lines of at most ${L.cell} chars`;
      if (!shortList(d.after, L.sideLines, L.cell)) return `${at}.data.after:1-${L.sideLines} lines of at most ${L.cell} chars`;
    } else {
      const dx = extraKey(d, ['rows', 'columns', 'cells']);
      if (dx) return `${at}.data:unknown field ${dx}`;
      if (!shortList(d.rows, L.matrixRows, L.label)) return `${at}.data.rows:1-${L.matrixRows} labels of at most ${L.label} chars`;
      if (!shortList(d.columns, L.matrixColumns, L.label)) return `${at}.data.columns:1-${L.matrixColumns} labels of at most ${L.label} chars`;
      const nr = /** @type {string[]} */ (d.rows).length;
      const nc = /** @type {string[]} */ (d.columns).length;
      if (!Array.isArray(d.cells) || d.cells.length !== nr) return `${at}.data.cells:one row of cells per row label`;
      for (let r = 0; r < nr; r++) {
        const row = d.cells[r];
        if (!Array.isArray(row) || row.length !== nc) return `${at}.data.cells[${r}]:one cell per column`;
        for (let c = 0; c < nc; c++) {
          const cell = row[c];
          if (!obj(cell) || extraKey(cell, ['v', 'level'])) return `${at}.data.cells[${r}][${c}]:{v, level?}`;
          if (typeof cell.v !== 'string' || cell.v.length > L.label) return `${at}.data.cells[${r}][${c}].v:a string of at most ${L.label} chars`;
          if (cell.level !== undefined && ![0, 1, 2, 3].includes(/** @type {number} */ (cell.level))) return `${at}.data.cells[${r}][${c}].level:0-3 (omit when none)`;
        }
      }
    }
  }
  return undefined;
}

/**
 * Validates one candidate line (a `dowser-proposal/1` record without the store-owned triage fields).
 * Checks shape and enums, title <= 80 and the FIELD_LIMITS caps, the five body sections, a quote on every
 * code/doc evidence, an evidence `url` that is https, no `null` anywhere, no 0 for unmeasured numbers. It does not check `kind` against the lens's kinds (fingerprint does).
 * `opts.wire` checks a pushed record instead (forge-mcp-2): code/doc evidence carries `quote` OR `quote_sha`
 * (16 lowercase hex, `quoteSha` in fingerprint.mjs), for a team that withholds source lines (`quotes=omit`).
 * `quote_sha` is an evidence key only in wire mode; every other rule is the same.
 * @param {unknown} input
 * @param {{wire?: boolean}} [opts]
 * @returns {Validation}
 */
export function validateCandidate(input, opts = {}) {
  const wire = opts.wire === true;
  /** @param {string} why @returns {{ok: false, why: string}} */
  const no = (why) => ({ ok: false, why });
  if (!obj(input)) return no('not-an-object');
  const o = /** @type {Record<string, unknown>} */ (input);
  const nul = findNull(o, '');
  if (nul) return no(`null-at:${nul} (omit the key instead)`);
  const owned = Object.keys(o).find((k) => STORE_OWNED.includes(k));
  if (owned) return no(`store-owned-field:${owned}`);
  if (!wire) {
    const computed = Object.keys(o).find((k) => COMPUTED_KEYS.includes(k));
    if (computed) return no(`store-computed-field:${computed} (the store computes it; omit it)`);
  }
  const extra = extraKey(o, wire ? [...CANDIDATE_KEYS, ...COMPUTED_KEYS] : CANDIDATE_KEYS);
  if (extra) return no(`unknown-field:${extra}`);

  if (!isOneOf(LENSES, o.lens)) return no(`lens:must be one of ${LENSES.join('|')}`);
  const F = FIELD_LIMITS;
  /** @param {string} at @param {unknown} v @param {number} max */
  const long = (at, v, max) => (tooLong(v, max) ? `${at}:longer than ${max} chars` : undefined);
  if (!str(o.kind)) return no('kind:required');
  const kl = long('kind', o.kind, F.kind); if (kl) return no(kl);
  if (!str(o.topic)) return no('topic:required');
  const tl = long('topic', o.topic, F.topic); if (tl) return no(tl);
  if (!Array.isArray(o.anchors) || !o.anchors.every(str)) return no('anchors:must be an array of non-empty strings');
  if (o.anchors.length > F.anchors) return no(`anchors:at most ${F.anchors} items`);
  const longAnchor = o.anchors.findIndex((a) => tooLong(a, F.anchor));
  if (longAnchor >= 0) return no(`anchors[${longAnchor}]:longer than ${F.anchor} chars`);

  if (!str(o.title)) return no('title:required');
  if (/** @type {string} */ (o.title).length > TITLE_MAX) return no(`title:longer than ${TITLE_MAX} chars`);
  if (/[\r\n]/.test(/** @type {string} */ (o.title))) return no('title:must be one line');
  if (!str(o.rationale)) return no('rationale:required');
  const rl = long('rationale', o.rationale, F.rationale); if (rl) return no(rl);
  if (!str(o.body)) return no('body:required');
  const bl = long('body', o.body, F.body); if (bl) return no(bl);
  const have = bodySections(/** @type {string} */ (o.body)).map((s) => s.toLowerCase());
  const missing = BODY_SECTIONS.filter((s) => !have.includes(s.toLowerCase()));
  if (missing.length) return no(`body:missing section(s) ${missing.map((s) => `## ${s}`).join(', ')}`);

  if (!Array.isArray(o.evidence) || o.evidence.length === 0) return no('evidence:at least one item required');
  if (o.evidence.length > F.evidence) return no(`evidence:at most ${F.evidence} items`);
  for (let i = 0; i < o.evidence.length; i++) {
    const e = o.evidence[i];
    if (!obj(e)) return no(`evidence[${i}]:not an object`);
    const ex = extraKey(e, wire ? ['type', 'ref', 'quote', 'quote_sha', 'url', 'role'] : ['type', 'ref', 'quote', 'url', 'role']);
    if (ex) return no(`evidence[${i}]:unknown field ${ex}`);
    if (!isOneOf(EVIDENCE_TYPES, e.type)) return no(`evidence[${i}].type:must be one of ${EVIDENCE_TYPES.join('|')}`);
    if (!str(e.ref)) return no(`evidence[${i}].ref:required`);
    const el = long(`evidence[${i}].ref`, e.ref, F.ref) ?? long(`evidence[${i}].quote`, e.quote, F.quote) ?? long(`evidence[${i}].url`, e.url, F.url);
    if (el) return no(el);
    if (e.quote_sha !== undefined) {
      if (typeof e.quote_sha !== 'string' || !QUOTE_SHA_RE.test(e.quote_sha)) return no(`evidence[${i}].quote_sha:must be 16 lowercase hex chars`);
      if (!isOneOf(QUOTED_TYPES, e.type)) return no(`evidence[${i}].quote_sha:only on ${QUOTED_TYPES.join('|')} evidence`);
    }
    if (isOneOf(QUOTED_TYPES, e.type) && !str(e.quote) && !(wire && e.quote_sha !== undefined)) {
      return no(`evidence[${i}].quote:required for ${e.type} evidence${wire ? ' (or quote_sha)' : ''}`);
    }
    if (e.quote !== undefined && (typeof e.quote !== 'string' || e.quote.length === 0)) return no(`evidence[${i}].quote:must be a non-empty string (omit it when there is none)`);
    if (e.url !== undefined && !str(e.url)) return no(`evidence[${i}].url:must be a non-empty string`);
    if (e.url !== undefined && !isHttpsUrl(e.url)) return no(`evidence[${i}].url:must be an https:// URL`);
    if (e.role !== undefined && !isOneOf(EVIDENCE_ROLES, e.role)) return no(`evidence[${i}].role:must be one of ${EVIDENCE_ROLES.join('|')}`);
    if (e.role !== undefined && !isOneOf(QUOTED_TYPES, e.type)) return no(`evidence[${i}].role:only on ${QUOTED_TYPES.join('|')} evidence`);
  }

  if (!obj(o.effort)) return no('effort:required');
  const ef = /** @type {Record<string, unknown>} */ (o.effort);
  const efx = extraKey(ef, ['size', 'days_low', 'days_high', 'basis', 'score']);
  if (efx) return no(`effort:unknown field ${efx}`);
  if (!isOneOf(SIZES, ef.size)) return no(`effort.size:must be one of ${SIZES.join('|')}`);
  if (ef.score !== undefined && !scale10(ef.score)) return no('effort.score:an integer 1-10 (omit it to default from size)');
  if (ef.days_low !== undefined && !posNum(ef.days_low)) return no('effort.days_low:must be > 0 (omit when unmeasured)');
  if (ef.days_high !== undefined && !posNum(ef.days_high)) return no('effort.days_high:must be > 0 (omit when unmeasured)');
  if (typeof ef.days_low === 'number' && typeof ef.days_high === 'number' && ef.days_low > ef.days_high) return no('effort:days_low > days_high');
  if (ef.basis !== undefined && !strList(ef.basis)) return no('effort.basis:must be an array of strings');
  const efl = listProblem('effort.basis', ef.basis); if (efl) return no(efl);

  if (!isOneOf(CONFIDENCES, o.confidence)) return no(`confidence:must be one of ${CONFIDENCES.join('|')}`);
  if (!str(o.confidence_why)) return no('confidence_why:required');
  const cl = long('confidence_why', o.confidence_why, F.confidence_why); if (cl) return no(cl);

  if (o.doc_impact !== undefined && !strList(o.doc_impact)) return no('doc_impact:must be an array of strings');
  const dl = listProblem('doc_impact', o.doc_impact); if (dl) return no(dl);
  if (o.delivery_risk !== undefined) {
    if (!obj(o.delivery_risk)) return no('delivery_risk:must be an object');
    const dr = /** @type {Record<string, unknown>} */ (o.delivery_risk);
    const drx = extraKey(dr, ['blast', 'bus_factor']);
    if (drx) return no(`delivery_risk:unknown field ${drx}`);
    if (!isOneOf(BLASTS, dr.blast)) return no(`delivery_risk.blast:must be one of ${BLASTS.join('|')}`);
    if (dr.bus_factor !== undefined && !(Number.isInteger(dr.bus_factor) && /** @type {number} */ (dr.bus_factor) >= 1)) {
      return no('delivery_risk.bus_factor:must be an integer >= 1 (omit when not computed)');
    }
  }

  if (o.artifacts !== undefined) {
    const why = artifactsProblem(o.artifacts, /** @type {Record<string, unknown>[]} */ (o.evidence).map((e) => String(e.ref)));
    if (why) return no(why);
  }

  if (!obj(o.provenance)) return no('provenance:required');
  const pv = /** @type {Record<string, unknown>} */ (o.provenance);
  const pvx = extraKey(pv, ['lens_version', 'model', 'harness', 'run_id', 'focus']);
  if (pvx) return no(`provenance:unknown field ${pvx}`);
  if (!str(pv.lens_version)) return no('provenance.lens_version:required');
  for (const k of ['model', 'harness', 'run_id', 'focus']) {
    if (pv[k] !== undefined && !str(pv[k])) return no(`provenance.${k}:must be a non-empty string`);
  }
  if (pv.focus !== undefined && !FOCUS_RE.test(String(pv.focus))) return no('provenance.focus:must be goal:<...> or area:<...>');
  for (const k of ['lens_version', 'model', 'harness', 'run_id', 'focus']) {
    const pl = long(`provenance.${k}`, pv[k], F.provenance); if (pl) return no(pl);
  }
  if (o.fp !== undefined && !(typeof o.fp === 'string' && /^[0-9a-f]{16}$/.test(o.fp))) return no('fp:must be 16 lowercase hex (or omitted)');

  const sf = findingProblem(o);
  if (sf) return no(sf);
  if (wire) {
    const cf = computedProblem(o);
    if (cf) return no(cf);
  }
  return { ok: true, value: /** @type {Candidate} */ (/** @type {unknown} */ (o)) };
}

/** @param {unknown} v */
const scale10 = (v) => Number.isInteger(v) && /** @type {number} */ (v) >= 1 && /** @type {number} */ (v) <= 10;

/**
 * Why the judge-written scan-finding/1 fields are invalid, or undefined. `impact` needs its one-line `impact_why`.
 * @param {Record<string, unknown>} o
 * @returns {string | undefined}
 */
function findingProblem(o) {
  const F = FIELD_LIMITS;
  if (o.impact !== undefined && !scale10(o.impact)) return 'impact:an integer 1-10 (omit when not judged)';
  if (o.impact !== undefined && o.impact_why === undefined) return 'impact_why:required with impact (one line, the reason for the number)';
  if (o.impact_why !== undefined && !short(o.impact_why, F.impact_why)) return `impact_why:one line, at most ${F.impact_why} chars`;
  if (o.risk !== undefined && !scale10(o.risk)) return 'risk:an integer 1-10, the risk of making the change (omit to default from delivery_risk.blast)';
  if (o.category !== undefined && !isOneOf(CATEGORIES, o.category)) return `category:must be one of ${CATEGORIES.join('|')}`;
  if (o.predicted_verdict !== undefined && !isOneOf(VERDICTS, o.predicted_verdict)) return `predicted_verdict:must be one of ${VERDICTS.join('|')}`;
  if (o.predicted_why !== undefined && !(str(o.predicted_why) && /** @type {string} */ (o.predicted_why).length <= F.predicted_why)) {
    return `predicted_why:at most ${F.predicted_why} chars`;
  }
  if (o.predicted_why !== undefined && o.predicted_verdict === undefined) return 'predicted_why:goes with predicted_verdict';
  return undefined;
}

/**
 * Why the store-computed fields of a pushed record are invalid, or undefined (wire mode only).
 * @param {Record<string, unknown>} o
 * @returns {string | undefined}
 */
function computedProblem(o) {
  const F = FIELD_LIMITS;
  if (o.score !== undefined && !(typeof o.score === 'number' && Number.isFinite(o.score) && o.score > 0 && o.score <= 100)) return 'score:a number above 0, at most 100';
  if (o.score_parts !== undefined) {
    if (o.score === undefined) return 'score_parts:goes with score';
    if (!obj(o.score_parts)) return 'score_parts:must be an object';
    const sp = /** @type {Record<string, unknown>} */ (o.score_parts);
    const x = extraKey(sp, [...SCORE_PART_KEYS]) ?? SCORE_PART_KEYS.find((k) => sp[k] === undefined);
    if (x) return `score_parts:${x} is unknown or missing`;
    if (!str(sp.formula)) return 'score_parts.formula:required';
    if (!isOneOf(SCORE_FORMULAS, sp.formula)) return `score_parts.formula:must be one of ${SCORE_FORMULAS.join('|')}`;
    for (const k of ['impact', 'confidence_w', 'effort_div', 'risk_factor']) {
      if (typeof sp[k] !== 'number' || !Number.isFinite(sp[k])) return `score_parts.${k}:must be a number`;
    }
    // the inbox sorts on score: it must be the number its own breakdown, on the record's own impact, produces
    if (o.impact !== undefined && sp.impact !== o.impact) return 'score_parts.impact:must equal impact';
    const n = /** @type {Record<string, number>} */ (sp);
    if (!(n.effort_div > 0)) return 'score_parts.effort_div:must be above 0';
    const expect = Math.round(((10 * n.impact * n.confidence_w) / n.effort_div) * n.risk_factor * 10) / 10;
    // effort_div travels rounded to 3 decimals, so allow the rounding that adds
    if (Math.abs(expect - /** @type {number} */ (o.score)) > 0.1 + 1e-9) return `score:does not match score_parts (${sp.formula} gives ${expect})`;
  }
  if (o.band !== undefined && !isOneOf(BANDS, o.band)) return `band:must be one of ${BANDS.join('|')}`;
  if (o.mvp !== undefined && o.mvp !== true) return 'mvp:true on a lens\'s top finding (omit otherwise)';
  if (o.mvp_rule !== undefined && !isOneOf(MVP_RULES, o.mvp_rule)) return `mvp_rule:must be one of ${MVP_RULES.join('|')}`;
  if (o.mvp_why !== undefined && !short(o.mvp_why, F.mvp_why)) return `mvp_why:one line, at most ${F.mvp_why} chars`;
  if (o.mvp_rule === 'override' && o.mvp_why === undefined) return 'mvp_why:required when mvp_rule is override';
  if (o.predicted_by !== undefined && !short(o.predicted_by, F.provenance)) return `predicted_by:one line, at most ${F.provenance} chars`;
  if (o.pretriaged_by !== undefined && !(typeof o.pretriaged_by === 'string' && DECIDER_RE.test(o.pretriaged_by))) return 'pretriaged_by:a decider <kind>:<name>';
  return undefined;
}

/**
 * The slice a proposal's trust is kept in (scan-finding/1 autonomy ladder): `<category>|<lens>|<risk_class>|<size>`,
 * an absent part written `-`. Dowser has no risk_class vocabulary of its own, so that part is always `-`.
 * @param {{category?: string, lens: string, effort?: {size?: string}}} p
 * @returns {string}
 */
export function sliceKey(p) {
  return `${p.category ?? '-'}|${p.lens}|-|${p.effort?.size ?? '-'}`;
}

/** @param {unknown} s @param {number} n */
const clipText = (s, n) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** The longest value one facts row shows: the table stays far inside Jira's description cap. */
export const FACT_MAX = 300;

/**
 * The facts table the Jira issue (and the accept preview) opens with: label/value rows, in order, only the rows the
 * card has values for. Impact; Score with its breakdown in one line ("unscored" when the card has none); Confidence
 * and why; Effort (n/10, size, days range); Risk (n/10, blast); Lens / kind; "MVP of the <lens> lens" when it is.
 * @param {Record<string, any>} card  a proposal record or a Forge card
 * @param {Record<string, string>} [lensNames]  lens id -> display name (default: the id)
 * @returns {{label: string, value: string}[]}
 */
export function factsOf(card, lensNames = {}) {
  /** @type {{label: string, value: string}[]} */
  const rows = [];
  const lens = lensNames[card.lens] ?? String(card.lens);
  if (scale10(card.impact)) rows.push({ label: 'Impact', value: clipText(`${card.impact}/10${card.impact_why ? ` - ${card.impact_why}` : ''}`, FACT_MAX) });
  const sp = card.score_parts;
  if (typeof card.score === 'number') {
    const parts = obj(sp) ? ` = 10 x impact ${sp.impact} x confidence ${sp.confidence_w} / effort ${sp.effort_div} x risk ${sp.risk_factor} (${sp.formula})` : '';
    rows.push({ label: 'Score', value: clipText(`${card.score}${parts}`, FACT_MAX) });
  } else {
    rows.push({ label: 'Score', value: 'unscored (no impact or effort judged)' });
  }
  if (isOneOf(CONFIDENCES, card.confidence)) {
    const c = String(card.confidence);
    rows.push({ label: 'Confidence', value: clipText(`${c[0].toUpperCase()}${c.slice(1)}${card.confidence_why ? ` - ${card.confidence_why}` : ''}`, FACT_MAX) });
  }
  const ef = obj(card.effort) ? card.effort : undefined;
  if (ef) {
    const days = posNum(ef.days_low) && posNum(ef.days_high) ? `, ${ef.days_low}-${ef.days_high} days` : posNum(ef.days_high) ? `, up to ${ef.days_high} days` : '';
    const head = scale10(ef.score) ? `${ef.score}/10 (${ef.size}${days})` : `${ef.size}${days}`;
    rows.push({ label: 'Effort', value: clipText(head, FACT_MAX) });
  }
  const blast = obj(card.delivery_risk) ? card.delivery_risk.blast : undefined;
  if (scale10(card.risk)) rows.push({ label: 'Risk', value: `${card.risk}/10${blast ? ` (blast ${blast})` : ''}` });
  else if (blast) rows.push({ label: 'Risk', value: `blast ${blast}` });
  rows.push({ label: 'Lens / kind', value: clipText(`${lens} / ${card.kind}`, FACT_MAX) });
  if (card.mvp === true) rows.push({ label: 'MVP', value: clipText(`MVP of the ${lens} lens`, FACT_MAX) });
  return rows;
}

/**
 * The card body's `## ` sections in order, `{heading, text}` (text trimmed; the text before the first heading is
 * dropped). A body without headings is one section headed ''.
 * @param {unknown} body
 * @returns {{heading: string, text: string}[]}
 */
export function bodyParts(body) {
  const src = String(body ?? '');
  const parts = src.split(/^##[ \t]+(.+?)[ \t]*#*[ \t]*$/m);
  if (parts.length === 1) return src.trim() ? [{ heading: '', text: src.trim() }] : [];
  /** @type {{heading: string, text: string}[]} */
  const out = [];
  for (let i = 1; i < parts.length; i += 2) out.push({ heading: parts[i].trim(), text: String(parts[i + 1] ?? '').trim() });
  return out;
}

const BENEFIT_RE = /^expected (impact|benefit)$/i;
const FLOW_RE = /^(flow|steps|how to reproduce|reproduce)$/i;

/**
 * The outline the Jira issue (and the accept preview) is laid out by, so a person sees first what doing it buys and
 * where to look: `benefit` (the judged impact with why, then the body's "Expected impact"), `where` (every place
 * the card names: its code and doc evidence refs, with the web link a Forge card carries, then anchors no evidence
 * ref already covers) and `steps` (the body's "Flow": the user path for a defect, the build order for a proposal),
 * then `rest`, the remaining body sections as Markdown ("Description" shown as "Details"). Absent parts are omitted.
 * @param {Record<string, any>} card  a proposal record or a Forge card
 * @returns {{benefit?: {impact?: string, text?: string}, where?: {ref: string, link?: string}[], steps?: string, rest: string}}
 */
export function issueOutline(card) {
  const sections = bodyParts(card.body);
  const benefitText = sections.find((s) => BENEFIT_RE.test(s.heading))?.text;
  const steps = sections.find((s) => FLOW_RE.test(s.heading))?.text;
  const rest = sections
    .filter((s) => !BENEFIT_RE.test(s.heading) && !FLOW_RE.test(s.heading))
    .map((s) => (s.heading ? `## ${/^description$/i.test(s.heading) ? 'Details' : s.heading}\n${s.text}` : s.text))
    .join('\n\n');
  const impact = scale10(card.impact) ? `${card.impact}/10${card.impact_why ? ` - ${card.impact_why}` : ''}` : undefined;
  /** @type {{ref: string, link?: string}[]} */
  const where = [];
  const seen = new Set();
  for (const e of Array.isArray(card.evidence) ? card.evidence : []) {
    if (!obj(e) || (e.type !== 'code' && e.type !== 'doc') || !str(e.ref) || seen.has(e.ref)) continue;
    seen.add(e.ref);
    where.push(str(e.link) ? { ref: e.ref, link: e.link } : { ref: e.ref });
  }
  const covered = (/** @type {string} */ a) => [...seen].some((r) => r.split(/[:#]/)[0] === a.split('#')[0]);
  for (const a of Array.isArray(card.anchors) ? card.anchors : []) if (str(a) && !covered(a) && !seen.has(a)) { seen.add(a); where.push({ ref: a }); }
  /** @type {{benefit?: {impact?: string, text?: string}, where?: {ref: string, link?: string}[], steps?: string, rest: string}} */
  const out = { rest };
  if (impact || benefitText) out.benefit = { ...(impact ? { impact: clipText(impact, FACT_MAX) } : {}), ...(benefitText ? { text: benefitText } : {}) };
  if (where.length) out.where = where;
  if (steps) out.steps = steps;
  return out;
}

/**
 * Checks a triage decision's fields: a reject needs a reason code, `other` needs a note.
 * @param {{to: string, reason?: string, note?: string}} d
 * @returns {string | undefined} why it is invalid, or undefined
 */
export function decisionProblem({ to, reason, note }) {
  if (reason !== undefined && !isOneOf(REASONS, reason)) return `reason must be one of ${REASONS.join('|')}`;
  if (to === 'rejected' && reason === undefined) return 'a reject needs --reason';
  if (reason === 'other' && !str(note)) return 'reason other needs --note';
  return undefined;
}

/**
 * The resurfacing predicate (D4), pure. `then` is the evidence when the item entered its current status,
 * `now` the evidence after this proposal's refs were appended.
 *  - snoozed: any new evidence key (now.refs > then.refs);
 *  - dropped: any new evidence key (a retry after a failed verify);
 *  - rejected: a NEW evidence type AND now.refs >= 2 x then.refs;
 *  - any other status never resurfaces.
 * @param {string} status
 * @param {{refs: number, types: string[]}} then
 * @param {{refs: number, types: string[]}} now
 * @returns {{resurface: boolean, rule: string}}
 */
export function resurfaces(status, then, now) {
  if (status === 'snoozed' || status === 'dropped') {
    return { resurface: now.refs > then.refs, rule: `${status}:refs ${then.refs}->${now.refs}` };
  }
  if (status === 'rejected') {
    const newTypes = now.types.filter((t) => !then.types.includes(t));
    const doubled = now.refs >= 2 * then.refs;
    return {
      resurface: newTypes.length > 0 && doubled,
      rule: `rejected:new-types [${newTypes.join(',')}] refs ${then.refs}->${now.refs} (needs >= ${2 * then.refs})`,
    };
  }
  return { resurface: false, rule: `${status}:never` };
}

/**
 * Overrules (distinct cards a person kept although an accepted rule held them) that list the rule for retirement:
 * the skill's `rules offer` lists it under `retire` and Forge's Learning tab lists it first. A person retires it.
 */
export const RETIRE_OVERRULES = 2;

/**
 * The rule that holds a card back at propose (tiger triage-memory C3: a team's no binds in the store, not only in
 * the prompt), or undefined. A predicate holds a card of its lens when EVERY one of its tokens is among the card's
 * topic tokens: an accepted rule `{opportunity, [telemetry]}` holds `telemetry-opt-in-banner`, a direction exclude
 * `billing export` holds `billing-export-csv`. A predicate with no tokens holds nothing. The first match wins, in
 * the order given. A predicate with `anchors` (a rule formed from confirmed re-wordings, L1) also needs every one of
 * them among the card's normalized anchors. Pure: the caller computes the tokens (predict.mjs topicTokens) and
 * chooses the predicates.
 * @param {{lens: string, tokens: readonly string[], anchors?: readonly string[]}} card
 * @param {readonly {id: string, lens: string, tokens: readonly string[], anchors?: readonly string[]}[]} predicates
 * @returns {string | undefined}
 */
export function heldBy(card, predicates) {
  const mine = new Set(card.tokens);
  const at = new Set(card.anchors ?? []);
  for (const p of predicates) {
    if (p.lens === card.lens && p.tokens.length > 0 && p.tokens.every((t) => mine.has(t)) && (p.anchors ?? []).every((a) => at.has(a))) return p.id;
  }
  return undefined;
}
