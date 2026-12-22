// @ts-check
// The living map of the repository: a night field where files are stars, agents are travelling lights, and every verdict
// wells up as a spring at the code that proves it. The canvas is a picture; the hidden list beside it carries the same
// springs for keyboards and screen readers.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MARKS, MARK_STROKE } from './marks.js';
import { Stage } from './stage.js';
import './field.css';

export const VERDICT_WORDS = Object.freeze({ built: 'Already done', contradicted: "Doesn't match the code", real: 'Still real', unclear: "Can't tell" });
const ORDER = /** @type {const} */ (['built', 'contradicted', 'real', 'unclear']);

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** The map in one sentence. @param {import('./state.js').FieldState} s */
export function describeField(s) {
  if (!s.files.length) return s.status === 'running' ? 'Map of the repository. The code is being fetched.' : 'Map of the repository. Nothing has been checked yet.';
  const drawn = s.totalFiles > s.files.length ? `, ${s.files.length.toLocaleString('en')} shown` : '';
  const where = `Map of ${count(s.totalFiles || s.files.length, 'file')}${s.repo ? ` in ${s.repo}` : ''}${drawn}.`;
  const checked = s.tickets.filter((t) => t.verdict).length;
  const found = ORDER.filter((v) => s.counts[v]).map((v) => `${s.counts[v]} ${VERDICT_WORDS[v].toLowerCase()}`).join(', ');
  const work = `${checked} of ${count(s.tickets.length, 'ticket')} checked${found ? `: ${found}` : ''}.`;
  const busy = s.agents.filter((a) => a.key).length;
  const now = s.status === 'running' && busy ? ` ${count(busy, 'agent is', 'agents are')} reading.` : s.status === 'failed' ? ' The check stopped early.' : '';
  return `${where} ${work}${now}`;
}

