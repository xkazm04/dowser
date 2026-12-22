// The drawn beats. Every number they show comes from the take's record, which holds the held-out measurement. Frame-pure: no state, effects, timers or randomness.
import type { CSSProperties } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { alpha, prog, useStyle, type MomentProps, type Style } from '@film/kit';

/** The product's own words and colours for an answer (field.css, verdict.js). */
const SAY = {
  built: { word: 'Already done', c: '#4be3a0', bg: '#123c33' },
  contradicted: { word: "Doesn't match the code", c: '#ffab4a', bg: '#45300f' },
  real: { word: 'Still real', c: '#79a8ff', bg: '#192a55' },
  unclear: { word: "Can't tell", c: '#a7b1c4', bg: '#2a3040' },
} as const;
const rise = (p: number, px = 24): CSSProperties => ({ opacity: Math.min(1, p * 1.3), transform: `translateY(${(1 - p) * px}px)` });

function Ground({ s }: { s: Style }) {
  return <AbsoluteFill style={{ background: `radial-gradient(1100px 700px at 70% 20%, ${alpha('#6a5cff', 0.22)}, transparent 70%), radial-gradient(900px 600px at 15% 90%, ${alpha('#b14bff', 0.12)}, transparent 70%), ${s.bg}` }} />;
}

/** The product's mark: a dowsing rod. */
function Mark({ f, size, s }: { f: number; size: number; s: Style }) {
  const stem = prog(f, 2, 12, s.ease), arms = prog(f, 8, 14, s.ease), drop = prog(f, 16, 12, s.ease);
  const line = { fill: 'none', stroke: '#9d90ff', strokeWidth: 2.2, strokeLinecap: 'round', pathLength: 1, strokeDasharray: 1 } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ overflow: 'visible', display: 'block' }}>
      <path d="M12 12V22" {...line} strokeDashoffset={1 - stem} opacity={stem > 0 ? 1 : 0} />
      <path d="M12 12 5 3" {...line} strokeDashoffset={1 - arms} opacity={arms > 0 ? 1 : 0} />
      <path d="M12 12 19 3" {...line} strokeDashoffset={1 - arms} opacity={arms > 0 ? 1 : 0} />
      <circle cx={12} cy={15 + 5 * drop} r={2.3 * drop} fill="#b14bff" />
    </svg>
  );
}

// ---- the problem: the backlog itself, its real tickets as a wall. The marks are the run's own answers. --------------------
export function ProblemHero({ ctx }: MomentProps) {
  const f = useCurrentFrame(), s = useStyle();
  const items = ctx.record('items') as { key: string; title: string; verdict: string }[];
  const done = ctx.cue('done'), time = ctx.cue('time');
  const cols = 7, rows = Math.ceil(items.length / cols), w = 262, h = 266, gap = 16;
  const away = prog(f, 0, ctx.durFrames, (t) => t), dim = prog(f, time - 6, 24, s.ease);
  let n = 0;
  return (
    <AbsoluteFill style={{ background: s.bg, overflow: 'hidden' }}>
      <Ground s={s} />
      <AbsoluteFill style={{ perspective: 2400, alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ position: 'relative', width: cols * (w + gap) - gap, height: rows * (h + gap) - gap, transform: `translate(${8 - away * 16}px, ${-62 - away * 6}px) rotateX(6deg) rotateY(${-5 + away * 4}deg) scale(${0.92 + away * 0.03})` }}>
          {items.map((t, i) => {
            const built = t.verdict === 'built', p = built ? prog(f, done + 6 + n++ * 5, 12, s.ease) : 0;
            return (
              <div key={t.key} style={{ position: 'absolute', left: (i % cols) * (w + gap), top: Math.floor(i / cols) * (h + gap), width: w, height: h, borderRadius: 12, padding: '16px 20px', overflow: 'hidden', background: '#1b2147', boxShadow: `inset 0 0 0 2px ${alpha('#98a1cf', 0.24)}`, opacity: built ? 1 : 1 - 0.45 * dim, fontFamily: s.body }}>
                <div style={{ position: 'absolute', inset: 0, background: SAY.built.bg, opacity: p, boxShadow: `inset 8px 0 0 ${SAY.built.c}, inset 0 0 0 2px ${alpha(SAY.built.c, 0.55)}`, borderRadius: 12 }} />
                <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontWeight: 700, fontSize: 20, color: s.muted }}>
                  <span>{t.key}</span>{built ? <span style={{ color: SAY.built.c, fontSize: 26, fontWeight: 800, ...rise(p, 10) }}>Finished</span> : null}
                </div>
                <div style={{ position: 'relative', marginTop: 12, fontWeight: 600, fontSize: 26, lineHeight: 1.22, color: s.fg }}>{t.title}</div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: `linear-gradient(transparent 86%, ${alpha(s.bg, 0.96)} 94%)` }} />
    </AbsoluteFill>
  );
}

