// What the film draws over and under the footage: captions and labels in the band the camera leaves free (PIC in camera.mjs),
// the cursor and the rings.
// Frame-pure: every value is a function of the frame, the props and the take.
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { alpha, prog, useStyle, type MomentProps } from '@film/kit';

/** The height of the band under the footage. */
const BAND = 140;

/** The narration, a few words at a time, each part from its first spoken word to the next part's. */
export function Captions({ props, ctx }: MomentProps<{ parts: string[] }>) {
  const f = useCurrentFrame(), s = useStyle();
  const starts = props.parts.map((_, i) => ctx.cue(`c${i}`));
  let i = -1;
  while (i + 1 < starts.length && starts[i + 1] - 2 <= f) i += 1;
  if (i < 0) return null;
  const p = prog(f, starts[i] - 2, 6, s.ease);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'flex-end' }}>
      <div style={{ height: BAND, display: 'flex', alignItems: 'center', paddingBottom: 6, color: '#fff', fontFamily: s.body, fontWeight: 600, fontSize: 44, lineHeight: 1.25, letterSpacing: '-0.005em', whiteSpace: 'nowrap', opacity: 0.35 + 0.65 * p }}>
        {props.parts[i]}
      </div>
    </AbsoluteFill>
  );
}

/** The pointer the capture moved, drawn large enough to see, with a ring where it pressed. */
export function Cursor({ ctx }: MomentProps) {
  const f = useCurrentFrame();
  const r = ctx.takeBeat?.record as { cursor?: (0 | [number, number])[]; pressed?: number[] } | undefined;
  const at = r?.cursor?.[Math.min(f, (r.cursor?.length ?? 1) - 1)];
  if (!at) return null;
  const last = (r?.pressed ?? []).filter((n) => n <= f).pop();
  const since = last === undefined ? 99 : f - last;
  const press = since < 6 ? 1 - since / 6 : 0;
  return (
    <AbsoluteFill>
      {since < 18 ? <div style={{ position: 'absolute', left: at[0] - 46, top: at[1] - 46, width: 92, height: 92, borderRadius: 99, border: '5px solid #a99bff', opacity: 1 - since / 18, transform: `scale(${0.35 + since / 22})` }} /> : null}
      <svg width={50} height={50} viewBox="0 0 24 24" style={{ position: 'absolute', left: at[0] - 9, top: at[1] - 6, transform: `scale(${1 - 0.16 * press})`, transformOrigin: '9px 6px', filter: 'drop-shadow(0 3px 6px rgba(0,0,0,.55))' }}>
        <path d="M4.5 3v15.2l4.1-3.8 2.6 6 2.7-1.2-2.6-5.8h5.6z" fill="#fff" stroke="#0b0e24" strokeWidth={1.3} strokeLinejoin="round" />
      </svg>
    </AbsoluteFill>
  );
}

/** What the picture is, in the band beside the captions: what kind of record on the left, whose screens on the right. */
export function Labels({ props, ctx }: MomentProps<{ speed?: boolean; note?: string; jira?: boolean; late?: boolean }>) {
  const f = useCurrentFrame(), s = useStyle();
  // a late label waits for the last press of the pointer
  const pressed = (ctx.takeBeat?.record?.pressed ?? []) as number[];
  if (props.late && !(f >= pressed[pressed.length - 1])) return null;
  const cell = { position: 'absolute', bottom: 0, height: BAND, width: 390, display: 'flex', alignItems: 'center', fontFamily: s.body, fontWeight: 600, fontSize: 24, lineHeight: 1.3, color: s.muted } as const;
  const left = props.speed ? 'A real check: waits skipped, this part slowed down' : props.note;
  return (
    <AbsoluteFill>
      {left ? <div style={{ ...cell, left: 40 }}><span style={{ borderLeft: `4px solid ${s.accent}`, paddingLeft: 14 }}>{left}</span></div> : null}
      {props.jira ? <div style={{ ...cell, right: 40, justifyContent: 'flex-end', textAlign: 'right' }}><span style={{ borderRight: `4px solid ${s.accent}`, paddingRight: 14 }}>Jira stand-in,<br />real Dowser screens</span></div> : null}
    </AbsoluteFill>
  );
}

/** The rings the camera put around parts of the page; each has its box for every frame, so it moves with the picture. */
export function Ring({ ctx }: MomentProps) {
  const f = useCurrentFrame(), s = useStyle();
  const rings = (ctx.takeBeat?.record?.rings ?? []) as { from: number; path: number[][] }[];
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 940, overflow: 'hidden' }}>
      {rings.map((r, i) => {
        const at = r.path[f - r.from];
        if (!at) return null;
        const p = prog(f, r.from, 10, s.ease), pad = 12;
        return <div key={i} style={{ position: 'absolute', left: at[0] - pad, top: at[1] - pad + 2, width: at[2] + 2 * pad, height: at[3] + 2 * pad - 4, borderRadius: 14, border: `6px solid ${s.accent2}`, boxShadow: `0 0 44px ${alpha(s.accent2, 0.55)}`, opacity: p, transform: `scale(${1.4 - 0.4 * p})` }} />;
      })}
    </div>
  );
}
