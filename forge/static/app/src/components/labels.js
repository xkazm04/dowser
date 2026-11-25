// UI copy and closed vocabularies the Custom UI renders. English only. Reason codes and their labels mirror
// skill/references/triage.md; lens names mirror the lens packs' `name` (skill/lenses/*.md). The reason, status,
// evidence and lens lists are tested against the server's (forge/test/ui-vocab.test.mjs).

export const LENSES = ['opportunity', 'ux-friction', 'doc-drift', 'security-cra'];
export const LENS_LABELS = {
  opportunity: 'Opportunity',
  'ux-friction': 'UX friction and wellbeing',
  'doc-drift': 'Doc drift',
  'security-cra': 'Security and CRA',
};

export const STATUSES = ['open', 'accepted', 'rejected', 'snoozed', 'merged'];
export const STATUS_LABELS = { open: 'Open', accepted: 'Accepted', rejected: 'Rejected', snoozed: 'Snoozed', merged: 'Merged' };
export const STATUS_APPEARANCE = { open: 'inprogress', accepted: 'success', rejected: 'removed', snoozed: 'moved', merged: 'default' };

/** The reject reason codes, exactly as the store and forge-mcp-2 know them (shared/model.mjs REASONS, same order). */
export const REASONS = [
  { code: 'false-positive', label: 'False positive', help: 'The evidence does not show what the card claims.' },
  { code: 'already-known', label: 'Already known', help: 'The team already tracks it or already decided it.' },
  { code: 'not-our-direction', label: 'Not our direction', help: 'True, but not where the product is going.' },
  { code: 'not-worth-it', label: 'Not worth it', help: 'True and in direction, but the gain does not pay for the cost.' },
  { code: 'wrong-size', label: 'Wrong size', help: 'The idea is right but it is scoped too big or too small to act on.' },
  { code: 'other', label: 'Other', help: 'None of the above. A note is required.' },
];
export const REASON_LABELS = Object.fromEntries(REASONS.map((r) => [r.code, r.label]));

export const EVIDENCE_LABELS = {
  code: 'Code', doc: 'Doc', git: 'Git', ticket: 'Ticket', page: 'Page', goal: 'Goal', dep: 'Dep', sarif: 'SARIF',
};

export const LEVEL_LABELS = { low: 'Low', medium: 'Medium', high: 'High' };

/** A Jira issue key such as SHOP-123. */
export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/;
export const DW_REF_RE = /^DW-[1-9][0-9]*$/;

/** @param {string | undefined} iso */
export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * "just now", "5 minutes ago", "3 hours ago", "2 days ago"; past a week the day itself.
 * @param {string | undefined} iso @param {number} [now]
 */
