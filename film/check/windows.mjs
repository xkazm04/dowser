// @ts-check
// Which part of the recorded run each map beat plays, and how fast. Pure: chosen from the events, never by eye, so another
// recording gives another choice by itself.

/** @typedef {{seq: number, at_ms: number, type: string, data: any}} Event */
/** @typedef {{from: number, speed: number}} Window  `from` = run time at the beat's first frame, ms */

/** @param {Event[]} events */
export const lengthOf = (events) => events[events.length - 1].at_ms;

/** A quote stands on the map for 1.5 s, once its agent has reached the file. */
const CARD = 1900;
/**
 * The part of the run the hunt shows: a ticket's agent opens its last file and has its quotes looked up. Another ticket's quote
 * still on the map moves the start behind it.
 * @param {Event[]} events @param {string} key the ticket @param {string} words what the followed quote says
 * @returns {{agent: number, key: string, read: Event, quote: Event, two: Event[], clear: number}} `clear` = the moment to start at;
 *   `two` = the quote of the file it opened last, then the followed one
 */
export function quoteWindow(events, key, words) {
  const quotes = events.filter((e) => e.type === 'quote.checked'), quote = quotes.find((e) => e.data.key === key && e.data.text.includes(words));
  const read = quote && events.filter((e) => e.type === 'code.read' && e.data.key === key && e.at_ms < quote.at_ms).at(-1);
  if (!quote || !read) throw new Error(`no quote of ${key} says "${words}" after its agent opened a file`);
  const clear = Math.max(read.at_ms - 400, ...quotes.filter((e) => e.data.key !== key && e.at_ms < quote.at_ms).map((e) => e.at_ms + CARD));
  if (quote.at_ms - clear < 1500) throw new Error(`another ticket's quote is on the map until just before the one of ${key}`);
  const near = quotes.find((e) => e.data.key === key && e.data.path === read.data.path && e !== quote);
  if (!near) throw new Error(`${key} quotes nothing from ${read.data.path}`);
  return { agent: quote.data.agent, key, read, quote, two: [near, quote], clear };
}
