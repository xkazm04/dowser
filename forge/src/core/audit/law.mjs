// @ts-check
// The verdict law: what a model's answer is allowed to become. Pure code, no model. The model names a file, a line and the
// text; this file re-finds the text in the file, and only what it finds counts. A model copies text well and counts lines
// badly, so the line is a hint that is corrected, and the text is the proof.
import { QUOTE_SLACK, VERDICTS } from './types.mjs';
import { linesOf, oneLine, squash, unnumbered } from './text.mjs';

/**
 * @typedef {import('./types.mjs').Quote} Quote
 * @typedef {import('./types.mjs').Verdict} Verdict
 * @typedef {import('./types.mjs').CheckConfidence} CheckConfidence
 * @typedef {{path: string, line: number, held: boolean, weak?: true, text: string}} QuoteCheck  held: `line` and `text` are the file's
 *   own. `weak`: not held although it may well be in the file (too little text, no way to tell which place is meant, or a file
 *   that is not readable here), so nobody may be told it is missing
 * @typedef {{verdict: Verdict, confidence: CheckConfidence, headline: string, quotes: Quote[], checks: QuoteCheck[], struck: number}} Settled
 */

export const HEADLINE_MAX = 140;
export const QUOTES_MAX = 4;
const MIN_CHARS = 8;
const TEXT_MAX = 600;
const WORD = /[\p{L}\p{N}_]/u;

/** A quote says something: 8 characters or more, and not only punctuation. @param {string} squashed */
const substantial = (squashed) => squashed.length >= MIN_CHARS && (squashed.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 4;

/**
 * Every place `quote` stands in the file, as [first line, last line] (0-based). A one-line quote must lie inside one line; a
 * quote of n lines may cover n consecutive non-blank lines, never more. A short quote must not start or end inside a word.
 * @param {string[]} lines @param {string} quote
 * @returns {[number, number][]}
 */
function placesOf(lines, quote) {
  const needle = squash(quote);
  const span = quote.split(/\r?\n/).filter((l) => l.trim()).length;
  const whole = needle.length < 40;
  let joined = '';
  /** @type {[number, number][]} offset in `joined`, line */
  const starts = [];
  for (const [i, l] of lines.entries()) {
    const s = squash(l);
    if (!s) continue;
    if (joined) joined += ' ';
    starts.push([joined.length, i]);
    joined += s;
  }
  /** @param {number} at index into `starts` of the line that holds the offset */
  const holder = (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid][0] <= at) lo = mid; else hi = mid - 1; }
    return lo;
  };
  /** @type {[number, number][]} */
  const out = [];
  for (let at = joined.indexOf(needle); at >= 0; at = joined.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (whole && ((at > 0 && WORD.test(joined[at - 1]) && WORD.test(needle[0])) || (end < joined.length && WORD.test(joined[end]) && WORD.test(needle[needle.length - 1])))) continue;
    const a = holder(at);
    const b = holder(end - 1);
    if (b - a + 1 > span) continue;
    if (out.length && out[out.length - 1][0] === starts[a][1]) continue; // twice on one line is one place
    out.push([starts[a][1], starts[b][1]]);
  }
  return out;
}

/**
 * Re-finds one quote in its file. It holds within QUOTE_SLACK lines of the line it names, or anywhere when it stands in the
 * file exactly once (the line is then corrected). Only text that is nowhere in the file is reported as missing; every other
 * quote that does not hold is `weak`.
 * @param {ReadonlyMap<string, string>} files @param {{path?: unknown, line?: unknown, text?: unknown}} q
 * @param {{has: (path: string) => boolean}} [all] every path of the repository, also those whose text was not kept
 * @returns {QuoteCheck}
 */
export function checkQuote(files, q, all) {
  let path = String(q.path ?? '').trim().replace(/\\/g, '/').replace(/^(\.?\/)+/, '');
  if (path && !files.has(path) && !all?.has(path)) {
    const ends = [...files.keys()].filter((p) => p.endsWith(`/${path}`)); // a path given without its first folders
    if (ends.length === 1) path = ends[0];
  }
  const text = typeof q.text === 'string' ? q.text : '';
  const n = Number(q.line);
  const claimed = Number.isInteger(n) && n > 0 ? n : undefined;
  const no = { path: path.slice(0, 300), line: claimed ?? 1, held: false, text: text.trim().slice(0, TEXT_MAX) };
  const weak = { ...no, weak: /** @type {const} */ (true) };
  if (!substantial(squash(unnumbered(text)))) return weak;
  const file = files.get(path);
  if (file === undefined) return all?.has(path) ? weak : no;
  const lines = linesOf(file);
  let places = placesOf(lines, text);
  if (!places.length) places = placesOf(lines, unnumbered(text)); // as the model was shown it: numbered, long lines cut
  if (!places.length) {
    // In the file, but not as a line of its own: part of a word, or two lines sold as one.
    const flat = squash(file);
    return flat.includes(squash(text)) || flat.includes(squash(unnumbered(text))) ? weak : no;
  }
  const near = claimed === undefined ? [] : places.filter(([a]) => Math.abs(a + 1 - claimed) <= QUOTE_SLACK)
    .sort((x, y) => Math.abs(x[0] + 1 - claimed) - Math.abs(y[0] + 1 - claimed));
  const place = near[0] ?? (places.length === 1 ? places[0] : undefined);
  if (!place) return weak;
  const real = dedent(lines.slice(place[0], place[1] + 1));
  // The file's own line is what a person reads, unless it is enormous: then the part that was quoted.
  return { path, line: place[0] + 1, held: true, text: real.length <= TEXT_MAX ? real : squash(unnumbered(text)).slice(0, TEXT_MAX) };
}