/** @param {HTMLElement} el @returns {import('./backdrop.js').Palette} */
function readPalette(el) {
  const css = getComputedStyle(el);
  /** @param {string} name @param {string} fallback */
  const v = (name, fallback) => { const x = css.getPropertyValue(name).trim(); return /^#[0-9a-f]{6}$/i.test(x) ? x : fallback; };
  return { stage: v('--df-stage', '#0b0e24'), stage2: v('--df-stage-2', '#151a3d'), line: v('--df-line', '#2a3163'), ink: v('--df-ink', '#e9ecff'), dim: v('--df-ink-dim', '#98a1cf'),
    agent: v('--df-agent', '#a99bff'), core: v('--df-agent-core', '#ffffff'), struck: v('--df-struck', '#ff6b81'),
    built: v('--dv-built-glow', '#4be3a0'), contradicted: v('--dv-contradicted-glow', '#ffab4a'), real: v('--dv-real-glow', '#79a8ff'), unclear: v('--dv-unclear-glow', '#a7b1c4'),
    sans: css.fontFamily || 'sans-serif', mono: 'ui-monospace, Menlo, Consolas, monospace' };
}

/** The sign is cut out of the disc, so the mark is right on any background. @param {{verdict: typeof ORDER[number]}} p */
export function VerdictMark({ verdict }) {
  const id = useId();
  return (
    <svg className={`df-mark df-mark--${verdict}`} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <mask id={id}><rect width="16" height="16" fill="#fff" /><path d={MARKS[verdict]} fill="none" stroke="#000" strokeWidth={MARK_STROKE} strokeLinecap="round" strokeLinejoin="round" /></mask>
      <circle cx="8" cy="8" r="8" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

/** @param {{hit: import('./stage.js').Hit, state: import('./state.js').FieldState, width: number, height: number}} p */
function Tip({ hit, state, width, height }) {
  const side = { left: Math.min(width - 12, Math.max(12, hit.x)), top: hit.y };
  const shift = hit.x < 150 ? '-12px' : hit.x > width - 150 ? 'calc(-100% + 12px)' : '-50%';
  const rise = hit.y > height * 0.5 ? 'calc(-100% - 18px)' : '18px';
  // A narrow map has no room to centre the tip on its place: it takes the whole width.
  const style = width < 480 ? { left: 12, right: 12, width: 'auto', top: hit.y, transform: `translateY(${rise})` } : { ...side, transform: `translate(${shift}, ${rise})` };
  if (hit.spring) {
    const s = hit.spring, v = /** @type {typeof ORDER[number]} */ (s.verdict);
    return (
      <div className="df-tip" style={style} aria-hidden="true">
        <div className={`df-tip__verdict df-ink--${v}`}><VerdictMark verdict={v} />{VERDICT_WORDS[v]}</div>
        <div className="df-tip__title"><b>{s.key}</b> {s.title}</div>
        {s.headline ? <div className="df-tip__dim">{s.headline}</div> : null}
      </div>
    );
  }
  if (hit.gap) return <div className="df-tip" style={style} aria-hidden="true"><div className="df-tip__verdict df-ink--gap">No ticket for this</div><div>{hit.gap}</div></div>;
  const path = hit.path ?? '', reads = state.heat[path] ?? 0, slash = path.lastIndexOf('/') + 1;
  const here = state.tickets.filter((t) => t.verdict && t.quotes?.some((q) => q.path === path));
  return (
    <div className="df-tip" style={style} aria-hidden="true">
      <div className="df-tip__path"><span>{path.slice(0, slash)}</span>{path.slice(slash)}</div>
      <div className="df-tip__dim">{reads ? `Read ${reads === 1 ? 'once' : `${reads} times`}` : 'Not read'}{here.length ? ` · proof for ${here.map((t) => t.key).join(', ')}` : ''}</div>
    </div>
  );
}

/**
 * The living map of the repository. Fills its container's width.
 * @param {{state: import('./state.js').FieldState, height?: number, selectedKey?: string, onSelectTicket?: (key: string) => void, legend?: boolean, fade?: number}} props
 *   `legend` false hides the key of verdict marks (shown by default from 760 px). `fade` is the share of the
 *   width over which the drawing comes out of the dark at the left; names and marks stay at full strength.
 */
export default function FieldMap({ state, height, selectedKey, onSelectTicket, legend = true, fade = 0 }) {
  const box = useRef(/** @type {HTMLDivElement | null} */ (null)), canvas = useRef(/** @type {HTMLCanvasElement | null} */ (null));
  const stage = useRef(/** @type {Stage | null} */ (null));
  const [width, setWidth] = useState(0);
  const [hit, setHit] = useState(/** @type {import('./stage.js').Hit | undefined} */ (undefined));
  const [cursor, setCursor] = useState(/** @type {string | undefined} */ (undefined));
  const id = useId();
  const tall = height ?? Math.round(Math.min(560, Math.max(260, width * 0.37)));

  useEffect(() => {
    if (!box.current || !canvas.current) return undefined;
    const el = box.current, s = new Stage(canvas.current, readPalette(el));
    stage.current = s;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onCalm = () => s.setReduced(calm.matches);
    onCalm();
    calm.addEventListener('change', onCalm);
    const watch = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    watch.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => { calm.removeEventListener('change', onCalm); watch.disconnect(); s.destroy(); stage.current = null; };
  }, []);
  useEffect(() => { stage.current?.setLegend(legend); }, [legend]);
  useEffect(() => { stage.current?.setFade(fade); }, [fade]);
  // The state goes in first, so the first size already lays out the right files.
  useEffect(() => { stage.current?.setState(state); }, [state]);
  useEffect(() => { if (width) stage.current?.resize(width, tall, Math.min(2, window.devicePixelRatio || 1)); }, [width, tall]);
  const focus = hit?.spring?.key ?? cursor ?? selectedKey;
  useEffect(() => { stage.current?.setFocus(focus); }, [focus, width]);

  const settled = useMemo(() => ORDER.flatMap((v) => state.tickets.filter((t) => t.verdict === v)), [state.tickets]);
  /** @param {React.PointerEvent} e */
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), next = stage.current?.hit(e.clientX - r.left, e.clientY - r.top);
    setHit((h) => (h?.spring?.key === next?.spring?.key && h?.path === next?.path && h?.gap === next?.gap ? h : next));
  };
  /** @param {string | undefined} key */
  const pointAt = (key) => { const s = key ? stage.current?.springs.get(key) : undefined; setCursor(key); setHit(s ? { spring: s, x: s.x, y: s.y } : undefined); };
  /** @param {React.KeyboardEvent} e */
  const onKey = (e) => {
    const i = settled.findIndex((t) => t.key === cursor), last = settled.length - 1;
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? Math.min(last, i + 1) : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (to >= 0) { e.preventDefault(); pointAt(settled[to].key); }
    else if ((e.key === 'Enter' || e.key === ' ') && cursor) { e.preventDefault(); onSelectTicket?.(cursor); }
    else if (e.key === 'Escape') setHit(undefined);
  };
  const waiting = !state.files.length;
  return (
    <div ref={box} className={`df-map${hit?.spring && onSelectTicket ? ' df-map--hand' : ''}`} style={{ height: tall }}
      onPointerMove={move} onPointerLeave={() => setHit(undefined)}
      onClick={() => { if (hit?.spring) onSelectTicket?.(hit.spring.key); }}>
      <div role="img" aria-label={describeField(state)}><canvas ref={canvas} className="df-map__canvas" /></div>
      {waiting ? <div className="df-map__wait" aria-hidden="true">{state.status === 'running' ? 'Fetching the code' : state.status === 'failed' ? 'The check stopped before the map was drawn' : 'The map appears here when a check starts'}</div> : null}
      {legend && width >= 760 && settled.length ? (
        <div className="df-map__key" aria-hidden="true">{ORDER.map((v) => (state.counts[v] ? <span key={v} className={`df-ink--${v}`}><VerdictMark verdict={v} /><i>{VERDICT_WORDS[v]}</i></span> : null))}
          {state.gaps.length ? <span className="df-ink--gap"><svg className="df-mark" viewBox="-12 -12 24 24"><path d="M0-8 8 0 0 8-8 0Z" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg><i>No ticket for this</i></span> : null}</div>
      ) : null}
      {hit ? <Tip hit={hit} state={state} width={width} height={tall} /> : null}
      {settled.length && onSelectTicket ? (
        <div className="df-map__list" role="listbox" tabIndex={0} aria-label="Checked tickets on the map" aria-activedescendant={cursor ? `${id}-${cursor}` : undefined}
          onKeyDown={onKey} onFocus={() => pointAt(cursor ?? settled[0].key)} onBlur={() => pointAt(undefined)}>
          {settled.map((t) => <div key={t.key} id={`${id}-${t.key}`} role="option" aria-selected={t.key === selectedKey}>{`${t.key}, ${VERDICT_WORDS[/** @type {typeof ORDER[number]} */ (t.verdict)]}. ${t.title}`}</div>)}
        </div>
      ) : settled.length ? <ul className="df-map__list" aria-label="Checked tickets on the map">{settled.map((t) => <li key={t.key}>{`${t.key}, ${VERDICT_WORDS[/** @type {typeof ORDER[number]} */ (t.verdict)]}. ${t.title}`}</li>)}</ul> : null}
    </div>
  );
}
