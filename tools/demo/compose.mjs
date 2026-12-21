// @ts-check
/// <reference lib="dom" />
// Demo recorder, edit half: renders the video from a capture (tools/demo/record.mjs) - the screencast frames plus
// the timeline of cards, captions, focus, notes, cursor, clicks, chapters and cuts. Each output frame is one state of
// an HTML stage, computed from the timeline at that instant and screenshotted by a headless Chromium into ffmpeg, so
// the edit is deterministic: the same capture renders the same video, and changing a caption needs no new take.
//
//   node tools/demo/compose.mjs <capture dir> [--out file.mp4] [--fps 30] [--audio voice.m4a] [--from s] [--to s]
//
// The timeline is plain JSON (capture.json): edit a caption's text there and render again.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (/** @type {string} */ n, /** @type {string} */ dflt) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const capDir = resolve(args[0] ?? '');
const cap = JSON.parse(readFileSync(join(capDir, 'capture.json'), 'utf8'));
const out = resolve(opt('out', join(capDir, '..', `${cap.scene}.mp4`)));
const FPS = Number(opt('fps', '30'));
const audio = opt('audio', '');
const W = 1920, H = 1080;
const K = W / cap.viewport.width; // CSS px -> stage px

// ---- time: cuts remove dead capture time ------------------------------------------------------------------------
const DIP_OUT = 280, DIP_IN = 420;
/** @type {{start: number, end: number}[]} */
const cuts = [];
for (const e of cap.timeline) {
  if (e.type !== 'cut') continue;
  if (e.phase === 'start') cuts.push({ start: e.t, end: e.t });
  else if (cuts.length) cuts[cuts.length - 1].end = e.t;
}
const removed = cuts.map((c) => ({ from: Math.min(c.start + DIP_OUT, c.end), to: c.end })).filter((r) => r.to > r.from);
const capStart = cap.t0;
const capEnd = cap.t1;
const outDuration = capEnd - capStart - removed.reduce((s, r) => s + r.to - r.from, 0);
/** Output ms -> capture wall-clock ms. @param {number} o */
function toCap(o) {
  let c = capStart + o;
  for (const r of removed) if (c >= r.from) c += r.to - r.from;
  return c;
}
/** How dark the dip is at capture time c (0..1). @param {number} c */
function dip(c) {
  let a = 0;
  for (const k of cuts) {
    if (c >= k.start && c < k.start + DIP_OUT) a = Math.max(a, (c - k.start) / DIP_OUT);
    if (c >= k.end && c < k.end + DIP_IN) a = Math.max(a, 1 - (c - k.end) / DIP_IN);
  }
  return a;
}

