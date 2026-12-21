// Dowser's film heroes. Every one draws on the narration's own words: ctx.cue(name) is the frame its phrase is spoken.
// Frame-pure: no state, effects, timers or randomness.
import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { alpha, capsStyle, prog, useStyle, type MomentProps } from '@film/kit';
import { Arrow, Dot, Grain, LENS, Mark, Pill, Wash, card, cueOr, rise } from './parts.tsx';

// ---- intro: the mark, the name, and what it does as the narrator says it ------------------------------------------
export function IntroHero({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const name = prog(f, 14, 20, s.ease);
  const tag = prog(f, 26, 20, s.ease);
  const cues = [cueOr(ctx, 'reads', 60), cueOr(ctx, 'finds', 90), cueOr(ctx, 'jira', 140)];
  const lift = prog(f, cues[0] - 16, 22, s.ease);
  const steps = [
    { k: 'Reads your code', sub: 'in Claude Code or Codex', c: s.accent },
    { k: 'Finds what is next', sub: 'four lenses, every claim quoted', c: s.accent2 },
    { k: 'Brings it into Jira', sub: 'your team decides', c: '#0c66e4' },
  ];
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Wash s={s} />
      <Grain s={s} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 48, transform: `translateY(${interpolate(lift, [0, 1], [0, -170])}px)` }}>
          <Mark f={f} size={210} s={s} />
          <div>
            <div style={{ fontFamily: s.display, fontSize: 190, fontWeight: 700, color: s.fg, letterSpacing: '-0.035em', lineHeight: 0.95, ...rise(name, 40) }}>Dowser</div>
            <div style={{ fontFamily: s.display, fontSize: 46, color: s.muted, marginTop: 14, ...rise(tag, 18) }}>
              finds what your product should do next
            </div>
          </div>
        </div>
      </AbsoluteFill>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 690, display: 'flex', justifyContent: 'center', gap: 36 }}>
        {steps.map((st, i) => {
          const p = prog(f, cues[i] - 4, 18, s.ease);
          return (
            <div key={st.k} style={{ ...card(s, { width: 470, padding: '30px 34px', borderTop: `6px solid ${st.c}` }), ...rise(p, 34) }}>
              <div style={{ fontFamily: s.display, fontSize: 40, fontWeight: 700, color: s.fg }}>{st.k}</div>
              <div style={{ fontFamily: s.body, fontSize: 27, color: s.muted, marginTop: 8 }}>{st.sub}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

// ---- the problem: two docs that stopped being true, and a backlog that never hears of it ---------------------------
export function ProblemHero({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const head = prog(f, 2, 18, s.ease);
  const a = cueOr(ctx, 'setup', 120);
  const b = cueOr(ctx, 'guide', 200);
  const c = cueOr(ctx, 'ticket', 280);
  const pa = prog(f, a - 6, 16, s.ease);
  const pb = prog(f, b - 6, 16, s.ease);
  const pc = prog(f, c - 6, 16, s.ease);
  const strikeA = prog(f, a + 30, 14, s.ease);
  const strikeB = prog(f, b + 30, 14, s.ease);
  const red = '#c9372c';
  const doc = (title: string, lineText: string, verdict: string, p: number, strike: number) => (
    <div style={{ ...card(s, { width: 840, padding: '30px 36px' }), ...rise(p, 40) }}>
      <div style={{ ...capsStyle(s, 20), color: s.muted }}>{title}</div>
      {[0.9, 0.7].map((w, i) => <div key={i} style={{ height: 14, width: `${w * 100}%`, borderRadius: 7, background: alpha(s.fg, 0.08), marginTop: 18 }} />)}
      <div style={{ position: 'relative', marginTop: 20, fontFamily: s.mono, fontSize: 25, whiteSpace: 'nowrap', color: s.fg, padding: '12px 16px', borderRadius: 10, background: alpha(s.accent2, 0.1) }}>
        {lineText}
        <div style={{ position: 'absolute', left: 16, right: 16, top: '50%', height: 4, background: red, transform: `scaleX(${strike})`, transformOrigin: 'left' }} />
      </div>
      <div style={{ marginTop: 16, fontFamily: s.body, fontSize: 28, fontWeight: 600, color: red, opacity: strike }}>{verdict}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Wash s={s} />
      <Grain s={s} />
      <div style={{ position: 'absolute', left: 160, top: 120, ...rise(head, 24) }}>
        <div style={{ ...capsStyle(s, 22), color: s.accent }}>The problem</div>
        <div style={{ fontFamily: s.display, fontSize: 84, fontWeight: 700, color: s.fg, letterSpacing: '-0.02em', marginTop: 10 }}>Code moves on. Docs don't.</div>
      </div>
      <div style={{ position: 'absolute', left: 160, top: 360, display: 'flex', flexDirection: 'column', gap: 34 }}>
        {doc('README · Quickstart', '5. verify --trust ./plumbline.trust.json', 'No step creates this file', pa, strikeA)}
        {doc('Observability guide', 'A failure bar opens that day\'s runs', 'Nothing reads the date', pb, strikeB)}
      </div>
      <div style={{ position: 'absolute', right: 160, top: 360, width: 600, ...rise(pc, 40) }}>
        <div style={{ ...card(s, { padding: '30px 34px' }) }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ ...capsStyle(s, 20), color: s.muted }}>Backlog</div>
            <Pill s={s} color={s.muted} bg={alpha(s.fg, 0.06)} style={{ fontSize: 22, padding: '6px 16px' }}>0 tickets</Pill>
          </div>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ marginTop: 22, height: 86, borderRadius: 14, border: `3px dashed ${alpha(s.fg, 0.16)}` }} />
          ))}
          <div style={{ marginTop: 22, fontFamily: s.body, fontSize: 30, color: s.fg, fontWeight: 600 }}>Nobody files a ticket for a doc that drifted.</div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

// ---- how it works: the skill beside the code, four lenses, the inbox in Jira, and the loop back --------------------
export function HowHero({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const at = {
    skill: cueOr(ctx, 'skill', 60), lenses: cueOr(ctx, 'lenses', 150), opp: cueOr(ctx, 'opp', 180), ux: cueOr(ctx, 'ux', 220),
    docs: cueOr(ctx, 'docs', 260), sec: cueOr(ctx, 'sec', 300), jira: cueOr(ctx, 'jira', 360), decides: cueOr(ctx, 'decides', 420),
  };
  const head = prog(f, 0, 18, s.ease);
  const pRepo = prog(f, 6, 18, s.ease);
  const pSkill = prog(f, at.skill - 4, 18, s.ease);
  const pJira = prog(f, at.jira - 4, 18, s.ease);
  const pTeam = prog(f, at.decides - 4, 18, s.ease);
  const a1 = prog(f, at.skill + 6, 16, s.ease);
  const a2 = prog(f, at.jira - 10, 16, s.ease);
  const a3 = prog(f, at.decides + 10, 22, s.ease);
  const lenses = [
    { n: 'Product opportunities', c: LENS.opp, t: at.opp },
    { n: 'UX friction', c: LENS.ux, t: at.ux },
    { n: 'Docs that drifted', c: LENS.docs, t: at.docs },
    { n: 'Security', c: LENS.sec, t: at.sec },
  ];
  const box = (x: number, y: number, w: number, h: number, p: number, children: ReactNode, accent?: string) => (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, ...card(s, { padding: '28px 30px', borderTop: accent ? `6px solid ${accent}` : undefined }), ...rise(p, 30) }}>{children}</div>
  );
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Wash s={s} />
      <Grain s={s} />
      <div style={{ position: 'absolute', left: 160, top: 96, ...rise(head, 20) }}>
        <div style={{ ...capsStyle(s, 22), color: s.accent }}>How it works</div>
        <div style={{ fontFamily: s.display, fontSize: 72, fontWeight: 700, color: s.fg, letterSpacing: '-0.02em', marginTop: 8 }}>Two halves, one loop</div>
      </div>
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        <Arrow x1={430} y1={560} x2={540} y2={560} p={a1} color={alpha(s.fg, 0.4)} />
        <Arrow x1={1190} y1={560} x2={1300} y2={560} p={a2} color={alpha(s.fg, 0.4)} />
        <path d="M1530 790 C 1530 930, 860 930, 860 800" fill="none" stroke={s.accent2} strokeWidth={4} strokeDasharray="10 12" pathLength={1} style={{ strokeDasharray: 1, strokeDashoffset: 1 - a3 }} />
      </svg>
      {box(160, 430, 270, 260, pRepo, <>
        <div style={{ ...capsStyle(s, 18), color: s.muted }}>Your repository</div>
        <div style={{ fontFamily: s.mono, fontSize: 24, color: s.fg, marginTop: 18, lineHeight: 1.6 }}>src/<br />docs/<br />README.md</div>
      </>)}
      {box(540, 360, 650, 440, pSkill, <>
        <div style={{ ...capsStyle(s, 18), color: s.muted }}>The skill · in Claude Code or Codex</div>
        <div style={{ fontFamily: s.display, fontSize: 44, fontWeight: 700, color: s.fg, marginTop: 10 }}>/dowser</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 24 }}>
          {lenses.map((l) => {
            const p = prog(f, l.t - 4, 14, s.ease);
            return (
              <div key={l.n} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 18px', borderRadius: 12, background: alpha(l.c, 0.09), ...rise(p, 16) }}>
                <Dot c={l.c} size={16} />
                <span style={{ fontFamily: s.body, fontSize: 30, fontWeight: 600, color: s.fg }}>{l.n}</span>
              </div>
            );
          })}
        </div>
      </>, s.accent)}
      {box(1300, 360, 460, 440, pJira, <>
        <div style={{ ...capsStyle(s, 18), color: s.muted }}>Dowser for Jira</div>
        <div style={{ fontFamily: s.display, fontSize: 40, fontWeight: 700, color: s.fg, marginTop: 10 }}>Triage inbox</div>
        {[0.95, 0.8, 0.88].map((w, i) => (
          <div key={i} style={{ marginTop: 18, padding: '14px 16px', borderRadius: 12, background: alpha(s.fg, 0.04), display: 'flex', alignItems: 'center', gap: 12 }}>
            <Dot c={[LENS.docs, LENS.sec, LENS.ux][i]} />
            <div style={{ height: 12, width: `${w * 70}%`, borderRadius: 6, background: alpha(s.fg, 0.14) }} />
          </div>
        ))}
        <div style={{ display: 'flex', gap: 12, marginTop: 22, ...rise(pTeam, 12) }}>
          <Pill s={s} color="#fff" bg="#0c66e4" style={{ fontSize: 24, padding: '8px 18px' }}>Accept</Pill>
          <Pill s={s} color={s.fg} bg={alpha(s.fg, 0.07)} style={{ fontSize: 24, padding: '8px 18px' }}>Reject</Pill>
          <Pill s={s} color={s.fg} bg={alpha(s.fg, 0.07)} style={{ fontSize: 24, padding: '8px 18px' }}>Snooze</Pill>
        </div>
      </>, '#0c66e4')}
      <div style={{ position: 'absolute', left: 880, top: 940, fontFamily: s.body, fontSize: 30, fontWeight: 600, color: s.accent2, opacity: a3 }}>
        decisions teach the next scan
      </div>
    </AbsoluteFill>
  );
}

