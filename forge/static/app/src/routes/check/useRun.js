// @ts-check
// One check on screen: a stored run polled every second, or a recorded one played by the clock. Both reduce the same
// events with field/state.js, so the page below does not know which one it shows.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../../api.js';
import { sentence } from './model.js';
import { applyEvent, emptyField, fieldState } from '../../field/state.js';
import { timeline } from '../../replay/timeline.js';

/**
 * @typedef {import('../../field/state.js').FieldState} FieldState
 * @typedef {'opening' | 'queued' | 'running' | 'done' | 'failed'} RunState
 * @typedef {{field: FieldState, status: RunState, run?: any, items?: any[], gaps?: any[], backlog?: {open: number, checked: number}, lastAt?: number, missing?: string,
 *   trouble?: {message: string, next: number}, unsaved?: string}} Shown
 *   `lastAt` = when the newest event happened (this browser's clock); `missing` = the run cannot be shown at all;
 *   `trouble` = the last poll failed and the next one is due at `next`; `unsaved` = the stored result could not load
 */

const EVERY = 1000;
const SLOWEST = 15_000;
/** Codes that another try cannot change. */
const FINAL = ['not-found', 'forbidden', 'unauthorized', 'bad-input', 'unknown-project'];
const message = (/** @type {any} */ e) => sentence(e?.message ?? 'Dowser did not answer');

/**
 * Follows a stored run until it ends. A reload starts from the first event again and catches up in one poll.
 * @param {string | undefined} runId
 * @returns {Shown & {retry: () => void}}
 */
export function useLiveRun(runId) {
  const [shown, setShown] = useState(/** @type {Shown} */ ({ field: emptyField(), status: 'opening' }));
  const [round, setRound] = useState(0);
  const poke = useRef(/** @type {() => void} */ (() => {}));
  useEffect(() => {
    if (!runId) return undefined;
    let live = true;
    let timer = 0;
    let after = 0;
    let field = emptyField();
    let wait = EVERY;
    /** @type {any} */
    let head;
    const set = (/** @type {Partial<Shown>} */ part) => { if (live) setShown((s) => ({ ...s, ...part })); };
    const later = (/** @type {number} */ ms, /** @type {() => void} */ fn) => { window.clearTimeout(timer); timer = window.setTimeout(fn, ms); poke.current = () => { window.clearTimeout(timer); fn(); }; };
    setShown({ field, status: 'opening' });

    async function finish(/** @type {RunState} */ status) {
      try {
        const r = await call('audit.get', { run_id: runId });
        set({ status, field: field.status === 'running' ? { ...field, status: status === 'failed' ? 'failed' : 'done', agents: [] } : field, run: r.run, items: r.items, gaps: r.gaps, backlog: r.backlog, trouble: undefined, unsaved: undefined });
      } catch (e) { set({ status, trouble: undefined, unsaved: message(e) }); }
    }
    async function poll() {
      try {
        const r = await call('audit.events', { run_id: runId, after });
        if (!live) return;
        wait = EVERY;
        if (r.events.length) {
          for (const e of r.events) field = applyEvent(field, e);
          after = r.next;
          const first = !head || !Number.isFinite(Date.parse(head.started_at));
          const at = first ? Date.now() : Math.min(Date.now(), Date.parse(head.started_at) + r.events[r.events.length - 1].at_ms);
          set({ field, lastAt: at });
        }
        const over = r.status === 'done' || r.status === 'failed';
        if (!over) { set({ status: r.status, trouble: undefined }); later(r.events.length >= 200 ? 0 : EVERY, poll); return; }
        // the last page may not be the end of the stream: read on until nothing is left
        if (r.events.length) { later(0, poll); return; }
        await finish(r.status);
      } catch (e) {
        if (!live) return;
        if (FINAL.includes(/** @type {any} */ (e)?.code)) { set({ missing: message(e) }); return; }
        wait = Math.min(SLOWEST, wait * 2);
        set({ trouble: { message: message(e), next: Date.now() + wait } });
        later(wait, poll);
      }
    }
    // the run's own facts first (who, what, since when); without them the events still tell the story
    call('audit.get', { run_id: runId }).then((r) => { if (live) { head = r.run; set({ run: r.run, items: r.items }); } }, () => {}).finally(() => { if (live) poll(); });
    return () => { live = false; window.clearTimeout(timer); poke.current = () => {}; };
  }, [runId, round]);
  const retry = useCallback(() => { if (shown.unsaved || shown.missing) setRound((n) => n + 1); else poke.current(); }, [shown.unsaved, shown.missing]);
  return { ...shown, retry };
}

/**
 * Plays a recording by the clock, its waits cut short (replay/timeline.js). `at` and `length` are the player's time,
 * `ranFor` is the run's own, and `waiting` the true length of the wait being skipped now.
 * @param {import('../../replay/index.js').Recording | undefined} rec
 */
export function useReplay(rec) {
  const [field, setField] = useState(emptyField);
  const [at, setAt] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const pos = useRef({ at: 0, next: 0, field: emptyField() });
  const events = rec?.events;
  const line = useMemo(() => timeline(events ?? []), [events]);
  const { length } = line;
  const restart = useCallback(() => { pos.current = { at: 0, next: 0, field: emptyField() }; setField(pos.current.field); setAt(0); setPaused(false); }, []);
  useEffect(() => { restart(); setSpeed(1); }, [rec, restart]);
  const ended = Boolean(events) && at >= length;
  useEffect(() => {
    if (!events || paused || ended) return undefined;
    let before = performance.now();
    const t = window.setInterval(() => {
      const now = performance.now();
      const p = pos.current;
      p.at = Math.min(length, p.at + (now - before) * speed);
      before = now;
      let changed = false;
      const ran = p.at >= length ? Infinity : line.run(p.at);
      while (p.next < events.length && events[p.next].at_ms <= ran) { p.field = applyEvent(p.field, events[p.next]); p.next += 1; changed = true; }
      if (changed) setField(p.field);
      setAt(p.at);
    }, 100);
    return () => window.clearInterval(t);
  }, [events, paused, ended, speed, length, line]);
  const skip = useCallback(() => {
    if (!events) return;
    pos.current = { at: length, next: events.length, field: fieldState(events) };
    setField(pos.current.field); setAt(length); setPaused(false);
  }, [events, length]);
  return { field, at, length, ranFor: line.run(at), waiting: ended ? 0 : line.wait(at), waits: line.waits, ended, speed, setSpeed, paused, setPaused, skip, restart };
}

/** The time now, renewed every `ms` while `on`. @param {boolean} on @param {number} [ms] */
export function useNow(on, ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [on, ms]);
  return now;
}

/** @returns {boolean} */
export const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