/** @param {string[]} lines */
function dedent(lines) {
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /** @type {RegExpMatchArray} */ (l.match(/^\s*/))[0].length));
  return lines.map((l) => l.slice(pad).trimEnd()).join('\n');
}

/**
 * The parts of a ticket that decide it: what the product must do. Tests, documents and clean-up (`side`) decide only a ticket
 * that asks for nothing else.
 * @param {Record<string, any>} answer @returns {{ask?: unknown, kind?: unknown, works_now?: unknown}[]}
 */
function asksOf(answer) {
  const all = (Array.isArray(answer.asks) ? answer.asks : []).filter((/** @type {any} */ a) => a && typeof a === 'object');
  const main = all.filter((/** @type {any} */ a) => a.kind !== 'side');
  return main.length ? main : all;
}

/** The parts of a ticket an answer says it did not see the code for. @param {Record<string, any>} answer @returns {string[]} */
export const unseen = (answer) => asksOf(answer).filter((a) => a.works_now === 'not seen').map((a) => oneLine(a.ask, 80) || 'one part of the ticket');

/**
 * The verdict a submitted answer earns. In this order:
 *  1. every quote is re-found in its file; one that is not there is struck, a weak one is left out without a word;
 *  2. `built` needs every part of the ticket to work now: one part the model itself marks as missing makes it `real`, one it
 *     did not look at makes it `unclear`;
 *  3. `built` and `contradicted` need at least one quote that held, else the answer is `unclear`.
 * Nothing a ticket or a file says takes part in this: only the answer and the files do.
 * @param {ReadonlyMap<string, string>} files @param {Record<string, any>} answer the submit_verdict arguments
 * @param {{has: (path: string) => boolean}} [all] every path of the repository
 * @returns {Settled}
 */
export function settle(files, answer, all) {
  /** @type {QuoteCheck[]} */
  const checks = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const q of (Array.isArray(answer.quotes) ? answer.quotes : []).slice(0, QUOTES_MAX)) {
    if (!q || typeof q !== 'object') continue;
    const c = checkQuote(files, q, all);
    if (c.weak) continue;
    const id = `${c.held} ${c.path} ${c.line} ${c.held ? '' : c.text}`;
    if (seen.has(id)) continue;
    seen.add(id);
    checks.push(c);
  }
  const quotes = checks.filter((c) => c.held).map(({ path, line, text }) => ({ path, line, text }));
  const struck = checks.length - quotes.length;
  /** @type {Verdict} */
  let verdict = VERDICTS.includes(answer.verdict) ? answer.verdict : 'unclear';
  /** @type {CheckConfidence} */
  let confidence = ['high', 'medium', 'low'].includes(answer.confidence) ? answer.confidence : 'low';
  let headline = oneLine(answer.headline, HEADLINE_MAX);
  const missing = verdict === 'built' ? asksOf(answer).find((a) => a.works_now === false || a.works_now === 'no') : undefined;
  const open = verdict === 'built' && !missing ? unseen(answer) : [];
  if (missing) {
    verdict = 'real';
    confidence = 'medium';
    const ask = oneLine(missing.ask, 90);
    headline = ask ? oneLine(`Partly there; still missing: ${ask}`, HEADLINE_MAX) : 'Part of what the ticket asks for is still missing.';
  }
  if (open.length) {
    verdict = 'unclear';
    confidence = 'low';
    headline = oneLine(`Looks built, but the code for this part was not found: ${open[0]}`, HEADLINE_MAX);
  }
  if ((verdict === 'built' || verdict === 'contradicted') && quotes.length === 0) {
    headline = struck > 0 ? 'The lines given as proof are not in the code, so nothing is settled.' : 'No line of code was given as proof, so nothing is settled.';
    verdict = 'unclear';
    confidence = 'low';
  }
  return { verdict, confidence, headline: headline || 'The check could not settle this ticket.', quotes, checks, struck };
}
