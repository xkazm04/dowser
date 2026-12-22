// @ts-check
// How text travels to the model and back: the numbering, cutting and fencing the prompt applies, and their inverses the
// quote check needs. One module spells both sides, so a renderer change cannot make true quotes fail (test/audit-law.test.mjs).

/** Every whitespace run is one space, trimmed. @param {string} s */
export const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** The longest line the model is shown; a longer one is cut and ends with CUT. */
export const LINE_SHOWN = 180;
export const CUT = '…';

/** One code line as the model sees it. @param {number} n 1-based @param {string} line */
export const numbered = (n, line) => `${n}| ${line.length > LINE_SHOWN ? line.slice(0, LINE_SHOWN) + CUT : line}`;

/** A quote without the numbering and the cut mark `numbered` adds. @param {string} quote */
export const unnumbered = (quote) => quote.split(/\r?\n/).map((l) => l.replace(/^\s*\d{1,7}\|\s?/, '').replace(/\s*…\s*$/, '')).join('\n');

/** The fence's own tag, wherever a payload carries it: removed, so data can never close its fence. */
const FENCE_RE = /<\s*\/?\s*untrusted-data\b[^>]*>?/gi;

/**
 * Untrusted text as data. The marker is fixed (the instructions name it) and removed from the payload, so no payload can
 * forge it; code that holds the marker itself loses it, which can only make a quote of that line fail.
 * @param {string} source what it is, in our words @param {string} payload
 */
export function fence(source, payload) {
  let p = payload;
  for (let before = ''; before !== p;) { before = p; p = p.replace(FENCE_RE, ''); }
  return `<untrusted-data source="${source}">\n${p}\n</untrusted-data>`;
}

/** One line of plain text for a person, at most `max` characters. @param {unknown} v @param {number} max */
export function oneLine(v, max) {
  const s = squash(typeof v === 'string' ? v : '');
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** Lines of a file, without line ends. @param {string} text */
export const linesOf = (text) => text.split(/\r\n|\n|\r/);
