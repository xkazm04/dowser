// Plain-language readings of the Learning numbers.

/** An accepted item a person can judge now: Jira says done, or it was closed without the work. @param {{done?: boolean, delivery?: string}} c */
export const readyToRate = (c) => Boolean(c.done) || c.delivery === 'abandoned';

/** @param {{dup_rate?: number}} push */
export function readDupRate(push) {
  if (push.dup_rate === undefined) return 'This push carried no proposals, so there is no repeat rate to read.';
  const pct = Math.round(push.dup_rate * 100);
  if (push.dup_rate >= 0.6) return `${pct}% of this push re-found proposals you already had. The scan is mostly confirming, not discovering: a narrower lens set or a longer gap between scans would surface more that is new.`;
  if (pct === 0) return 'None of this push was already known: every proposal was new to the inbox.';
  if (push.dup_rate <= 0.2) return `Only ${pct}% of this push was already known. Almost everything it found was new to the inbox.`;
  return `${pct}% of this push re-found known proposals; the rest was new.`;
}

/**
 * A trust level change in the page's own words. The stored reason of a reversal holds a decider id and a fingerprint,
 * which the server resolves to a name and a DW number when it can; the raw ids are never shown.
 * @param {{reason: string, reversal?: {by_name?: string, verb?: string, ref?: string, title?: string}}} e
 */
export function trustChangeReason(e) {
  if (!e.reversal && !e.reason.startsWith('reversal:')) return e.reason;
  const { by_name = 'A person', verb = 'overruled', ref, title } = e.reversal ?? {};
  const what = ref ? `${ref}${title ? ` (${title})` : ''}` : 'a proposal';
  return `${by_name} ${verb} ${what}, which the scan had pre-triaged.`;
}

/**
 * "Did Dowser call it?" in one sentence (`reflect.data` prediction, forge/src/core/reflect.mjs): how many of the people's
 * decisions the card's predicted verdict matched, and which way the rest went. A percentage only when the server sent
 * `rate` (from 5 decisions); below that, counts. '' when nothing is scored yet.
 * @param {{n: number, agreed: number, overrated: number, underrated: number, rate?: number} | undefined} p
 */
export function predictionLine(p) {
  if (!p || !(p.n > 0)) return '';
  const pct = p.rate !== undefined ? ` (${Math.round(p.rate * 100)}%)` : '';
  const head = `Dowser's predicted verdict matched ${p.agreed} of your ${p.n} ${p.n === 1 ? 'decision' : 'decisions'}${pct}`;
  const ways = [p.overrated > 0 && `${p.overrated} it rated higher than you did`, p.underrated > 0 && `${p.underrated} lower`].filter(Boolean);
  return ways.length ? `${head}: ${ways.join(', ')}.` : `${head}.`;
}

// ---- local patches from a write's own answer ------------------------------------------------------------------
// rule.decide answers the decided rule and outcome.record the outcome plus the new candidate list, so the page
// patches what it shows from that answer instead of re-reading the whole reflect.data aggregate.

/**
 * The Learning data with one rule replaced by its decided row (rule.decide's `rule`).
 * @template {{rules?: {id: string}[]}} D
 * @param {D} data
 * @param {{id: string}} rule
 * @returns {D}
 */
export function withRule(data, rule) {
  const rules = data.rules ?? [];
  return { ...data, rules: rules.some((r) => r.id === rule.id) ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule] };
}

/**
 * The Learning data after outcome.record: its candidates as the server now lists them, and the outcome first
 * among the outcomes (newest first, as reflect.data orders them).
 * @template {{candidates?: unknown[], outcomes?: {ref: string}[]}} D
 * @param {D} data
 * @param {{outcome: {ref: string}, candidates: unknown[]}} res
 * @returns {D}
 */
export function withOutcome(data, res) {
  return { ...data, candidates: res.candidates, outcomes: [res.outcome, ...(data.outcomes ?? []).filter((o) => o.ref !== res.outcome.ref)] };
}
