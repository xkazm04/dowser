// Shared pieces for Dowser's film heroes. Frame-pure: every value is a function of the frame, the props and ctx.
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill } from 'remotion';
import { alpha, prog, type MomentCtx, type Style } from '@film/kit';

/** Rise-and-fade entrance: 0..1 progress -> style. */
export const rise = (p: number, px = 28): CSSProperties => ({ opacity: Math.min(1, p * 1.4), transform: `translateY(${(1 - p) * px}px)` });

/** The lens colours, as the Jira app draws them. */
export const LENS = { opp: '#1d7afc', ux: '#9f5bd6', docs: '#1f8297', sec: '#c9372c' } as const;

/** A cue frame, or a fallback when the phrase was not timed. */
export const cueOr = (ctx: MomentCtx, name: string, fallback: number): number => {
  try { return ctx.cue(name); } catch { return fallback; }
};

/** A faint dot grid, so a ground is never a flat sheet. */
export function Grain({ s }: { s: Style }) {
  return (
    <AbsoluteFill
      style={{
        backgroundImage: `radial-gradient(${alpha(s.fg, 0.09)} 1.4px, transparent 1.6px)`,
        backgroundSize: '44px 44px',
      }}
    />
  );
}

/** A soft wash of the brand colours behind a hero. */
export function Wash({ s, p = 1 }: { s: Style; p?: number }) {
  return (
    <AbsoluteFill
      style={{
        opacity: p,
        background: `radial-gradient(900px 520px at 18% 12%, ${alpha(s.accent, 0.13)}, transparent 70%), radial-gradient(800px 500px at 88% 92%, ${alpha(s.accent2, 0.12)}, transparent 70%)`,
      }}
    />
  );
}

/** The Dowser mark, drawn: the rod's stem and arms draw themselves, then the drop falls to the tip. */
export function Mark({ f, size, s, start = 0 }: { f: number; size: number; s: Style; start?: number }) {
  const stem = prog(f, start, 12, s.ease);
  const arms = prog(f, start + 6, 14, s.ease);
  const drop = prog(f, start + 16, 12, s.ease);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block', overflow: 'visible' }}>
      <path d="M12 12V22" pathLength={1} fill="none" stroke={s.accent} strokeWidth={2} strokeLinecap="round" strokeDasharray={1} strokeDashoffset={1 - stem} />
      <path d="M12 12 5 3M12 12l7-9" pathLength={1} fill="none" stroke={s.accent} strokeWidth={2} strokeLinecap="round" strokeDasharray={1} strokeDashoffset={1 - arms} />
      <circle cx={12} cy={14 + 6 * drop} r={2 * Math.min(1, drop * 1.3)} fill={s.accent2} opacity={drop > 0 ? 1 : 0} />
    </svg>
  );
}

/** A white card. */
export const card = (s: Style, extra: CSSProperties = {}): CSSProperties => ({
  background: '#ffffff',
  borderRadius: s.radius + 6,
  boxShadow: `0 24px 60px ${alpha(s.fg, 0.12)}, 0 0 0 1px ${alpha(s.fg, 0.07)}`,
  ...extra,
});

/** A rounded label. */
export function Pill({ s, children, color, bg, style }: { s: Style; children: ReactNode; color: string; bg: string; style?: CSSProperties }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '10px 22px', borderRadius: 999, background: bg, color, fontFamily: s.body, fontWeight: 600, fontSize: 28, whiteSpace: 'nowrap', ...style }}>
      {children}
    </span>
  );
}

/** A dot in a lens colour. */
export const Dot = ({ c, size = 14 }: { c: string; size?: number }) => <span style={{ width: size, height: size, borderRadius: 99, background: c, display: 'inline-block', flex: 'none' }} />;

/** A line that draws from a to b, with an arrowhead once drawn. */
export function Arrow({ x1, y1, x2, y2, p, color, dashed, width = 4 }: { x1: number; y1: number; x2: number; y2: number; p: number; color: string; dashed?: boolean; width?: number }) {
  const x = x1 + (x2 - x1) * p;
  const y = y1 + (y2 - y1) * p;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h = 16;
  return (
    <g opacity={p > 0 ? 1 : 0}>
      <line x1={x1} y1={y1} x2={x} y2={y} stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={dashed ? '10 12' : undefined} />
      {p > 0.95 ? <path d={`M${x2} ${y2} L${x2 - h * Math.cos(a - 0.45)} ${y2 - h * Math.sin(a - 0.45)} M${x2} ${y2} L${x2 - h * Math.cos(a + 0.45)} ${y2 - h * Math.sin(a + 0.45)}`} stroke={color} strokeWidth={width} strokeLinecap="round" fill="none" /> : null}
    </g>
  );
}