// ---- helpers ----------------------------------------------------------------------------------------------------
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.max(a, Math.min(b, v));
const ease = (/** @type {number} */ p) => { const x = clamp(p, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const lerp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ p) => a + (b - a) * p;
/** Last event of a type at or before c. @param {string} type @param {number} c */
function last(type, c) {
  let found;
  for (const e of cap.timeline) { if (e.t > c) break; if (e.type === type) found = e; }
  return found;
}
/** @param {string} type @param {number} c */
function previous(type, c) {
  /** @type {any[]} */ const seen = [];
  for (const e of cap.timeline) { if (e.t > c) break; if (e.type === type) seen.push(e); }
  return seen.length > 1 ? seen[seen.length - 2] : undefined;
}

// ---- camera -----------------------------------------------------------------------------------------------------
/** @typedef {{s: number, tx: number, ty: number}} Cam */
const NOTE_W = 470;
const CAM_MS = 750;
/** The camera a focus event asks for. @param {any} e @returns {Cam} */
function camFor(e) {
  if (!e?.rect) return { s: 1, tx: 0, ty: 0 };
  const R = { x: e.rect.x * K, y: e.rect.y * K, w: e.rect.width * K, h: e.rect.height * K };
  const room = e.note ? W - NOTE_W - 140 : W;
  let s = Math.min(e.zoom ?? 1.6, (0.88 * room) / R.w, (0.78 * H) / R.h);
  s = Math.max(1, s);
  const cx = e.note ? room / 2 + 30 : W / 2;
  const tx = clamp(cx - s * (R.x + R.w / 2), W - W * s, 0);
  const ty = clamp(H / 2 - s * (R.y + R.h / 2), H - H * s, 0);
  return { s, tx, ty };
}
// Each focus event starts from wherever the camera was when it fired.
const focusEvents = cap.timeline.filter((/** @type {any} */ e) => e.type === 'focus');
/** @type {Cam} */
let camNow = { s: 1, tx: 0, ty: 0 };
for (let i = 0; i < focusEvents.length; i++) {
  const e = focusEvents[i];
  const prev = focusEvents[i - 1];
  if (prev) {
    const p = ease((e.t - prev.t) / CAM_MS);
    camNow = { s: lerp(prev.from.s, prev.to.s, p), tx: lerp(prev.from.tx, prev.to.tx, p), ty: lerp(prev.from.ty, prev.to.ty, p) };
  }
  e.from = camNow;
  e.to = camFor(e);
}
// A cut (a page change) resets the camera at once.
/** @param {number} c @returns {Cam} */
function camAt(c) {
  const e = last('focus', c);
  const k = [...cuts].reverse().find((x) => x.end <= c);
  if (!e || (k && k.end >= e.t)) return { s: 1, tx: 0, ty: 0 };
  const p = ease((c - e.t) / CAM_MS);
  return { s: lerp(e.from.s, e.to.s, p), tx: lerp(e.from.tx, e.to.tx, p), ty: lerp(e.from.ty, e.to.ty, p) };
}
/** CSS rect -> screen rect under a camera. @param {any} r @param {Cam} cam */
const screenRect = (r, cam) => ({ x: r.x * K * cam.s + cam.tx, y: r.y * K * cam.s + cam.ty, w: r.width * K * cam.s, h: r.height * K * cam.s });

// ---- one frame's state ------------------------------------------------------------------------------------------
const frames = cap.frames;
/** @param {number} c */
function frameAt(c) {
  let lo = 0, hi = frames.length - 1, best = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (frames[m].t <= c) { best = m; lo = m + 1; } else hi = m - 1; }
  return frames[best]?.file;
}

/** @param {number} c */
function stateAt(c) {
  const cam = camAt(c);
  // card
  const cardIn = last('card', c);
  /** @type {any} */ let card = null;
  if (cardIn) {
    if (cardIn.phase === 'in') card = { ...cardIn, age: c - cardIn.t, alpha: 1 };
    else {
      const before = previous('card', c);
      const since = c - cardIn.t;
      if (before?.phase === 'in' && since < 450) card = { ...before, age: cardIn.t - before.t + since, alpha: 1 - since / 450 };
    }
  }
  // focus: spotlight and note
  const f = last('focus', c);
  const cutSince = [...cuts].reverse().find((x) => x.end <= c);
  /** @type {any} */ let spot = null;
  if (f?.rect && !(cutSince && cutSince.end >= f.t)) {
    const r = screenRect(f.rect, cam);
    const age = c - f.t;
    spot = { ...r, alpha: f.spot === false ? 0 : ease((age - 250) / 400), noteAlpha: ease((age - 500) / 400) };
    if (f.note) {
      const right = W - (r.x + r.w);
      const side = right >= NOTE_W + 70 ? 'right' : r.x >= NOTE_W + 70 ? 'left' : 'below';
      const nx = side === 'right' ? r.x + r.w + 40 : side === 'left' ? r.x - NOTE_W - 40 : clamp(r.x, 40, W - NOTE_W - 40);
      const ny = side === 'below' ? clamp(r.y + r.h + 30, 40, H - 260) : clamp(r.y, 90, H - 330);
      spot.note = { ...f.note, x: nx, y: ny, side };
    }
  } else if (f && !f.rect && !(cutSince && cutSince.end >= f.t)) {
    // fading out the previous focus
    const before = previous('focus', c);
    const since = c - f.t;
    if (before?.rect && since < 350) {
      const r = screenRect(before.rect, cam);
      spot = { ...r, alpha: before.spot === false ? 0 : 1 - since / 350, noteAlpha: 1 - since / 250, note: undefined };
    }
  }
  // caption
  const s = last('say', c);
  /** @type {any} */ let say = null;
  if (s?.text) say = { text: s.text, alpha: ease((c - s.t) / 280) };
  else if (s) {
    const before = previous('say', c);
    if (before?.text && c - s.t < 280) say = { text: before.text, alpha: 1 - (c - s.t) / 280 };
  }
  if (say) say.top = !!spot && spot.alpha > 0 && spot.y + spot.h > H - 230 && spot.y > 260;
  // chapter rail
  const names = last('chapters', c)?.names ?? [];
  const ch = last('chapter', c);
  const rail = ch && ch.i >= 0 && names.length ? { names, i: ch.i, alpha: ease((c - ch.t) / 400) } : null;
  // cursor: visible from its first move until the next cut
  const m = last('cursor', c);
  /** @type {any} */ let cur = null;
  if (m && !(cutSince && cutSince.start >= m.t)) {
    const p = ease((c - m.t) / Math.max(1, m.dur));
    const x = lerp(m.from.x, m.to.x, p), y = lerp(m.from.y, m.to.y, p);
    cur = { x: x * K * cam.s + cam.tx, y: y * K * cam.s + cam.ty };
  }
  const clicks = cap.timeline
    .filter((/** @type {any} */ e) => e.type === 'click' && c >= e.t && c - e.t < 650)
    .map((/** @type {any} */ e) => ({ x: e.at.x * K * cam.s + cam.tx, y: e.at.y * K * cam.s + cam.ty, age: c - e.t }));
  return { frame: frameAt(c), cam, dark: dip(c), card, spot, say, rail, cur, clicks };
}