// ---- chapter opener: covers the first seconds of a capture beat, then wipes up to the real page -------------------
export function ChapterCard({ props, ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const n = String(props.n ?? '');
  const name = String(props.name ?? '');
  const note = typeof props.note === 'string' ? props.note : '';
  const out = 14;
  const exit = prog(f, ctx.durFrames - out, out, s.easeIn);
  const pn = prog(f, 0, 16, s.ease);
  const pt = prog(f, 4, 18, s.ease);
  const pr = prog(f, 10, 20, s.ease);
  return (
    <AbsoluteFill style={{ clipPath: `inset(0 0 ${exit * 100}% 0)` }}>
      <AbsoluteFill style={{ background: s.bg }} />
      <Wash s={s} />
      <Grain s={s} />
      <AbsoluteFill style={{ justifyContent: 'center', paddingLeft: 200 }}>
        <div style={{ fontFamily: s.display, fontSize: 64, fontWeight: 700, color: s.accent, ...rise(pn, 20) }}>{n}</div>
        <div style={{ fontFamily: s.display, fontSize: 150, fontWeight: 700, color: s.fg, letterSpacing: '-0.03em', lineHeight: 1, marginTop: 6, ...rise(pt, 36) }}>{name}</div>
        <div style={{ width: 220 * pr, height: 6, borderRadius: 3, background: s.accent2, marginTop: 34 }} />
        {note ? <div style={{ fontFamily: s.body, fontSize: 36, color: s.muted, marginTop: 26, ...rise(pr, 16) }}>{note}</div> : null}
      </AbsoluteFill>
      {exit > 0 && exit < 1 ? <div style={{ position: 'absolute', left: 0, right: 0, bottom: `${exit * 100}%`, height: 8, background: s.accent }} /> : null}
    </AbsoluteFill>
  );
}

// ---- proof: the campaign's numbers, said and shown -----------------------------------------------------------------
export function ProofHero({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const head = prog(f, 0, 18, s.ease);
  const tB = cueOr(ctx, 'back', 90);
  const tR = cueOr(ctx, 'real', 170);
  const stats = [
    { v: 10, label: 'scans of Dowser\'s own code', at: 8, suffix: '' },
    { v: 0, label: 'rejected items came back', at: tB - 6, suffix: '', hero: true },
    { v: 65, label: 'of 65 proposals were real', at: tR - 6, suffix: '' },
  ];
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Wash s={s} />
      <Grain s={s} />
      <div style={{ position: 'absolute', left: 160, top: 150, ...rise(head, 20) }}>
        <div style={{ ...capsStyle(s, 22), color: s.accent }}>The proof · a simulated team, ten scans</div>
        <div style={{ fontFamily: s.display, fontSize: 80, fontWeight: 700, color: s.fg, letterSpacing: '-0.02em', marginTop: 10 }}>What you say no to stays out</div>
      </div>
      <div style={{ position: 'absolute', left: 160, right: 160, top: 470, display: 'flex', gap: 40 }}>
        {stats.map((st) => {
          const p = prog(f, st.at, 18, s.ease);
          const count = prog(f, st.at, 30, s.ease);
          const shown = Math.round(st.v * count);
          return (
            <div key={st.label} style={{ flex: 1, ...card(s, { padding: '44px 44px', borderTop: `8px solid ${st.hero ? s.accent2 : s.accent}` }), ...rise(p, 40) }}>
              <div style={{ fontFamily: s.display, fontSize: 150, fontWeight: 700, color: st.hero ? s.accent2 : s.fg, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{shown}</div>
              <div style={{ fontFamily: s.body, fontSize: 34, color: s.muted, marginTop: 18 }}>{st.label}</div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

// ---- the close: one loop, drawn as the narrator names its parts ---------------------------------------------------
export function LoopHero({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const s = useStyle();
  const cx = 960, cy = 560, r = 300;
  const nodes = [
    { k: 'Your code', at: cueOr(ctx, 'code', 10), a: -90, c: s.accent },
    { k: 'Your docs', at: cueOr(ctx, 'docs', 40), a: 30, c: LENS.docs },
    { k: 'Your team\'s decisions', at: cueOr(ctx, 'decisions', 80), a: 150, c: s.accent2 },
  ];
  const sharp = cueOr(ctx, 'sharper', 140);
  const ring = prog(f, 4, Math.max(20, sharp - 4), s.ease);
  const spin = interpolate(f, [sharp, sharp + 90], [0, 40], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const pS = prog(f, sharp, 20, s.ease);
  return (
    <AbsoluteFill style={{ background: s.bg }}>
      <Wash s={s} />
      <Grain s={s} />
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke={alpha(s.accent, 0.35)} strokeWidth={6} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - ring} transform={`rotate(${-90 + spin} ${cx} ${cy})`} />
      </svg>
      <div style={{ position: 'absolute', left: cx - 70, top: cy - 70 }}>
        <Mark f={f} size={140} s={s} />
      </div>
      {nodes.map((n) => {
        const p = prog(f, n.at - 4, 16, s.ease);
        const x = cx + r * Math.cos((n.a * Math.PI) / 180);
        const y = cy + r * Math.sin((n.a * Math.PI) / 180);
        return (
          <div key={n.k} style={{ position: 'absolute', left: x, top: y, transform: `translate(-50%, -50%) translateY(${(1 - p) * 24}px)`, opacity: Math.min(1, p * 1.4) }}>
            <Pill s={s} color={s.fg} bg="#fff" style={{ fontSize: 38, padding: '18px 32px', boxShadow: `0 18px 40px ${alpha(s.fg, 0.14)}`, borderLeft: `8px solid ${n.c}` }}>{n.k}</Pill>
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 70, textAlign: 'center', fontFamily: s.display, fontSize: 54, fontWeight: 700, color: s.fg, ...rise(pS, 20) }}>
        Every scan gets <span style={{ color: s.accent }}>sharper</span>
      </div>
    </AbsoluteFill>
  );
}