export function relativeTime(iso, now = Date.now()) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const min = Math.round((now - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${plural(min, 'minute')} ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${plural(h, 'hour')} ago`;
  const d = Math.round(h / 24);
  if (d <= 7) return `${plural(d, 'day')} ago`;
  return `on ${formatDay(iso)}`;
}

/** @param {number} n @param {string} one @param {string} [many] */
export function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * How a card changed in the push that grouped it (F8). The server sets `card.change` on open cards inside a
 * group; when it is absent the marker is derived: `reopened` wins; a card first seen at the group's push time
 * is new; otherwise its evidence grew.
 * @param {{change?: 'new' | 'grew' | 'reopened', reopened?: boolean, first_seen?: string}} card @param {{at: string}} group
 * @returns {'new' | 'grew' | 'reopened'}
 */
export function changeOf(card, group) {
  if (card.change === 'new' || card.change === 'grew' || card.change === 'reopened') return card.change;
  if (card.reopened) return 'reopened';
  if (!card.first_seen || !group.at) return 'new';
  return Date.parse(card.first_seen) >= Date.parse(group.at) ? 'new' : 'grew';
}
export const CHANGE_LABELS = { new: 'New', grew: 'Evidence grew', reopened: 'Reopened' };

/** The predicted verdict as the inbox says it. */
export const VERDICT_LABELS = { accept: 'Accept', reject: 'Reject', defer: 'Defer' };
export const MACHINE_DECIDER = 'machine:dowser';

const FACT_MAX = 300;
const scale10 = (v) => Number.isInteger(v) && v >= 1 && v <= 10;
const posNum = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const clipText = (s, n) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const strV = (v) => typeof v === 'string' && v.trim().length > 0;
const objV = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Mirror of `bodyParts` and `issueOutline` in skill/scripts/lib/model.mjs (the server builds the Jira issue from
 * that one; forge/test/ui-outline.test.mjs keeps the two equal). The card body's `## ` sections in order, `{heading, text}` (text trimmed; the text before the first heading is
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

/**
 * What the scan checked and what would change its verdict, in the producer's words: the `Method:` and `Falsified if:`
 * lines of the body's "Evaluation" section (scan-finding/1 evaluation lines), each as written after its label. A body
 * without an Evaluation section, or a section without those lines, answers `{}`; a line that is empty after its label
 * is left out.
 * @param {unknown} body
 * @returns {{method?: string, falsified?: string}}
 */
export function evaluationLines(body) {
  const section = bodyParts(body).find((s) => /^evaluation$/i.test(s.heading));
  if (!section) return {};
  /** @type {{method?: string, falsified?: string}} */
  const out = {};
  for (const line of section.text.split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s+)?(?:\*\*)?(method|falsified if)(?:\*\*)?\s*:(?:\*\*)?\s*(.*?)\s*$/i.exec(line);
    if (!m || !m[2]) continue;
    const key = m[1].toLowerCase() === 'method' ? 'method' : 'falsified';
    if (out[key] === undefined) out[key] = m[2];
  }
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
    if (!objV(e) || (e.type !== 'code' && e.type !== 'doc') || !strV(e.ref) || seen.has(e.ref)) continue;
    seen.add(e.ref);
    where.push(strV(e.link) ? { ref: e.ref, link: e.link } : { ref: e.ref });
  }
  const covered = (/** @type {string} */ a) => [...seen].some((r) => r.split(/[:#]/)[0] === a.split('#')[0]);
  for (const a of Array.isArray(card.anchors) ? card.anchors : []) if (strV(a) && !covered(a) && !seen.has(a)) { seen.add(a); where.push({ ref: a }); }
  /** @type {{benefit?: {impact?: string, text?: string}, where?: {ref: string, link?: string}[], steps?: string, rest: string}} */
  const out = { rest };
  if (impact || benefitText) out.benefit = { ...(impact ? { impact: clipText(impact, FACT_MAX) } : {}), ...(benefitText ? { text: benefitText } : {}) };
  if (where.length) out.where = where;
  if (steps) out.steps = steps;
  return out;
}

/**
 * The facts table the issue opens with: a line-for-line mirror of `factsOf` in skill/scripts/lib/model.mjs (the
 * server's forge/src/core/adf.mjs builds the real table from that one; this copy only feeds the accept preview).
 * @param {Record<string, any>} card
 * @returns {{label: string, value: string}[]}
 */
export function factsOf(card) {
  const rows = [];
  const lens = LENS_LABELS[card.lens] ?? String(card.lens);
  if (scale10(card.impact)) rows.push({ label: 'Impact', value: clipText(`${card.impact}/10${card.impact_why ? ` - ${card.impact_why}` : ''}`, FACT_MAX) });
  const sp = card.score_parts;
  if (typeof card.score === 'number') {
    const parts = sp && typeof sp === 'object' ? ` = 10 x impact ${sp.impact} x confidence ${sp.confidence_w} / effort ${sp.effort_div} x risk ${sp.risk_factor} (${sp.formula})` : '';
    rows.push({ label: 'Score', value: clipText(`${card.score}${parts}`, FACT_MAX) });
  } else {
    rows.push({ label: 'Score', value: 'unscored (no impact or effort judged)' });
  }
  if (['low', 'medium', 'high'].includes(card.confidence)) {
    const c = String(card.confidence);
    rows.push({ label: 'Confidence', value: clipText(`${c[0].toUpperCase()}${c.slice(1)}${card.confidence_why ? ` - ${card.confidence_why}` : ''}`, FACT_MAX) });
  }
  const ef = card.effort && typeof card.effort === 'object' ? card.effort : undefined;
  if (ef) {
    const days = posNum(ef.days_low) && posNum(ef.days_high) ? `, ${ef.days_low}-${ef.days_high} days` : posNum(ef.days_high) ? `, up to ${ef.days_high} days` : '';
    rows.push({ label: 'Effort', value: clipText(scale10(ef.score) ? `${ef.score}/10 (${ef.size}${days})` : `${ef.size}${days}`, FACT_MAX) });
  }
  const blast = card.delivery_risk && typeof card.delivery_risk === 'object' ? card.delivery_risk.blast : undefined;
  if (scale10(card.risk)) rows.push({ label: 'Risk', value: `${card.risk}/10${blast ? ` (blast ${blast})` : ''}` });
  else if (blast) rows.push({ label: 'Risk', value: `blast ${blast}` });
  rows.push({ label: 'Lens / kind', value: clipText(`${lens} / ${card.kind}`, FACT_MAX) });
  if (card.mvp === true) rows.push({ label: 'MVP', value: clipText(`MVP of the ${lens} lens`, FACT_MAX) });
  return rows;
}

/** "56.9 = 10 x impact 7 x confidence 0.95 / effort 1.111 x risk 0.95": the stored breakdown, never recomputed. */
export function scoreBreakdown(parts) {
  if (!parts || typeof parts !== 'object') return '';
  return `10 x impact ${parts.impact} x confidence ${parts.confidence_w} / effort ${parts.effort_div} x risk ${parts.risk_factor}`;
}

/**
 * The issue the accept will create, as a preview of what forge/src/core/adf.mjs `issueDescription` builds, in the
 * same order: the facts table, the rationale, the card body (rendered by the markdown subset in markdown.js), the
 * supporting views when there are any, an Evidence list, then "Proposed by Dowser (DW-n)". The server builds the
 * real issue (verdict.accept); this preview only mirrors it. `artifacts` is omitted when the card has none.
 * @param {{title: string, rationale?: string, body?: string, ref: string, evidence?: {type: string, ref: string, quote?: string}[], artifacts?: any[]}} card
 * @returns {{summary: string, facts: {label: string, value: string}[], rationale: string, benefit?: {impact?: string, text?: string}, where?: {ref: string, link?: string}[], steps?: string, body: string, evidence: {type: string, ref: string, quote?: string}[], artifacts?: any[]}}
 */
export function issuePreview(card) {
  const o = issueOutline(card);
  const preview = {
    summary: card.title, facts: factsOf(card), rationale: String(card.rationale ?? ''),
    ...(o.benefit ? { benefit: o.benefit } : {}), ...(o.where ? { where: o.where } : {}), ...(o.steps ? { steps: o.steps } : {}),
    body: o.rest, evidence: card.evidence ?? [],
  };
  return Array.isArray(card.artifacts) && card.artifacts.length > 0 ? { ...preview, artifacts: card.artifacts } : preview;
}

/**
 * How well an item's evidence stands, derived only from what the card carries: the number of distinct evidence
 * kinds (code, ticket, doc, ...), moved one step by the confidence the scan stated. 0 = no evidence at all.
 * @param {{evidence?: {type: string}[], confidence?: string}} card
 * @returns {{level: 0|1|2|3|4, label: string, count: number, kinds: number}}
 */
export function evidenceStrength(card) {
  const ev = card.evidence ?? [];
  const kinds = new Set(ev.map((e) => e.type)).size;
  if (ev.length === 0) return { level: 0, label: 'None', count: 0, kinds: 0 };
  const shift = card.confidence === 'high' ? 1 : card.confidence === 'low' ? -1 : 0;
  const level = /** @type {1|2|3|4} */ (Math.max(1, Math.min(4, kinds + shift)));
  return { level, label: STRENGTH_LABELS[level], count: ev.length, kinds };
}
export const STRENGTH_LABELS = ['None', 'Thin', 'Fair', 'Solid', 'Strong'];

/** The three ways to rate an accepted item once it has shipped (`outcome.record`). */
export const RATINGS = [
  { code: 'right', label: 'Right call', mark: '✓' },
  { code: 'partly', label: 'Partly', mark: '∼' },
  { code: 'wrong', label: 'Wrong call', mark: '✕' },
];
export const RATING_LABELS = Object.fromEntries(RATINGS.map((r) => [r.code, r.label]));
export const RATING_APPEARANCE = { right: 'success', partly: 'moved', wrong: 'removed' };

/** A delegate's decider (`delegate:temper`, forge/src/core/delegate.mjs): it decided under a person's delegation. */
export const isDelegate = (by) => typeof by === 'string' && by.startsWith('delegate:') && by.length > 'delegate:'.length;

/** `delegate:temper` -> "Temper": the delegate's name as the chip says it. */
export function delegateName(by) {
  const name = String(by).slice('delegate:'.length);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The delegate chip's text: "Decided by Temper (delegate)". */
export const delegateChip = (by) => `Decided by ${delegateName(by)} (delegate)`;

/** `forge:<accountId>` / `human:<name>` -> a short label (a resolved display name wins when there is one). */
export function deciderName(by, name) {
  if (name) return name;
  if (!by) return 'unknown';
  const [kind, ...rest] = String(by).split(':');
  const who = rest.join(':');
  return kind === 'forge' ? `Jira user ${who}` : who || kind;
}

/** @param {string | undefined} iso */
export function formatDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * When a dated snooze returns (DW-55, DW-57): the skill wakes it at the first scan on or after that day. `until` is
 * a calendar day `YYYY-MM-DD`, read as the person's local day (a bare date would parse as UTC midnight).
 * @param {string} until
 */
export const comesBack = (until) => `Comes back at the first scan on or after ${formatDay(`${until}T00:00`)}`;

/**
 * Why an open card is back, in one line, from the server's `card.delta` (core/cards.mjs deltaOf): how much evidence
 * is new and since what; for a reopened card the decision it had, with its reason label and note only when the row
 * holds them. Undefined when the card has no delta (new, or decided).
 * @param {{delta?: {since: 'decision' | 'previous-push', new_evidence: number,
 *   decision?: {status: string, reason?: string, note?: string, decided_by?: string, decided_at?: string, snooze_until?: string, ask?: string},
 *   answer?: {status: string, note: string, at?: string}}}} card
 * @returns {string | undefined}
 */
export function deltaLine(card) {
  const d = card.delta;
  if (!d) return undefined;
  const count = plural(d.new_evidence, 'new evidence item');
  if (d.since !== 'decision' || !d.decision) return `${count} since the previous push`;
  const dec = d.decision;
  const on = dec.decided_at ? ` on ${formatDay(dec.decided_at)}` : '';
  const how = dec.status === 'rejected'
    ? `rejected${dec.reason ? ` as ${REASON_LABELS[dec.reason] ?? dec.reason}` : ''}${on}`
    : `snoozed${on}`;
  const note = dec.note ? `: ${dec.note}` : '';
  // an ask (Ask for proof): the coding agent's answer, labelled as its word unless it pushed evidence; growth alone is
  // not the answer, so the question is still shown as open
  if (dec.status === 'snoozed' && dec.ask) {
    const a = d.answer;
    if (!a) return `${count} since you asked for proof; your check is still unanswered: ${dec.ask}`;
    const backing = d.new_evidence > 0 ? `, with ${count}` : ` (the agent's word: no evidence was pushed)`;
    return a.status === 'blocked'
      ? `Your check could not be run: ${a.note.replace(/[.\s]+$/, '')}${backing}. You asked: ${dec.ask}`
      : `Answer to your check: ${a.note.replace(/[.\s]+$/, '')}${backing}. You asked: ${dec.ask}`;
  }
  if (d.new_evidence === 0 && dec.snooze_until) {
    return `Back on its snooze date, ${formatDay(`${dec.snooze_until}T00:00`)}, with no new evidence since it was ${how}${note}`;
  }
  return `${count} since it was ${how}${note}`;
}
