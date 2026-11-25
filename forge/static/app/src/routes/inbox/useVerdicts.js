// The decisions made on this page, as effects around the triage reducer (triage.js): the exit timers that move a
// leaving card to gone, and the undo window (useCommitWindow) that snooze and reject go through: the card leaves at
// once, Undo or a failed call brings it back (Undo with the focus).
import { useRef } from 'react';
import { call } from '../../api.js';
import { REASON_LABELS, comesBack, plural } from '../../components/labels.js';

const EXIT_MS = 200;

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * @param {{cw: ReturnType<typeof import('../../components/useCommitWindow.js').useCommitWindow>,
 *   dispatch: (ev: import('./triage.js').TriageEvent) => void, order: () => string[], blindOf?: (card: any) => boolean | undefined}} page
 *   `blindOf` (blind verdicts): whether a card is decided with Dowser's prediction sealed; undefined = the inbox does not seal
 *   `dispatch` is the page's triage reducer; `order` reads the rows listed now (top to bottom), which a decision
 *   moves the selection along.
 */
export function useVerdicts({ cw, dispatch, order, blindOf = () => undefined }) {
  /** The `blind` key for a decision on `cards`: sent only when every card has the same answer. @param {any[]} cards */
  const blindKey = (cards) => {
    const all = cards.map((c) => blindOf(c));
    return all.length && all[0] !== undefined && all.every((b) => b === all[0]) ? { blind: all[0] } : {};
  };
  const exitTimers = useRef(/** @type {Map<string, ReturnType<typeof setTimeout>>} */ (new Map()));

  /** @param {string[]} refs */
  function clearTimers(refs) {
    for (const r of refs) { clearTimeout(exitTimers.current.get(r)); exitTimers.current.delete(r); }
  }

  /** A reload starts the page over. */
  function reset() {
    clearTimers([...exitTimers.current.keys()]);
    dispatch({ type: 'reset' });
  }

  /** The cards leave the list as `to`; each decision keeps the card's inbox, so the picker counts follow. */
  function leave(cards, to) {
    const instant = reducedMotion();
    dispatch({ type: 'decide', cards, to, order: order(), instant });
    if (instant) return;
    for (const c of cards) {
      const r = c.ref;
      clearTimeout(exitTimers.current.get(r));
      exitTimers.current.set(r, setTimeout(() => {
        exitTimers.current.delete(r);
        dispatch({ type: 'exitDone', ref: r });
      }, EXIT_MS));
    }
  }

  /** Undo: the cards are back, the first one with the focus. @param {string[]} refs */
  function restore(refs) {
    clearTimers(refs);
    dispatch({ type: 'undo', refs });
  }

  /** @param {string[]} refs @param {string} message */
  function fail(refs, message) {
    dispatch({ type: 'fail', refs, message });
  }

  function failDeferred(refs, what, e) {
    const message = String(e?.message ?? `The ${what} failed.`);
    clearTimers(refs);
    dispatch({ type: 'commitFailed', refs, message });
    cw.notify(`Could not ${what} ${refs.length === 1 ? refs[0] : plural(refs.length, 'proposal')}: ${message} It is back in Open.`, 'error');
  }

  function deferSnooze(cards, note = '', until = '') {
    const refs = cards.map((c) => c.ref);
    leave(cards, 'snoozed'); // the decision closes the snooze step
    cw.schedule({
      message: `${refs.length === 1 ? `Snoozed ${refs[0]}` : `Snoozed ${plural(refs.length, 'proposal')}`}${until ? `. ${comesBack(until)}` : ''}`,
      run: () => call('verdict.snooze', { refs, ...(note ? { note } : {}), ...(until ? { until } : {}), ...blindKey(cards) }),
      onUndo: () => restore(refs),
      onError: (e) => failDeferred(refs, 'snooze', e),
    });
  }

  /** Ask for proof: one card snoozed as an ask, its question the note (forge core/work.mjs answers it over MCP). */
  function deferAsk(card, question) {
    const refs = [card.ref];
    leave([card], 'snoozed');
    cw.schedule({
      message: `Asked for proof on ${card.ref}. A coding agent connected to Dowser can answer it`,
      run: () => call('verdict.snooze', { refs, note: question, ask: true, ...blindKey([card]) }),
      onUndo: () => restore(refs),
      onError: (e) => failDeferred(refs, 'ask about', e),
    });
  }

  function deferReject(cards, { reason, note }) {
    const refs = cards.map((c) => c.ref);
    leave(cards, 'rejected');
    cw.schedule({
      message: `${refs.length === 1 ? `Rejected ${refs[0]}` : `Rejected ${plural(refs.length, 'proposal')}`} (${REASON_LABELS[reason] ?? reason})`,
      run: () => call('verdict.reject', { refs, reason, ...(note ? { note } : {}), ...blindKey(cards) }),
      onUndo: () => restore(refs),
      onError: (e) => failDeferred(refs, 'reject', e),
    });
  }

  return { reset, leave, fail, deferSnooze, deferReject, deferAsk };
}