// ---- the stage --------------------------------------------------------------------------------------------------
const LOGO = '<svg viewBox="0 0 24 24"><path d="M12 22V12M12 12 5 3M12 12l7-9" fill="none" stroke="#4C9AFF" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="20" r="2" fill="#F5A524"/></svg>';
const STAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#050912}
:root{--ff:"Segoe UI Variable Display","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}[hidden]{display:none!important}
body{font-family:var(--ff);-webkit-font-smoothing:antialiased}
#cam{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0}
#frame{width:${W}px;height:${H}px;display:block}
#spot{position:absolute;border-radius:14px;box-shadow:0 0 0 3px #F5A524,0 0 0 4000px rgba(4,9,20,.58),0 0 40px 8px rgba(245,165,36,.35);pointer-events:none}
#note{position:absolute;width:${NOTE_W}px;padding:24px 28px 26px;border-radius:18px;background:rgba(10,17,34,.94);color:#fff;
 box-shadow:0 24px 60px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.08);border-left:6px solid #F5A524}
#note .k{font:700 15px/1.2 var(--ff);letter-spacing:.14em;text-transform:uppercase;color:#F5A524;margin-bottom:10px}
#note .t{font:650 29px/1.22 var(--ff)}
#note .b{font:400 21px/1.45 var(--ff);color:#c7d2e4;margin-top:12px}
#say{position:absolute;left:50%;max-width:1380px;padding:18px 34px 20px;border-radius:18px;background:rgba(8,14,30,.88);color:#fff;
 font:600 34px/1.3 var(--ff);text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.4),inset 0 0 0 1px rgba(255,255,255,.07)}
#rail{position:absolute;right:28px;top:22px;display:flex;align-items:center;gap:6px;padding:8px 10px 8px 14px;border-radius:999px;
 background:rgba(8,14,30,.86);box-shadow:0 10px 30px rgba(0,0,0,.35);color:#fff;font:600 17px/1 var(--ff)}
