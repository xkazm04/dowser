// @ts-check
// The moving part of the field map: one canvas, one frame loop that stops when nothing moves. It takes FieldStates and
// animates the events between two of them; where a jump is too large to animate it settles on the newest state.
import { applyEvent, emptyField } from './state.js';
import { boxesTouch, hash01, layoutField, shortestTree } from './layout.js';
import { alpha, inkText, newCanvas, paintBackdrop } from './backdrop.js';

/**
 * @typedef {import('./state.js').FieldState} FieldState
 * @typedef {import('./state.js').AuditEvent} AuditEvent
 * @typedef {{x: number, y: number}} Spot
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 * @typedef {{n: number, x: number, y: number, lift: number, liftTo: number, show: number, leaving?: boolean, key?: string, say?: string, sayAt: number,
 *   path?: {x0: number, y0: number, vx: number, vy: number, x1: number, y1: number, t0: number, ms: number}, then: ((at: number) => void)[],
 *   trail: {x: number, y: number, t: number}[], hop: number, place?: string, left?: boolean}} Agent
 * @typedef {{key: string, verdict: string, x: number, y: number, from?: Spot, born: number, title: string, headline?: string, side?: {x: number, y: number, align: 'left' | 'right' | 'center'}, box?: Box}} Spring
 * @typedef {{kind: 'ring' | 'ping' | 'dip' | 'held' | 'struck' | 'well', x: number, y: number, born: number, ms: number, far?: number, color?: string, text?: string, line?: number, file?: string, path?: string, box?: Box}} Effect
 * @typedef {{spring?: Spring, gap?: string, path?: string, x: number, y: number}} Hit
 */

/** No event for this long: the agents rest, so a stalled run does not look busy. */
const REST_MS = 20_000;
/** A jump of more events than this settles at once (a reload, "skip to the end"). */
const JUMP = 48;
/** All events of one delivery have started within this time. */
const CATCH_UP_MS = 1400;
const VERDICT = /** @type {const} */ (['built', 'contradicted', 'real', 'unclear']);