// ---- the truth: the held-out measurement, one mark a case; what it got wrong; the bar it missed; who decides ---------
export function TruthHero({ ctx }: MomentProps) {
  const f = useCurrentFrame(), s = useStyle();
  const b = ctx.record('bench') as { cases: number; repos: number; right: number; early: number; unfinished: number; bar: number };
  const at = (name: string) => ctx.cue(name);
  const pct = Math.round((100 * b.right) / b.cases), rate = b.early / b.unfinished, rest = b.cases - b.right - b.early;
  const cols = 14, size = 74, gap = 13, step = size + gap, left = 90, top = 96;
  const lit = prog(f, at('right') - 2, 30, (t) => t), early = at('early'), bar = at('bar'), never = at('never');
  const away = prog(f, never - 8, 16, s.ease), amber = SAY.contradicted.c, grey = '#5a648f';
  const big = (n: string, label: string, c: string, from: number, fade = 0) => (
    <div style={{ position: 'absolute', left: 0, top: 0, width: 520, ...rise(prog(f, from, 14, s.ease)), ...(fade ? { opacity: prog(f, from, 14, s.ease) * (1 - prog(f, fade - 6, 10, s.ease)) } : {}) }}>
      <div style={{ fontFamily: s.display, fontWeight: 800, fontSize: 210, lineHeight: 0.95, letterSpacing: '-0.05em', color: c }}>{n}</div>
      <div style={{ marginTop: 16, fontFamily: s.display, fontWeight: 700, fontSize: 48, lineHeight: 1.12, letterSpacing: '-0.025em', color: s.fg }}>{label}</div>
    </div>
  );
  // the scale of the bar: 0 to 10 percent
  const W = cols * step - gap, x = (v: number) => (v / 0.1) * W;
  const lastRow = Math.floor((b.cases - 1) / cols), restCol = (b.right + b.early) % cols;
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Ground s={s} />
      <AbsoluteFill style={{ opacity: 1 - away, transform: `scale(${1 - 0.05 * away})` }}>
        {Array.from({ length: b.cases }, (_, i) => {
          const p = prog(f, at('cases') - 6 + i * 0.35, 10, s.ease), ok = i < b.right, bad = i >= b.right && i < b.right + b.early;
          const g = ok ? prog(lit * (b.right + 3), i, 3, (t) => t) : prog(f, bad ? early + (i - b.right) * 6 : early + 12, 10, s.ease);
          return <span key={i} style={{ position: 'absolute', left: left + (i % cols) * step, top: top + Math.floor(i / cols) * step, width: size, height: size, borderRadius: 16, background: '#1b2147', boxShadow: `inset 0 0 0 2px ${alpha('#98a1cf', 0.3)}`, opacity: p, transform: `scale(${(0.6 + 0.4 * p) * (bad ? 1 + 0.1 * g : 1)})` }}>
            <span style={{ position: 'absolute', inset: 0, borderRadius: 16, background: ok ? SAY.built.c : bad ? amber : grey, opacity: g * (ok ? 0.4 + 0.6 * (1 - prog(f, early, 12, s.ease)) : 1) }} />
          </span>;
        })}
        <div style={{ position: 'absolute', left: left + restCol * step, top: top + (lastRow + 1) * step + 2, width: rest * step - gap, textAlign: 'center', borderTop: `4px solid ${grey}`, paddingTop: 8, fontFamily: s.body, fontWeight: 700, fontSize: 30, color: '#b3bbdf', opacity: prog(f, early + 14, 12, s.ease) }}>{rest} other misses</div>
        <div style={{ position: 'absolute', left: left + W + 90, top: top + 30 }}>
          {big(String(b.cases), `cases, ${b.repos} open-source projects`, s.fg, at('cases') - 4, at('right'))}
          {big(`${pct}%`, `right: ${b.right} of ${b.cases}`, SAY.built.c, at('right'), early)}
          {big(String(b.early), `of ${b.unfinished} unfinished tickets called done`, amber, early)}
        </div>
        <div style={{ position: 'absolute', left, top: 756, width: W + 700, ...rise(prog(f, bar - 4, 14, s.ease)) }}>
          <div style={{ position: 'relative', height: 34, width: W, borderRadius: 17, background: '#1b2147' }}>
            <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 17, width: x(rate) * prog(f, bar + 4, 20, s.ease), background: amber }} />
            <div style={{ position: 'absolute', left: x(b.bar) - 3, top: -18, width: 7, height: 70, borderRadius: 3, background: s.fg }} />
          </div>
          <div style={{ position: 'absolute', left: x(b.bar), top: 60, transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontFamily: s.body, fontWeight: 700, fontSize: 34, color: s.fg }}>Our bar: {Math.round(b.bar * 100)}%</div>
          <div style={{ position: 'absolute', left: W + 90, top: -14, whiteSpace: 'nowrap', fontFamily: s.display, fontWeight: 700, fontSize: 52, letterSpacing: '-0.02em', color: amber, opacity: prog(f, bar + 14, 12, s.ease) }}>{Math.round(rate * 100)}%, missed</div>
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ justifyContent: 'center', paddingLeft: 170, paddingBottom: 110, fontFamily: s.display, fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.16 }}>
        <div style={{ fontSize: 104, color: s.muted, ...rise(prog(f, never, 14, s.ease)) }}>Dowser never closes a ticket.</div>
        <div style={{ fontSize: 210, color: SAY.built.c, marginTop: 10, ...rise(prog(f, at('you') - 2, 12, s.ease)) }}>You do.</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