#rail svg{width:24px;height:24px;margin-right:6px}
#rail .s{padding:7px 13px;border-radius:999px;color:rgba(255,255,255,.5)}
#rail .s.on{background:#F5A524;color:#0b1020}
#rail .s.done{color:rgba(255,255,255,.85)}
#cur{position:absolute;width:34px;height:34px;margin:-3px 0 0 -5px;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45))}
.rip{position:absolute;border-radius:50%;border:4px solid #F5A524;pointer-events:none}
#dark{position:absolute;inset:0;background:#050912}
#card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#fff;
 background:radial-gradient(1200px 700px at 50% 38%,#13284d 0%,#0a1630 45%,#050912 100%);padding:0 140px}
#card:before{content:"";position:absolute;inset:0;opacity:.35;background-image:linear-gradient(rgba(76,154,255,.08) 1px,transparent 1px),
 linear-gradient(90deg,rgba(76,154,255,.08) 1px,transparent 1px);background-size:64px 64px;
 -webkit-mask-image:radial-gradient(900px 600px at 50% 45%,#000 30%,transparent 75%)}
#card>*{position:relative}
#card .logo{width:84px;height:84px;margin-bottom:34px}
#card .k{font:700 22px/1.2 var(--ff);letter-spacing:.2em;text-transform:uppercase;color:#F5A524;margin-bottom:24px}
#card .t{font:700 74px/1.1 var(--ff);letter-spacing:-.015em;max-width:1500px}
#card .t em{font-style:normal;color:#F5A524}
#card .u{font:400 33px/1.4 var(--ff);color:#b8c5dc;margin-top:28px;max-width:1300px}
#card .stats{display:flex;gap:28px;margin-top:56px}
#card .st{min-width:250px;padding:26px 30px;border-radius:20px;background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.09)}
#card .st b{display:block;font:700 64px/1 var(--ff);color:#fff;font-variant-numeric:tabular-nums}
#card .st span{display:block;margin-top:12px;font:500 20px/1.3 var(--ff);color:#9fb0cc}
#card .f{position:absolute;bottom:58px;font:500 22px/1.4 var(--ff);color:#7f91b0}
#card.end .t{font-size:96px}
</style></head><body>
<div id="cam"><img id="frame"></div><div id="spot" hidden></div><div id="note" hidden></div>
<svg id="cur" hidden viewBox="0 0 24 24"><path d="M4 2.5 19.5 12l-6.8 1.6 3.9 7.3-2.9 1.5-3.8-7.3L4 20.2z" fill="#fff" stroke="#0b1020" stroke-width="1.4" stroke-linejoin="round"/></svg>
<div id="ripples"></div><div id="say" hidden></div><div id="rail" hidden></div><div id="dark" style="opacity:0"></div><div id="card" hidden></div>
<script>
const LOGO=${JSON.stringify(LOGO)};
const $=(id)=>document.getElementById(id);
const ease=(p)=>{const x=Math.max(0,Math.min(1,p));return 1-Math.pow(1-x,3)};
const esc=(s)=>String(s).replace(/[&<>]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
let cardKey='';
function countUp(v,p){const m=/^([^0-9]*)([0-9][0-9,]*\\.?[0-9]*)(.*)$/.exec(v);if(!m)return v;const n=parseFloat(m[2].replace(/,/g,''));
 const dec=(m[2].split('.')[1]||'').length;return m[1]+(n*p).toFixed(dec)+m[3]}
function renderCard(c){
 const el=$('card');
 if(!c){el.hidden=true;cardKey='';return}
 const key=c.t+'|'+c.title;
 if(key!==cardKey){cardKey=key;el.className=c.style||'';
  el.innerHTML=(c.style==='chapter'?'':'<div class="logo a">'+LOGO+'</div>')+(c.kicker?'<div class="k a">'+esc(c.kicker)+'</div>':'')
   +'<div class="t a">'+c.title+'</div>'+(c.sub?'<div class="u a">'+c.sub+'</div>':'')
   +(c.stats?'<div class="stats">'+c.stats.map(s=>'<div class="st a"><b data-v="'+esc(s.value)+'"></b><span>'+esc(s.label)+'</span></div>').join('')+'</div>':'')
   +(c.foot?'<div class="f a">'+c.foot+'</div>':'')}
 el.hidden=false;el.style.opacity=String(c.alpha*Math.min(1,c.age/350));
 [...el.querySelectorAll('.a')].forEach((a,i)=>{const p=ease((c.age-150-i*170)/600);a.style.opacity=String(p);a.style.transform='translateY('+(28*(1-p))+'px)'});
 [...el.querySelectorAll('.st b')].forEach((b,i)=>{b.textContent=countUp(b.dataset.v,ease((c.age-700-i*170)/1100))});
}
window.apply=async(s)=>{
 const img=$('frame');
 if(s.frame&&img.dataset.f!==s.frame){img.dataset.f=s.frame;img.src=s.frame;await img.decode().catch(()=>{})}
 $('cam').style.transform='translate('+s.cam.tx+'px,'+s.cam.ty+'px) scale('+s.cam.s+')';
 const sp=$('spot'),no=$('note');
 if(s.spot&&s.spot.alpha>0){sp.hidden=false;Object.assign(sp.style,{left:s.spot.x+'px',top:s.spot.y+'px',width:s.spot.w+'px',height:s.spot.h+'px',opacity:s.spot.alpha})}else sp.hidden=true;
 if(s.spot&&s.spot.note&&s.spot.noteAlpha>0){const n=s.spot.note;no.hidden=false;
  const html=(n.kicker?'<div class="k">'+esc(n.kicker)+'</div>':'')+'<div class="t">'+esc(n.title)+'</div>'+(n.body?'<div class="b">'+esc(n.body)+'</div>':'');
  if(no.dataset.h!==html){no.dataset.h=html;no.innerHTML=html}
  const dx=n.side==='right'?-24:n.side==='left'?24:0,dy=n.side==='below'?-24:0,p=s.spot.noteAlpha;
  Object.assign(no.style,{left:n.x+'px',top:n.y+'px',opacity:p,transform:'translate('+dx*(1-p)+'px,'+dy*(1-p)+'px)'})}else no.hidden=true;
 const sy=$('say');
 if(s.say&&s.say.alpha>0){sy.hidden=false;if(sy.textContent!==s.say.text)sy.textContent=s.say.text;
  Object.assign(sy.style,{opacity:s.say.alpha,top:s.say.top?'96px':'auto',bottom:s.say.top?'auto':'56px',transform:'translate(-50%,'+(14*(1-s.say.alpha))+'px)'})}else sy.hidden=true;
 const r=$('rail');
 if(s.rail&&!s.card){r.hidden=false;const html=LOGO+s.rail.names.map((n,i)=>'<span class="s'+(i===s.rail.i?' on':i<s.rail.i?' done':'')+'">'+(i+1)+'&nbsp;&nbsp;'+esc(n)+'</span>').join('');
  if(r.dataset.h!==html){r.dataset.h=html;r.innerHTML=html}r.style.opacity=String(Math.max(.0,s.rail.alpha))}else r.hidden=true;
 const cu=$('cur');
 if(s.cur&&!s.card&&s.dark<1){cu.hidden=false;cu.style.left=s.cur.x+'px';cu.style.top=s.cur.y+'px'}else cu.hidden=true;
 $('ripples').innerHTML=s.clicks.map(c=>{const p=c.age/650,r=14+46*p;return '<div class="rip" style="left:'+(c.x-r)+'px;top:'+(c.y-r)+'px;width:'+2*r+'px;height:'+2*r+'px;opacity:'+(1-p)+'"></div>'}).join('');
 $('dark').style.opacity=String(s.dark);
 renderCard(s.card);
};
</script></body></html>`;

writeFileSync(join(capDir, 'stage.html'), STAGE);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.goto(pathToFileURL(join(capDir, 'stage.html')).href);

const from = Number(opt('from', '0')) * 1000;
const to = Math.min(outDuration, Number(opt('to', String(outDuration / 1000))) * 1000);
const ffArgs = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-'];
if (audio) ffArgs.push('-i', audio, '-c:a', 'aac', '-b:a', '192k', '-shortest');
ffArgs.push('-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);
const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((res, rej) => ff.on('close', (code) => (code === 0 ? res(undefined) : rej(new Error(`ffmpeg exited ${code}`)))));

const total = Math.ceil(((to - from) / 1000) * FPS);
const started = Date.now();
for (let i = 0; i < total; i++) {
  const o = from + (i * 1000) / FPS;
  await page.evaluate((s) => /** @type {any} */ (window).apply(s), stateAt(toCap(o)));
  const jpg = await page.screenshot({ type: 'jpeg', quality: 93 });
  if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
  if (i % (FPS * 10) === 0) process.stdout.write(`[compose] ${(o / 1000).toFixed(0)} s of ${(to / 1000).toFixed(0)} s (${((Date.now() - started) / 1000).toFixed(0)} s elapsed)\n`);
}
ff.stdin.end();
await done;
await browser.close();
process.stdout.write(`${out}\n`);
