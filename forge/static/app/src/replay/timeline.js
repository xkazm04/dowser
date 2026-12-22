// @ts-check
// How a recording is played: at its own pace, but a long silence is cut short. Only the player's clock changes. The
// events, and the duration and cost the page states, stay those of the real run. Pure, so the film can seek with it too.

/** A silence longer than this is a wait, not work. */
export const WAIT_MS = 3000;
/** What a wait lasts on screen. */
export const WAIT_PLAYED_MS = 1500;

/**
 * @typedef {{from: number, to: number, start: number, end: number}} Piece run time from..to is played start..end
 * @typedef {{length: number, waits: number, played: (runMs: number) => number, run: (playedMs: number) => number, wait: (playedMs: number) => number}} Timeline
 *   `length`: how long it plays. `waits`: how many silences were cut. `played`: run time to player time. `run`: the way back.
 *   `wait`: the true length of the silence being skipped at this moment of the player, 0 outside one
 */

/** @param {{at_ms: number}[]} events in time order @returns {Timeline} */
export function timeline(events) {
  /** @type {Piece[]} */
  const pieces = [];
  let from = 0;
  let start = 0;
  for (const e of events) {
    const gap = e.at_ms - from;
    if (gap <= 0) continue;
    const end = start + (gap > WAIT_MS ? WAIT_PLAYED_MS : gap);
    pieces.push({ from, to: e.at_ms, start, end });
    from = e.at_ms;
    start = end;
  }
  const isWait = (/** @type {Piece} */ p) => p.to - p.from > WAIT_MS;
  return {
    length: start,
    waits: pieces.filter(isWait).length,
    played(runMs) {
      const p = pieces.find((x) => runMs <= x.to);
      return p ? p.start + ((Math.max(p.from, runMs) - p.from) / (p.to - p.from)) * (p.end - p.start) : start;
    },
    run(playedMs) {
      const p = pieces.find((x) => playedMs < x.end);
      return p ? p.from + ((Math.max(p.start, playedMs) - p.start) / (p.end - p.start)) * (p.to - p.from) : from;
    },
    wait(playedMs) {
      const p = pieces.find((x) => playedMs < x.end);
      return p && isWait(p) ? p.to - p.from : 0;
    },
  };
}