// ---- Rovo and Automation: said, and named beside the gadget; they are not shown because they were not filmed ----------
export function AlsoIn({ ctx }: MomentProps) {
  const f = useCurrentFrame(), s = useStyle();
  const tag = (t: string, sub: string, at: number, top: number) => (
    <div style={{ position: 'absolute', right: 70, top, width: 430, padding: '18px 26px 20px', borderRadius: 16, background: 'rgba(17, 21, 52, 0.96)', boxShadow: `inset 0 0 0 2px ${alpha(s.accent, 0.7)}, 0 18px 50px rgba(0,0,0,.5)`, ...rise(prog(f, at - 2, 12, s.ease), 26) }}>
      <div style={{ fontFamily: s.display, fontWeight: 800, fontSize: 44, letterSpacing: '-0.03em', color: s.fg }}>{t}</div>
      <div style={{ fontFamily: s.body, fontWeight: 600, fontSize: 25, color: s.muted, marginTop: 2 }}>{sub}</div>
    </div>
  );
  return <AbsoluteFill>{tag('Rovo', 'Ask if a ticket is done', ctx.cue('rovo'), 470)}{tag('Automation', 'Check from a rule', ctx.cue('automation'), 620)}</AbsoluteFill>;
}

// ---- the end: the finished map stays, the name comes forward --------------------------------------------------------
export function EndHero({ ctx }: MomentProps) {
  const f = useCurrentFrame(), s = useStyle();
  const p = prog(f, 4, 22, s.ease), find = prog(f, ctx.cue('find') - 3, 16, s.ease), url = prog(f, ctx.cue('find') + 24, 16, s.ease);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ opacity: interpolate(p, [0, 1], [0, 1]), background: `radial-gradient(1200px 640px at 50% 44%, ${alpha(s.bg, 0.95)} 38%, ${alpha(s.bg, 0.5)} 100%)` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingBottom: 110 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 34 }}>
          <Mark f={f} size={150} s={s} />
          <div style={{ fontFamily: s.display, fontWeight: 800, fontSize: 132, letterSpacing: '-0.045em', color: s.fg, ...rise(p) }}>Dowser for Jira</div>
        </div>
        <div style={{ marginTop: 34, fontFamily: s.display, fontWeight: 700, fontSize: 66, letterSpacing: '-0.025em', color: '#4be3a0', ...rise(find) }}>Find out what's still true.</div>
        <div style={{ marginTop: 34, fontFamily: s.mono, fontSize: 32, color: s.muted, ...rise(url, 14) }}>github.com/xkazm04/dowser</div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
