'use strict';
// Per-address request limits for the storefront API.
const PER_MINUTE = 100;   // requests per address per minute
const BURST = 20;         // requests per address in any one second

const hits = new Map();

/** Records a request from `addr` at `now` (ms); returns 0 when allowed, else the seconds to wait. */
function retryAfter(addr, now = Date.now()) {
  const list = (hits.get(addr) ?? []).filter((t) => now - t < 60_000);
  const lastSecond = list.filter((t) => now - t < 1000).length;
  if (list.length >= PER_MINUTE) return Math.ceil((60_000 - (now - list[0])) / 1000);
  if (lastSecond >= BURST) return 1;
  list.push(now);
  hits.set(addr, list);
  return 0;
}

module.exports = { retryAfter, PER_MINUTE, BURST };