/** @param {number} t */ const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
/** @param {number} t */ const easeOut = (t) => 1 - (1 - clamp01(t)) ** 3;
/** @param {number} t */ const settle = (t) => { const u = clamp01(t); return 1 - Math.exp(-6 * u) * Math.cos(9 * u); };
/** @param {string} p */ const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
/** @param {string} s @param {number} n */ const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export class Stage {
  /** @param {HTMLCanvasElement} canvas @param {import('./backdrop.js').Palette} colors */
  constructor(canvas, colors) {
    this.canvas = canvas; this.c = colors;
    this.g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    this.w = 0; this.h = 0; this.dpr = 1; this.reduced = false; this.legend = true; this.raf = 0;
    /** @type {FieldState} */ this.shown = emptyField();
    /** @type {FieldState} */ this.target = this.shown;
    /** @type {{at: number, event: AuditEvent}[]} */ this.queue = [];
    this.layout = layoutField([], 0, 0);
    /** @type {[string, number][] | undefined} */ this.laidOut = undefined;
    /** @type {HTMLCanvasElement | undefined} */ this.backdrop = undefined;
    /** @type {Map<string, HTMLCanvasElement>} */ this.glows = new Map();
    /** @type {Map<number, Agent>} */ this.agents = new Map();
    /** @type {Map<string, {v: number, to: number}>} */ this.heat = new Map();
    /** @type {Map<string, Spring>} */ this.springs = new Map();
    /** @type {{x: number, y: number, born: number, title: string}[]} */ this.beacons = [];
    /** @type {Effect[]} */ this.effects = [];
    this.lastEventAt = -Infinity; this.wipeAt = -Infinity; this.doneAt = Infinity; this.quiet = 0;
    /** @type {string | undefined} */ this.focus = undefined;
    this.focusV = 0; this.lastFrame = 0;
    /** @type {number[]} */ this.frames = [];
    this.tick = this.tick.bind(this);
  }

  get compact() { return this.w < 640; }
  /** On a very small map many keys and folder names fight for the same room: the keys then show on hover or focus only. */
  get quietKeys() { return this.w < 420 && this.shown.tickets.length > 6; }

  /** @param {number} w @param {number} h @param {number} dpr */
  resize(w, h, dpr) {
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    const first = !this.w;
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.laidOut = undefined;
    this.settle(this.target, first);
  }

  /** Whether the key of marks covers a corner. @param {boolean} on */
  setLegend(on) { if (on !== this.legend) { this.legend = on; this.laidOut = undefined; this.settle(this.target, false); } }
  /** @param {boolean} on */
  setReduced(on) { if (on !== this.reduced) { this.reduced = on; this.settle(this.target, false); } }
  /** The ticket whose way through the code is drawn. @param {string | undefined} key */
  setFocus(key) { if (key !== this.focus) { this.focus = key; this.focusV = 0; this.wake(); } }
  destroy() { cancelAnimationFrame(this.raf); this.raf = 0; this.queue = []; }
  wake() { if (!this.raf && this.w) { this.lastFrame = 0; this.raf = requestAnimationFrame(this.tick); } }

  /** Shows a newer state (or another run). @param {FieldState} next */
  setState(next) {
    const before = this.target;
    this.target = next;
    if (next === before) return;
    const fresh = next.lastSeq >= before.lastSeq ? next.recent.filter((e) => e.seq > before.lastSeq) : [];
    const whole = fresh.length > 0 && fresh.length === next.lastSeq - before.lastSeq && next.recent[0].seq <= before.lastSeq + 1;
    const same = !before.last || next.recent.includes(before.last);
    if (!this.w || !whole || !same || fresh.length > JUMP) { this.queue = []; if (!same || next.lastSeq < before.lastSeq) this.effects = []; this.settle(next, true); return; }
    const now = performance.now(), first = fresh[0].at_ms, span = fresh[fresh.length - 1].at_ms - first;
    const squeeze = span > CATCH_UP_MS ? CATCH_UP_MS / span : 1;
    // What still waits from the last delivery keeps its order and is due before this one ends.
    for (const q of this.queue) q.at = Math.min(q.at, now + 300);
    const floor = this.queue.length ? this.queue[this.queue.length - 1].at : now;
    for (const event of fresh) this.queue.push({ event, at: Math.max(floor, now + (event.at_ms - first) * squeeze) });
    this.wake();
  }

  // --- where things are ---

  ready() {
    if (this.laidOut === this.shown.files && this.backdrop) return;
    const font = `500 ${this.compact ? 10.5 : 12}px ${this.c.sans}`;
    this.g.font = font;
    this.layout = layoutField(this.shown.files, this.w, this.h, (t) => this.g.measureText(t).width, this.keep());
    this.backdrop = paintBackdrop(this.layout, this.dpr, this.c, font);
    this.laidOut = this.shown.files;
  }

  /** A place for a file; one the map does not hold (over the limit) gets a stable place near its folder. @param {string} path @returns {Spot} */
  spotOf(path) {
    const s = this.layout.byPath.get(path);
    if (s) return s;
    const home = this.layout.regions.filter((r) => path.startsWith(r.dir ? `${r.dir}/` : '')).sort((a, b) => b.dir.length - a.dir.length)[0];
    const a = hash01(path) * 6.283, at = home ?? { x: this.w / 2, y: this.h / 2 };
    return { x: at.x + Math.cos(a) * 18, y: at.y + Math.sin(a) * 18 };
  }

  /** Where an agent waits before it has looked anywhere. @param {number} n @returns {Spot} */
  edge(n) { const f = ((n * 0.381966) % 1) * 0.8 + 0.1; return { x: this.w * f, y: this.h + 14 }; }

  /** The next stop of a slow sweep over the folders. @param {{n: number, hop: number}} a @returns {Spot} */
  sweepStop(a) {
    const r = this.layout.regions;
    if (!r.length) return { x: this.w * (0.2 + 0.6 * hash01(`${a.n}/${a.hop}`)), y: this.h * (0.3 + 0.4 * hash01(`${a.hop}/${a.n}`)) };
    const at = r[Math.floor(hash01(`${a.n}:${a.hop}`) * r.length) % r.length];
    return { x: at.x, y: at.y };
  }

  /** The corner the key of marks covers. @returns {Box[]} */
  keep() { return this.legend && this.w >= 760 ? [{ x: 0, y: this.h - 52, w: 600, h: 52 }] : []; }

  /** The nearest place to `from` that no spring or beacon holds. @param {Spot} from @param {string} seed @returns {Spot} */
  freeSpot(from, seed) {
    const gap = this.compact ? 19 : 34, m = this.compact ? 14 : 26, springs = [...this.springs.values()], taken = [...springs, ...this.beacons];
    const boxes = [...this.keep(), ...springs.flatMap((s) => (s.box ? [s.box] : []))];
    let at = { x: from.x, y: from.y };
    for (let i = 0; i < 90; i++) {
      const d = i ? gap * 0.32 * Math.sqrt(i) : 0, a = i * 2.39996 + hash01(seed) * 6.283;
      at = { x: Math.min(this.w - m, Math.max(m, from.x + Math.cos(a) * d)), y: Math.min(this.h - m, Math.max(m, from.y + Math.sin(a) * d)) };
      const self = { x: at.x - m / 2, y: at.y - m / 2, w: m, h: m };
      if (taken.every((o) => Math.hypot(o.x - at.x, o.y - at.y) >= gap) && boxes.every((b) => !boxesTouch(b, self))) break;
    }
    return at;
  }

  /** @param {import('./state.js').TicketState} t @param {number} born @returns {Spring} */
  makeSpring(t, born) {
    const old = this.springs.get(t.key);
    const path = t.quotes?.[0]?.path ?? t.reads[t.reads.length - 1];
    const from = path ? this.spotOf(path) : { x: this.w * (0.1 + 0.8 * hash01(t.key)), y: this.h - (this.compact ? 20 : 34) };
    const at = old ? { x: old.x, y: old.y } : this.freeSpot(from, t.key);
    return { key: t.key, verdict: t.verdict ?? 'unclear', ...at, born, title: t.title, ...(path ? { from } : {}), ...(t.headline ? { headline: t.headline } : {}) };
  }

  /** Gives each new spring a free side for its ticket key; one placed before does not move. */
  labelSprings() {
    this.g.font = this.keyFont();
    const h = 13, off = this.compact ? 9 : 15, all = [...this.springs.values()];
    /** @param {Spring} s @param {number} w @param {number} side */
    const boxAt = (s, w, side) => (side === 0 ? { x: s.x + off, y: s.y - h / 2, w, h } : side === 1 ? { x: s.x - off - w, y: s.y - h / 2, w, h }
      : side === 2 ? { x: s.x - w / 2, y: s.y + off - 1, w, h } : { x: s.x - w / 2, y: s.y - off - h + 1, w, h });
    /** @type {{x: number, y: number, w: number, h: number}[]} */
    const taken = [...this.keep(), ...this.layout.regions.flatMap((r) => (r.label ? [r.label] : []))];
    for (const b of this.beacons) taken.push({ x: b.x - 9, y: b.y - 9, w: 18, h: 18 });
    for (const s of all) { const r = off - 3; taken.push({ x: s.x - r, y: s.y - r, w: r * 2, h: r * 2 }); if (s.box) taken.push(s.box); }
    for (const s of all) {
      if (s.side) continue;
      const w = this.g.measureText(s.key).width;
      for (const side of [0, 1, 2, 3]) {
        const b = boxAt(s, w, side);
        if (b.x < 6 || b.x + b.w > this.w - 6 || b.y < 4 || b.y + h > this.h - 4 || taken.some((t) => boxesTouch(t, b, 1))) continue;
        s.side = { x: side === 0 ? b.x : side === 1 ? b.x + w : s.x, y: b.y + h / 2, align: side === 0 ? 'left' : side === 1 ? 'right' : 'center' };
        s.box = b; taken.push(b);
        break;
      }
    }
  }

  // --- from one state to the next ---

  /** Shows a state without the way there. @param {FieldState} s @param {boolean} rise let its springs well up */
  settle(s, rise) {
    this.shown = s;
    if (!this.w) return;
    const now = performance.now();
    this.queue = []; this.springs.clear(); this.beacons = []; this.agents.clear(); this.heat.clear();
    this.ready();
    // A quote that is falling stays up until it has been read, also over a jump or a new size.
    this.effects = this.effects.filter((e) => e.kind === 'struck' && e.path);
    for (const e of this.effects) { const at = this.spotOf(e.path ?? ''); if (at.x !== e.x || at.y !== e.y) { e.x = at.x; e.y = at.y; delete e.box; } }
    for (const [path, n] of Object.entries(s.heat)) this.heat.set(path, { v: heatOf(n), to: heatOf(n) });
    let i = 0;
    for (const t of s.tickets) if (t.verdict) this.springs.set(t.key, this.makeSpring(t, rise && !this.reduced ? now + i++ * 45 : -Infinity));
    for (const gap of s.gaps) this.beacons.push({ ...this.gapSpot(gap), born: -Infinity });
    this.labelSprings();
    for (const a of s.agents) {
      const at = a.path ? this.spotOf(a.path) : this.sweepStop({ n: a.agent, hop: 0 });
      this.agents.set(a.agent, { n: a.agent, x: at.x, y: at.y, lift: 12, liftTo: 12, show: 1, sayAt: now, then: [], trail: [], hop: 0, ...(a.key ? { key: a.key } : {}), ...(a.path ? { place: a.path } : {}), ...this.words(a) });
    }
    for (const a of this.agents.values()) this.face(a, a);
    this.wipeAt = -Infinity; this.quiet = s.status === 'done' ? 1 : 0;
    this.doneAt = s.status === 'done' ? (rise && !this.reduced ? now + i * 45 + 300 : -Infinity) : Infinity;
    if (s.status === 'running') this.lastEventAt = now;
    this.wake();
  }

  /** @param {any} gap */
  gapSpot(gap) { return { ...this.freeSpot(this.spotOf(gap.path), gap.title), title: String(gap.title) }; }

  /** The agent's own line. @param {{doing?: string, path?: string, query?: string}} a @returns {{say?: string}} */
  words(a) {
    if (a.doing === 'searching' && a.query) return { say: `“${cut(a.query, 22)}”` };
    if (a.path && a.doing) return { say: cut(baseName(a.path), 26) };
    return {};
  }

  /** Which side of the light its words go on: the one that hides fewer ticket keys and other agents. @param {Agent} a @param {Spot} at */
  face(a, at) {
    const w = 130, h = 30, y = at.y - 26, boxes = [...this.springs.values()].flatMap((s) => [{ x: s.x - 10, y: s.y - 10, w: 20, h: 20 }, ...(s.box ? [s.box] : [])]);
    for (const o of this.agents.values()) if (o !== a) boxes.push({ x: (o.left ? -w : -10) + (o.path?.x1 ?? o.x), y: (o.path?.y1 ?? o.y) - 30, w: w + 10, h: 34 });
    /** @param {number} x */
    const cost = (x) => (x < 4 || x + w > this.w - 4 ? 50 : 0) + boxes.filter((b) => boxesTouch(b, { x, y, w, h })).length;
    a.left = cost(at.x - w - 14) < cost(at.x + 14);
  }

  /** @param {number} n @returns {Agent} */
  agent(n) {
    let a = this.agents.get(n);
    if (!a) { const at = this.edge(n); a = { n, ...at, lift: 20, liftTo: 20, show: 0, sayAt: 0, then: [], trail: [], hop: 0 }; this.agents.set(n, a); }
    a.leaving = false;
    return a;
  }

  /** Sends an agent to a place on a curve that starts with the speed it has. @param {Agent} a @param {Spot} to @param {number} now @param {number} pace @param {(at: number) => void} [then] */
  send(a, to, now, pace, then) {
    const v = this.speed(a, now);
    if (!a.path && a.trail.length && now - a.trail[a.trail.length - 1].t > 150) a.trail = [];
    this.arrive(a, now);
    this.face(a, to);
    if (then) a.then.push(then);
    const dist = Math.hypot(to.x - a.x, to.y - a.y);
    if (this.reduced || dist < 3) { a.x = to.x; a.y = to.y; this.arrive(a, now); return; }
    const ms = Math.min(1.2, 0.62 + dist / 1000) * 640 * pace, bow = (a.n % 2 ? 1 : -1) * 0.75;
    const slow = Math.hypot(v.x, v.y) < 0.05;
    a.path = { x0: a.x, y0: a.y, x1: to.x, y1: to.y, t0: now, ms,
      vx: slow ? (to.x - a.x) * 0.9 - (to.y - a.y) * bow : v.x * ms * 0.8 + (to.x - a.x) * 0.5, vy: slow ? (to.y - a.y) * 0.9 + (to.x - a.x) * bow : v.y * ms * 0.8 + (to.y - a.y) * 0.5 };
  }

  /** Runs what waits for the agent's arrival. @param {Agent} a @param {number} now */
  arrive(a, now) { const list = a.then; a.then = []; delete a.path; for (const fn of list) fn(now); }

  /** @param {Agent} a @param {number} now */
  speed(a, now) {
    const p = a.path;
    if (!p) return { x: 0, y: 0 };
    const b = hermite(p, now + 8), c = hermite(p, now - 8);
    return { x: (b.x - c.x) / 16, y: (b.y - c.y) / 16 };
  }

  /** @param {string} path @param {number} n */
  warm(path, n) { const h = this.heat.get(path); if (h) h.to = heatOf(n); else this.heat.set(path, { v: this.reduced ? heatOf(n) : 0, to: heatOf(n) }); }

  /** @param {Effect} e */
  effect(e) { if (e.kind === 'struck' || this.effects.length < 160) this.effects.push(e); }

  /** Applies one event and starts its picture. @param {AuditEvent} e @param {number} now */
  play(e, now) {
    this.shown = applyEvent(this.shown, e);
    this.lastEventAt = now;
    switch (e.type) {
      case 'run.started': this.effects = []; this.settle(this.shown, false); break;
      case 'repo.mapped': this.ready(); this.wipeAt = this.reduced ? -Infinity : now; break;
      case 'ticket.assigned': { const a = this.agent(e.data.agent); a.key = e.data.key; delete a.say; a.sayAt = now; a.liftTo = 20; break; }
      case 'code.searched': {
        const a = this.agent(e.data.agent);
        this.arrive(a, now);
        a.key = e.data.key; Object.assign(a, this.words({ doing: 'searching', query: e.data.query })); a.sayAt = now; a.liftTo = 28;
        const spots = (e.data.paths ?? []).map((p) => this.spotOf(p));
        if (a.show < 0.05) { const s = spots[0] ?? this.sweepStop(a); this.send(a, { x: (s.x + a.x) / 2, y: s.y * 0.6 + this.h * 0.2 }, now, 1.1); }
        const far = Math.max(this.compact ? 70 : 150, ...spots.map((p) => Math.hypot(p.x - a.x, p.y - a.y))) + 20, ms = 500 + far * 0.75;
        if (!this.reduced) this.effect({ kind: 'ring', x: a.x, y: a.y, born: now, ms, far });
        for (const p of spots) this.effect({ kind: 'ping', x: p.x, y: p.y, born: now + (this.reduced ? 0 : Math.sqrt(Math.hypot(p.x - a.x, p.y - a.y) / far) * ms * 0.72), ms: 900 });
        break;
      }
      case 'code.read': {
        const a = this.agent(e.data.agent), { path } = e.data, to = this.spotOf(path), n = this.shown.heat[path] ?? 1;
        a.key = e.data.key; a.liftTo = 20;
        this.send(a, to, now, 1, (at) => {
          Object.assign(a, this.words({ doing: 'reading', path })); a.sayAt = at; a.liftTo = 7; a.place = path;
          this.warm(path, n); this.effect({ kind: 'dip', x: to.x, y: to.y, born: at, ms: 800 });
        });
        break;
      }
      case 'quote.checked': {
        const a = this.agent(e.data.agent), { path, held, text, line } = e.data, to = this.spotOf(path);
        a.key = e.data.key;
        this.send(a, to, now, 0.8, (at) => {
          Object.assign(a, this.words({ doing: 'checking', path })); a.sayAt = at; a.liftTo = 10; a.place = path;
          this.effect({ kind: held ? 'held' : 'struck', x: to.x, y: to.y, born: at, ms: held ? 1500 : 4000, text: cut(text.replace(/\s+/g, ' ').trim(), this.compact ? 30 : 52), line, path, file: cut(baseName(path), 28) });
        });
        break;
      }
      case 'ticket.verdict': {
        const t = this.shown.tickets.find((x) => x.key === e.data.key), a = this.agent(e.data.agent);
        if (!t) break;
        const s = this.makeSpring(t, now);
        this.send(a, { x: s.x, y: s.y }, now, 0.7, (at) => {
          s.born = this.reduced ? -Infinity : at; this.springs.set(s.key, s); this.labelSprings();
          this.effect({ kind: 'well', x: s.x, y: s.y, born: at, ms: 1900, color: this.verdictColor(s.verdict) });
          delete a.key; delete a.say; delete a.place; a.liftTo = 24;
        });
        break;
      }
      case 'gap.found': this.beacons.push({ ...this.gapSpot(e.data), born: this.reduced ? -Infinity : now }); break;
      case 'run.finished': case 'run.failed':
        for (const a of this.agents.values()) { this.arrive(a, now); a.leaving = true; a.liftTo = 60; delete a.say; delete a.key; }
        if (e.type === 'run.finished') this.doneAt = this.reduced ? -Infinity : now + 500;
        break;
      default:
    }
  }

  // --- drawing ---

  /** @param {string} v */
  verdictColor(v) { return this.c[/** @type {typeof VERDICT[number]} */ (VERDICT.find((x) => x === v) ?? 'unclear')]; }
  keyFont() { return `600 ${this.compact ? 10 : 12}px ${this.c.sans}`; }

  /** A soft round light, painted once per colour. @param {string} color */
  glow(color) {
    let c = this.glows.get(color);
    if (!c) {
      const made = newCanvas(96, 96, 1), r = made.g.createRadialGradient(48, 48, 0, 48, 48, 48);
      r.addColorStop(0, alpha(color, 0.95)); r.addColorStop(0.18, alpha(color, 0.5)); r.addColorStop(0.45, alpha(color, 0.15)); r.addColorStop(1, alpha(color, 0));
      made.g.fillStyle = r; made.g.fillRect(0, 0, 96, 96);
      c = made.c; this.glows.set(color, c);
    }
    return c;
  }
  /** @param {string} color @param {number} x @param {number} y @param {number} r @param {number} a */
  light(color, x, y, r, a) { if (a <= 0.004) return; this.g.globalAlpha = Math.min(1, a); this.g.drawImage(this.glow(color), x - r, y - r, r * 2, r * 2); this.g.globalAlpha = 1; }
  /** @param {number} x @param {number} y @param {number} r @param {string} color @param {number} a @param {number} [width] */
  circle(x, y, r, color, a, width = 1.2) { if (a <= 0.004 || r <= 0) return; const g = this.g; g.strokeStyle = alpha(color, a); g.lineWidth = width; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.stroke(); }

  /** @param {number} _t */
  tick(_t) {
    this.raf = 0;
    const now = performance.now(), dt = this.lastFrame ? Math.min(50, now - this.lastFrame) : 16;
    this.lastFrame = now;
    // A hidden tab stops the clock: what piled up meanwhile is shown at once, not acted out.
    if (this.queue.length > JUMP && this.queue[JUMP].at < now - 1000) this.settle(this.target, false);
    while (this.queue.length && this.queue[0].at <= now) { const q = this.queue.shift(); if (q) this.play(q.event, now); }
    const moving = this.advance(now, dt);
    this.draw(now);
    if (this.frames.push(performance.now() - now) > 600) this.frames.shift();
    if (moving || this.queue.length) this.raf = requestAnimationFrame(this.tick);
  }

  /** Moves everything to `now`; true while something is still moving. @param {number} now @param {number} dt */
  advance(now, dt) {
    let moving = false;
    /** @param {number} v @param {number} to @param {number} ms */
    const near = (v, to, ms) => { if (this.reduced || Math.abs(to - v) < 0.004) return to; moving = true; return v + (to - v) * (1 - Math.exp(-dt / ms)); };
    const awake = this.shown.status === 'running' && !this.reduced && now - this.lastEventAt < REST_MS;
    for (const a of this.agents.values()) {
      a.show = near(a.show, a.leaving ? 0 : awake || this.reduced ? 1 : 0.55, 260);
      if (a.leaving && a.show < 0.01) { this.agents.delete(a.n); continue; }
      a.lift = near(a.lift, a.liftTo * (this.compact ? 0.7 : 1), 140);
      if (a.path) {
        moving = true;
        const p = hermite(a.path, now);
        a.x = p.x; a.y = p.y;
        if (now >= a.path.t0 + a.path.ms) this.arrive(a, now);
      } else if (awake && !a.leaving && !a.place) { a.hop += 1; this.send(a, this.sweepStop(a), now, 4); }
      if (awake) moving = true;
      if (!this.reduced && (a.path || a.trail.length)) {
        if (a.path) a.trail.push({ x: a.x, y: a.y - Math.max(a.lift, this.compact ? 10 : 15), t: now });
        while (a.trail.length && now - a.trail[0].t > 620) a.trail.shift();
        if (a.trail.length) moving = true;
      }
    }
    for (const h of this.heat.values()) h.v = near(h.v, h.to, 220);
    this.effects = this.effects.filter((e) => now < e.born + e.ms);
    if (this.effects.length || now < this.wipeAt + 1700) moving = true;
    for (const s of this.springs.values()) if (now < s.born + 1500) moving = true;
    for (const b of this.beacons) if (now < b.born + 5400) moving = true;
    if (this.doneAt !== Infinity) { this.quiet = near(this.quiet, 1, 500); if (now < this.doneAt + 1800) moving = true; }
    this.focusV = near(this.focusV, 1, 110);
    return moving;
  }

  /** @param {number} now */
  draw(now) {
    const { g, w, h, dpr, c } = this;
    this.ready();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const back = /** @type {HTMLCanvasElement} */ (this.backdrop), wipe = easeOut((now - this.wipeAt) / 1600);
    if (wipe < 1) {
      // The first sounding: the repository comes up out of the dark as the ring passes.
      const r = 20 + wipe * Math.hypot(w, h) * 0.62, x = w / 2, y = h / 2;
      g.fillStyle = c.stage; g.fillRect(0, 0, w, h);
      g.save(); g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.clip(); g.drawImage(back, 0, 0, w, h); g.restore();
      for (let i = 0; i < 3; i++) this.circle(x, y, r - i * 16, c.agent, (1 - wipe) * (0.8 - i * 0.25), 1.6);
    } else g.drawImage(back, 0, 0, w, h);
    if (this.quiet > 0.01) { g.fillStyle = alpha(c.stage, 0.42 * this.quiet); g.fillRect(0, 0, w, h); }

    g.globalCompositeOperation = 'lighter';
    this.drawHeat();
    this.drawEffects(now, false);
    this.drawConstellation(now);
    this.drawFocus();
    for (const s of this.springs.values()) if (now >= s.born) this.light(this.verdictColor(s.verdict), s.x, s.y, (this.compact ? 19 : 40) * (1 + (s.verdict === 'built' ? 0.5 : 0) * this.quiet) * easeOut((now - s.born) / 700), 0.62 * this.dimmed(s));
    for (const a of this.agents.values()) this.drawTrail(a, now);
    g.globalCompositeOperation = 'source-over';

    this.drawSpotlight(now);
    this.drawScars();
    for (const s of this.springs.values()) this.drawSpring(s, now);
    for (const b of this.beacons) this.drawBeacon(b, now);
    for (const a of this.agents.values()) this.drawAgent(a, now);
    this.drawEffects(now, true);
  }

  /** @param {Spring} s */
  dimmed(s) { return this.focus && this.springs.has(this.focus) && s.key !== this.focus ? 1 - 0.7 * this.focusV : 1; }

  drawHeat() {
    const { g } = this, dim = 1 - 0.35 * this.quiet, k = this.compact ? 0.6 : 1;
    for (const [path, h] of this.heat) {
      if (h.v < 0.01) continue;
      const s = this.spotOf(path), r = this.layout.byPath.get(path)?.r ?? 1.5;
      this.light('#b9adff', s.x, s.y, (13 + 19 * h.v) * k, 0.75 * h.v * dim);
      g.fillStyle = alpha('#f4f1ff', (0.55 + 0.45 * h.v) * dim); g.beginPath(); g.arc(s.x, s.y, r + 0.7 * h.v, 0, 6.2832); g.fill();
    }
  }

  /** Struck quotes leave a small mark: the run asked for proof here and did not get it. */
  drawScars() {
    const { g, c } = this, r = this.compact ? 2.5 : 4;
    g.lineWidth = 1.4; g.strokeStyle = alpha(c.struck, 0.6); g.beginPath();
    for (const t of this.shown.tickets) for (const q of t.struck) { const s = this.spotOf(q.path); g.moveTo(s.x + r + 2, s.y - r - 6); g.lineTo(s.x + r * 3 + 2, s.y - r * 3 - 6); g.moveTo(s.x + r * 3 + 2, s.y - r - 6); g.lineTo(s.x + r + 2, s.y - r * 3 - 6); }
    g.stroke();
  }

  /** @param {number} now @param {boolean} over the labels, above everything */
  drawEffects(now, over) {
    const { g, c } = this;
    /** @type {Effect[]} */
    const cards = [];
    for (const e of this.effects) {
      const t = this.reduced ? 0.4 : (now - e.born) / e.ms;
      if (t < 0) continue;
      if (over) { if (e.text) cards.push(e); if (e.kind === 'struck') this.drawStrike(e, now); continue; }
      if (e.kind === 'ring') {
        const r = (e.far ?? 100) * Math.sqrt(t), f = (1 - t) ** 1.4 * Math.min(1, 0.35 + 170 / (e.far ?? 100));
        for (let i = 0; i < 3; i++) this.circle(e.x, e.y, r - i * 9 * (0.4 + t), c.agent, f * [0.75, 0.3, 0.14][i], [1.6, 1.1, 0.9][i]);
      } else if (e.kind === 'ping') {
        const f = (1 - t) ** 1.6;
        this.light('#d9d2ff', e.x, e.y, 20, f * 0.9); this.circle(e.x, e.y, 5 + 7 * easeOut(t), c.core, f * 0.8);
      } else if (e.kind === 'dip') {
        for (let i = 0; i < 2; i++) { const u = clamp01(t * 1.35 - i * 0.3); if (u > 0) this.circle(e.x, e.y, 4 + 21 * easeOut(u), c.agent, (1 - u) * 0.7); }
      } else if (e.kind === 'held') {
        const u = clamp01((now - e.born) / 620);
        this.light(c.core, e.x, e.y, 34, (1 - u) * 0.9); this.circle(e.x, e.y, 6 + 24 * easeOut(u), c.core, this.reduced ? 0.7 : 1 - u, 2);
      } else if (e.kind === 'well') {
        for (let i = 0; i < 4; i++) { const u = clamp01(t * 1.7 - i * 0.2); if (u > 0 && u < 1) this.circle(e.x, e.y, 6 + (this.compact ? 38 : 82) * easeOut(u), e.color ?? c.core, (1 - u) ** 1.5 * 0.9, 2.2 - i * 0.35); }
      } else if (e.kind === 'struck') {
        const ms = now - e.born - 80;
        this.light(c.struck, e.x, e.y, this.compact ? 34 : 70, this.reduced ? 0.5 : ms < 0 ? 0 : 0.95 * (1 - easeOut(ms / 2600)));
        for (let i = 0; i < 2; i++) { const u = clamp01((ms - i * 130) / 620); if (u > 0 && u < 1) this.circle(e.x, e.y, 8 + (this.compact ? 30 : 64) * easeOut(u), c.struck, (1 - u) * 0.8, 2); }
      }
    }
    if (!over) return;
    /** @type {{x: number, y: number, w: number, h: number}[]} */
    const taken = [];
    // A quote that fell comes before one that held, and the newest first.
    for (const e of cards.sort((a, b) => Number(b.kind === 'struck') - Number(a.kind === 'struck') || Number(Boolean(b.box)) - Number(Boolean(a.box)) || b.born - a.born)) this.drawCard(e, now, taken);
    g.globalAlpha = 1;
  }

  /** While a quote falls, the rest of the field steps back. @param {number} now */
  drawSpotlight(now) {
    if (this.reduced) return;
    for (const e of this.effects) {
      const ms = now - e.born;
      if (e.kind !== 'struck' || ms < 0 || ms > 1900) continue;
      const { g, w, h } = this, r = this.compact ? 150 : 330, a = 0.62 * Math.min(clamp01(ms / 180), clamp01((1900 - ms) / 900));
      const dark = g.createRadialGradient(e.x, e.y, r * 0.18, e.x, e.y, r);
      dark.addColorStop(0, alpha(this.c.stage, 0)); dark.addColorStop(1, alpha(this.c.stage, a));
      g.fillStyle = dark; g.fillRect(0, 0, w, h);
      return;
    }
  }

  /** The red line across the place. @param {Effect} e @param {number} now */
  drawStrike(e, now) {
    const { g, c } = this, ms = now - e.born, go = this.reduced ? 1 : easeOut((ms - 80) / 220), away = clamp01((e.ms - ms) / 500), r = this.compact ? 15 : 34;
    if (go <= 0) return;
    g.save(); g.globalAlpha = away; g.lineCap = 'round'; g.shadowColor = c.struck; g.shadowBlur = 14 * this.dpr;
    g.strokeStyle = c.struck; g.lineWidth = this.compact ? 2.2 : 3.4; g.beginPath(); g.moveTo(e.x - r, e.y + r * 0.62); g.lineTo(e.x - r + 2 * r * go, e.y + r * 0.62 - 1.24 * r * go); g.stroke();
    g.restore();
  }

  /** The quote itself, found or struck through. @param {Effect} e @param {number} now @param {{x: number, y: number, w: number, h: number}[]} taken */
  drawCard(e, now, taken) {
    const { g, c } = this, struck = e.kind === 'struck', ms = now - e.born, text = e.text ?? '';
    const size = this.compact ? 10 : struck ? 13 : 12, pad = this.compact ? 7 : 11, h = this.compact ? 36 : struck ? 50 : 46;
    g.font = `${size}px ${c.mono}`;
    const tw = g.measureText(text).width, note = struck ? `Not found in ${e.file ?? 'the file'}` : `Found at line ${e.line}`;
    g.font = `600 ${size - (this.compact ? 0 : 1)}px ${c.sans}`;
    const w = Math.max(tw, g.measureText(note).width + 14) + pad * 2;
    if (!e.box) {
      // The place that hides the fewest springs, near the spot, clear of other quotes.
      const springs = [...this.springs.values()], off = this.compact ? 26 : 44;
      let best = Infinity;
      for (const y of [e.y + off, e.y - h - off - 8, e.y + h + off + 10, e.y - h * 2 - off - 16]) for (const shift of [-0.5, -0.12, -0.88]) {
        const box = { x: Math.min(this.w - w - 10, Math.max(10, e.x + shift * w)), y, w, h };
        if (y < 8 || y + h > this.h - 8 || taken.some((t) => boxesTouch(t, box, 4))) continue;
        const cost = springs.reduce((n, s) => n + (boxesTouch({ x: s.x - 10, y: s.y - 10, w: 20, h: 20 }, box) ? 200 : 0) + (s.box && boxesTouch(s.box, box) ? 90 : 0), 0)
          + Math.abs(y + h / 2 - e.y) * 0.5 + Math.abs(shift + 0.5) * 30;
        if (cost < best) { best = cost; e.box = box; }
      }
      // A crowded map: any free place will do for a struck quote; two of them never share one.
      for (let y = 8; struck && !e.box && y + h <= this.h - 8; y += h + 6) for (const x of [10, (this.w - w) / 2, this.w - w - 10]) {
        const box = { x: Math.max(4, x), y, w, h };
        if (!e.box && !taken.some((t) => boxesTouch(t, box, 4))) e.box = box;
      }
      if (!e.box && struck) e.box = { x: Math.min(this.w - w - 10, Math.max(10, e.x - w / 2)), y: Math.min(this.h - h - 8, Math.max(8, e.y + off)), w, h };
      if (!e.box) return;
    }
    const b = e.box;
    if (!struck && taken.some((t) => boxesTouch(t, b, 4))) return;
    taken.push(b);
    const inn = this.reduced ? 1 : easeOut(ms / 200), out = clamp01((e.ms - ms) / (this.reduced ? 1 : 420)), y = b.y + (1 - inn) * 8, main = struck ? c.struck : c.core;
    g.globalAlpha = inn * out;
    g.strokeStyle = alpha(main, struck ? 0.7 : 0.35); g.lineWidth = 1; g.beginPath(); g.moveTo(e.x, e.y + (b.y > e.y ? 12 : -12)); g.lineTo(Math.min(b.x + w - 8, Math.max(b.x + 8, e.x)), b.y > e.y ? y : y + h); g.stroke();
    g.fillStyle = struck ? '#2a0f22' : '#1a1f45'; g.strokeStyle = alpha(main, struck ? 0.85 : 0.4);
    g.beginPath(); g.roundRect(b.x, y, w, h, 6); g.fill(); g.stroke();
    const go = struck ? (this.reduced ? 1 : easeOut((ms - 80) / 220)) : 0;
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = `${size}px ${c.mono}`; g.fillStyle = struck ? alpha('#ffdfe4', 1 - 0.22 * go) : c.ink; g.fillText(text, b.x + pad, y + h * 0.33);
    if (go > 0) { g.strokeStyle = c.struck; g.lineWidth = 1.6; g.beginPath(); g.moveTo(b.x + pad - 3, y + h * 0.33 + 0.5); g.lineTo(b.x + pad - 3 + (tw + 6) * go, y + h * 0.33 + 0.5); g.stroke(); }
    g.font = `600 ${size - (this.compact ? 0 : 1)}px ${c.sans}`; g.fillStyle = struck ? c.struck : alpha(c.ink, 0.8);
    const mx = b.x + pad + 4, my = y + h * 0.72;
    g.strokeStyle = g.fillStyle; g.lineWidth = 1.8; g.beginPath();
    if (struck) { g.moveTo(mx - 3.5, my - 3.5); g.lineTo(mx + 3.5, my + 3.5); g.moveTo(mx + 3.5, my - 3.5); g.lineTo(mx - 3.5, my + 3.5); } else { g.moveTo(mx - 4, my); g.lineTo(mx - 1, my + 3); g.lineTo(mx + 4, my - 3.5); }
    g.stroke(); g.fillText(note, b.x + pad + 14, my + 0.5);
    g.globalAlpha = 1;
  }

  /** At the end the springs of one verdict become one constellation. @param {number} now */
  drawConstellation(now) {
    if (this.doneAt === Infinity || now < this.doneAt) return;
    const { g } = this, go = easeOut((now - this.doneAt) / 1700), all = [...this.springs.values()];
    for (const v of VERDICT) {
      const own = all.filter((s) => s.verdict === v);
      if (own.length < 2) continue;
      g.lineWidth = 1.1;
      for (const [a, b] of shortestTree(own.map((_, i) => i), own)) {
        const p = own[a], q = own[b], len = Math.hypot(q.x - p.x, q.y - p.y), ux = (q.x - p.x) / len, uy = (q.y - p.y) / len, r = this.compact ? 7 : 13;
        if (len < r * 2.4 || len > this.w * (this.compact ? 0.34 : 0.2)) continue;
        g.strokeStyle = alpha(this.verdictColor(v), (v === 'built' ? 0.6 : 0.34) * Math.min(this.dimmed(p), this.dimmed(q)));
        g.beginPath(); g.moveTo(p.x + ux * r, p.y + uy * r); g.lineTo(p.x + ux * (r + (len - 2 * r) * go), p.y + uy * (r + (len - 2 * r) * go)); g.stroke();
      }
    }
  }

  /** The way one ticket was checked: a thread to every file read for it. */
  drawFocus() {
    const s = this.focus ? this.springs.get(this.focus) : undefined, t = s && this.shown.tickets.find((x) => x.key === s.key);
    if (!s || !t) return;
    const { g } = this, color = this.verdictColor(s.verdict), quoted = new Set((t.quotes ?? []).map((q) => q.path));
    for (const path of new Set([...quoted, ...t.reads])) {
      const p = this.spotOf(path), mx = (s.x + p.x) / 2 - (p.y - s.y) * 0.14, my = (s.y + p.y) / 2 + (p.x - s.x) * 0.14;
      g.strokeStyle = alpha(color, (quoted.has(path) ? 0.95 : 0.55) * this.focusV); g.lineWidth = quoted.has(path) ? 1.8 : 1.1;
      g.beginPath(); g.moveTo(s.x, s.y); g.quadraticCurveTo(mx, my, p.x, p.y); g.stroke();
      this.circle(p.x, p.y, 7, color, 0.9 * this.focusV, 1.4);
    }
  }

  /** Each verdict has its own shape as well as its colour. @param {Spring} s @param {number} now */
  drawSpring(s, now) {
    if (now < s.born) return;
    const { g, c } = this, age = now - s.born, up = this.reduced ? 1 : settle(age / 1100), a = this.dimmed(s), color = this.verdictColor(s.verdict), k = (this.compact ? 0.62 : 1) * Math.max(0.01, up);
    if (s.from && Math.hypot(s.from.x - s.x, s.from.y - s.y) > 6) { g.strokeStyle = alpha(color, 0.5 * a * clamp01(up)); g.lineWidth = 1; g.beginPath(); g.moveTo(s.from.x, s.from.y); g.lineTo(s.x, s.y); g.stroke(); }
    g.globalAlpha = a;
    drawMark(g, s.verdict, s.x, s.y, k, color, c.stage);
    g.globalAlpha = 1;
    if (this.focus === s.key) this.circle(s.x, s.y, (this.compact ? 12 : 19) * (1.25 - 0.25 * this.focusV), c.core, 0.95 * this.focusV, 1.6);
    if (!s.side || (this.quietKeys && s.key !== this.focus)) return;
    g.font = this.keyFont(); g.textAlign = s.side.align; g.textBaseline = 'middle';
    g.globalAlpha = a * (this.reduced ? 1 : clamp01((age - 220) / 300));
    inkText(g, s.key, s.side.x, s.side.y, c.ink, alpha(c.stage, 0.85));
    g.globalAlpha = 1; g.textAlign = 'left';
  }

  /** Something the code needs that no ticket names: an open diamond that calls slowly. @param {{x: number, y: number, born: number}} b @param {number} now */
  drawBeacon(b, now) {
    const { g } = this, age = now - b.born, gold = '#ffe49a', r = (this.compact ? 5 : 8) * easeOut(age / 500);
    if (age < 5400) for (let i = 0; i < 3; i++) { const u = clamp01((age - i * 1500) / 2000); if (u > 0 && u < 1) this.circle(b.x, b.y, 8 + (this.compact ? 22 : 44) * easeOut(u), gold, (1 - u) * 0.75, 1.6); }
    this.light(gold, b.x, b.y, r * 3, 0.5);
    g.strokeStyle = gold; g.lineWidth = 1.7; g.beginPath(); g.moveTo(b.x, b.y - r); g.lineTo(b.x + r, b.y); g.lineTo(b.x, b.y + r); g.lineTo(b.x - r, b.y); g.closePath(); g.stroke();
  }

  /** @param {Agent} a @param {number} now */
  drawTrail(a, now) {
    const { g, c } = this, t = a.trail;
    // Nested strokes, each starting nearer to the light: the tail thins out without visible joints.
    if (t.length > 2) {
      const age = now - t[t.length - 1].t, fade = clamp01(1 - age / 500);
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (let j = 0; j < 7; j++) {
        const from = Math.floor((j / 7) * (t.length - 1));
        g.strokeStyle = alpha(j > 4 ? '#d6ccff' : c.agent, 0.15 * fade * a.show); g.lineWidth = (0.8 + j * 0.62) * (this.compact ? 0.6 : 1);
        g.beginPath(); g.moveTo(t[from].x, t[from].y);
        for (let i = from + 1; i < t.length; i++) g.lineTo(t[i].x, t[i].y);
        g.stroke();
      }
      g.lineCap = 'butt';
    }
    const y = a.y - a.lift - this.bob(a, now);
    this.light(c.agent, a.x, y, this.compact ? 24 : 40, 0.85 * a.show);
    this.light(c.agent, a.x, a.y, 11, 0.4 * a.show);
  }
  /** @param {Agent} a @param {number} now */
  bob(a, now) { return this.reduced ? 0 : Math.sin(now / 520 + a.n * 1.7) * 1.6; }

  /** The light, its number, and the thread that dips to the file. @param {Agent} a @param {number} now */
  drawAgent(a, now) {
    const { g, c } = this, y = a.y - a.lift - this.bob(a, now), r = this.compact ? 6.5 : 9;
    g.globalAlpha = a.show;
    const rod = g.createLinearGradient(0, y, 0, a.y);
    rod.addColorStop(0, alpha(c.core, 0.9)); rod.addColorStop(1, alpha(c.agent, 0.35));
    g.strokeStyle = rod; g.lineWidth = 1.3; g.beginPath(); g.moveTo(a.x, y); g.lineTo(a.x, a.y); g.stroke();
    g.fillStyle = '#f6f3ff'; g.beginPath(); g.arc(a.x, y, r, 0, 6.2832); g.fill();
    g.fillStyle = '#1b1547'; g.font = `700 ${this.compact ? 9 : 12}px ${c.sans}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(a.n), a.x, y + 0.5);
    g.textAlign = 'left';
    if (!this.compact && a.key) {
      const left = Boolean(a.left), x = a.x + (left ? -r - 7 : r + 7), up = clamp01((now - a.sayAt) / 200);
      g.textAlign = left ? 'right' : 'left'; g.font = `600 12px ${c.sans}`; g.globalAlpha = a.show;
      inkText(g, a.key, x, a.say && !a.path ? y - 7 : y, c.core, alpha(c.stage, 0.85));
      if (a.say && !a.path) { g.font = `11px ${c.mono}`; g.globalAlpha = a.show * (this.reduced ? 1 : up); inkText(g, a.say, x, y + 8, '#cfc6ff', alpha(c.stage, 0.85)); }
      g.textAlign = 'left';
    }
    g.globalAlpha = 1;
  }

  /** What is under the pointer: a spring first, then the nearest file. @param {number} x @param {number} y @returns {Hit | undefined} */
  hit(x, y) {
    let best = this.compact ? 13 : 19;
    /** @type {Hit | undefined} */
    let found;
    for (const s of this.springs.values()) { const d = Math.hypot(s.x - x, s.y - y); if (d < best) { best = d; found = { spring: s, x: s.x, y: s.y }; } }
    for (const b of this.beacons) { const d = Math.hypot(b.x - x, b.y - y); if (d < best) { best = d; found = { gap: b.title, x: b.x, y: b.y }; } }
    if (found) return found;
    best = 10;
    for (const s of this.layout.stars) { const d = Math.hypot(s.x - x, s.y - y); if (d < best) { best = d; found = { path: s.path, x: s.x, y: s.y }; } }
    return found;
  }
}

/** @param {number} n */
const heatOf = (n) => 1 - 0.5 ** (0.4 + n * 0.75);

/** @param {{x0: number, y0: number, vx: number, vy: number, x1: number, y1: number, t0: number, ms: number}} p @param {number} now */
function hermite(p, now) {
  const t = clamp01((now - p.t0) / p.ms), a = t * t * (3 - 2 * t), b = t * (1 - t) * (1 - t);
  return { x: p.x0 + (p.x1 - p.x0) * a + p.vx * b, y: p.y0 + (p.y1 - p.y0) * a + p.vy * b };
}

/** One verdict's mark, also used by the key under the map. @param {CanvasRenderingContext2D} g @param {string} verdict @param {number} x @param {number} y @param {number} k @param {string} color @param {string} night */
export function drawMark(g, verdict, x, y, k, color, night) {
  g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 1.8 * Math.min(1, k + 0.15);
  /** @param {number} r */
  const ring = (r) => { g.beginPath(); g.arc(x, y, r * k, 0, 6.2832); };
  ring(9.5); g.fillStyle = alpha(night, 0.72); g.fill(); g.fillStyle = color;
  if (verdict === 'built') { ring(5.2); g.fill(); ring(9.5); g.stroke(); }
  else if (verdict === 'contradicted') {
    g.beginPath();
    for (let i = 0; i < 8; i++) { const r = (i % 2 ? 3 : 10.5) * k, a = (i * Math.PI) / 4 - Math.PI / 2; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    g.closePath(); g.fill();
  } else if (verdict === 'real') { ring(8); g.stroke(); ring(2.4); g.fill(); }
  else { g.setLineDash([2.6 * k, 2.8 * k]); ring(7.5); g.stroke(); g.setLineDash([]); }
}
