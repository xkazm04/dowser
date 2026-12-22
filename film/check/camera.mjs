// @ts-check
// The camera: a page that does not run while it is filmed, it is stepped. The page's clock is replaced before it loads, and
// each output frame advances it by one frame's time, seeks every style animation to match, and takes one picture. A slow
// machine makes the take slower, never shorter, and a click happens at a known frame.
// (ai-registry: media-generation / live-system-demo-film / frame-stepped-page-capture)
/// <reference lib="dom" />
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FPS = 30;
export const OUT = { w: 1920, h: 1080 };
/** The footage's own part of the frame: the band under it belongs to captions and labels, so they never cover the page. */
export const PIC = { w: 1920, h: 940 };
export const TALL = PIC.h / PIC.w;
/** @typedef {{x: number, y: number, w: number}} Shot  the part of the page in the picture, CSS px; its height follows PIC */
/** @typedef {{x: number, y: number, w: number, h: number}} Rect */
/** @typedef {{from: number, path: number[][], rect?: () => Promise<Rect | undefined> | Rect}} Ring  a ring drawn over the footage: `path` = its box in each frame, picture px */
/** @typedef {import('@playwright/test').Page} Page */

/** The film's ease, as field.css has it: cubic-bezier(0.22, 0.8, 0.24, 1). @param {number} t */
export function ease(t) {
  const x = Math.min(1, Math.max(0, t));
  let a = 0, b = 1, u = x;
  const at = (/** @type {number} */ p, /** @type {number} */ q, /** @type {number} */ k) => 3 * p * k * (1 - k) ** 2 + 3 * q * k * k * (1 - k) + k ** 3;
  for (let i = 0; i < 24; i++) { u = (a + b) / 2; if (at(0.22, 0.24, u) < x) a = u; else b = u; }
  return at(0.8, 1, u);
}
/** A softer ease for long moves: slow at both ends. @param {number} t */
export const glide = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (x * 6 - 15) + 10); };

export class Camera {
  /** @param {Page} page @param {{dir: string, frames: number, view: {width: number, height: number}, every?: number}} o `frames` = the beat's length; `every` = keep one picture in n */
  constructor(page, { dir, frames, view, every = 1 }) {
    this.page = page; this.dir = dir; this.length = frames; this.view = view; this.every = every;
    this.n = 0; // frames taken
    this.owed = 0; // clock time not yet given to the page, ms
    this.rate = 1; // how fast the page's time runs against the film's
    /** @type {Shot} */ this.shot = { x: 0, y: 0, w: view.width };
    /** @type {{from: Shot, to: Shot | (() => Promise<Shot>), at: number, frames: number, by: (t: number) => number} | undefined} */ this.move = undefined;
    /** @type {((s: Shot) => Promise<Shot>) | undefined} */ this.track = undefined;
    /** @type {Ring[]} */ this.rings = [];
    this.mouse = { x: view.width * 0.62, y: view.height * 0.72, on: false };
    /** @type {{from: {x: number, y: number}, to: {x: number, y: number}, at: number, frames: number} | undefined} */ this.walk = undefined;
    /** @type {([number, number] | 0)[]} */ this.cursor = [];
    /** @type {number[]} */ this.clicks = [];
    /** Looked at every twelfth frame. @type {(() => Promise<void>) | undefined} */ this.watch = undefined;
    /** @type {import('@playwright/test').CDPSession | undefined} */ this.cdp = undefined;
  }

  /** Cuts to another page. @param {Page} page @param {{width: number, height: number}} view */
  cut(page, view) { this.page = page; this.view = view; this.cdp = undefined; this.move = undefined; this.track = undefined; this.walk = undefined; this.rate = 1; this.owed = 0; this.unring(); this.shot = { x: 0, y: 0, w: view.width }; }

  /** Lets the page run without filming: off-window work. @param {number} ms */
  async run(ms) { for (let left = ms; left > 0; left -= 200) { await this.page.clock.runFor(Math.min(200, left)); await this.styles(Math.min(200, left)); await this.flush(); } }
  /** Jumps the page's clock: what was due fires once. @param {number} ms */
  async skip(ms) { await this.page.clock.fastForward(Math.round(ms)); await this.flush(); }
  /** Lets React's own message-channel work finish. */
  async flush() { await this.page.evaluate(() => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); })); }
  /** Style animations keep the browser's own clock; each is stopped and moved by hand. @param {number} ms */
  async styles(ms) {
    for (const f of this.page.frames()) {
      await f.evaluate((dt) => {
        for (const a of /** @type {any} */ (document).getAnimations({ subtree: true })) {
          const m = /** @type {any} */ (a);
          if (m.__film === undefined) { a.pause(); m.__film = 0; }
          m.__film += dt;
          const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
          if (Number.isFinite(end) && m.__film >= end) a.finish(); else a.currentTime = m.__film;
        }
      }, ms).catch(() => {});
    }
  }

  get left() { return this.length - this.n; }
  /** @param {number} ms */
  static frames(ms) { return Math.max(0, Math.round((ms * FPS) / 1000)); }

  /** Moves the picture to a part of the page over `ms`. @param {Shot} to @param {number} ms @param {(t: number) => number} [by] */
  to(to, ms, by = glide) { this.track = undefined; if (!ms) { this.shot = this.inside(to); this.move = undefined; return; } this.move = { from: { ...this.shot }, to: this.inside(to), at: this.n, frames: Camera.frames(ms), by }; }
  /** Keeps the picture inside the page. @param {Shot} s @returns {Shot} */
  inside(s) { const w = Math.min(s.w, this.view.width), h = w * TALL; return { w, x: Math.min(this.view.width - w, Math.max(0, s.x)), y: Math.min(Math.max(0, this.view.height - h), Math.max(0, s.y)) }; }
  /** The shot of width `w` with a point at its centre (or at `fy` of its height). @param {{x: number, y: number}} p @param {number} w @param {number} [fy] @returns {Shot} */
  on(p, w, fy = 0.5) { return this.inside({ x: p.x - w / 2, y: p.y - w * TALL * fy, w }); }

  /** Takes one frame. */
  async step() {
    if (this.n >= this.length) throw new Error(`the beat is ${this.length} frames long and its actions need more`);
    this.owed += (1000 / FPS) * this.rate;
    const ms = Math.floor(this.owed); this.owed -= ms;
    if (this.walk) {
      const w = this.walk, t = ease((this.n - w.at + 1) / w.frames);
      this.mouse.x = w.from.x + (w.to.x - w.from.x) * t; this.mouse.y = w.from.y + (w.to.y - w.from.y) * t;
      await this.page.mouse.move(this.mouse.x, this.mouse.y);
      if (this.n - w.at + 1 >= w.frames) this.walk = undefined;
    }
    if (ms) await this.page.clock.runFor(ms);
    await this.flush();
    await this.styles(ms);
    if (this.track) this.shot = this.inside(await this.track(this.shot));
    else if (this.move) {
      const m = this.move, to = /** @type {Shot} */ (m.to), t = m.by((this.n - m.at + 1) / m.frames);
      // the width moves by its ratio, so a push-in keeps one speed for the eye
      const w = m.from.w * (to.w / m.from.w) ** t, k = to.w === m.from.w ? t : (w - m.from.w) / (to.w - m.from.w);
      this.shot = { w, x: m.from.x + (to.x - m.from.x) * k, y: m.from.y + (to.y - m.from.y) * k };
      if (this.n - m.at + 1 >= m.frames) this.move = undefined;
    }
    if (this.n % 12 === 0) await this.watch?.();
    if (this.n % this.every === 0) {
      const s = this.shot, down = await this.page.evaluate(() => window.scrollY); // the browser counts a clip from the document's top
      this.cdp ??= await this.page.context().newCDPSession(this.page);
      const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 94, optimizeForSpeed: true,
        clip: { x: s.x, y: s.y + down, width: s.w, height: s.w * TALL, scale: OUT.w / s.w } });
      writeFileSync(join(this.dir, `${String(this.n).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
    }
    for (const r of this.rings) {
      const q = await r.rect?.();
      if (q) { const k = OUT.w / this.shot.w, [x, y] = this.seen(q); r.path.push([x, y, Math.round(q.w * k), Math.round(q.h * k)]); }
    }
    this.cursor.push(this.mouse.on ? this.seen(this.mouse) : 0);
    this.n += 1;
  }
  /** A page point in the picture's pixels. @param {{x: number, y: number}} p @returns {[number, number]} */
  seen(p) { const k = OUT.w / this.shot.w; return [Math.round((p.x - this.shot.x) * k * 10) / 10, Math.round((p.y - this.shot.y) * k * 10) / 10]; }

  /** Puts a ring around a part of the page from this frame on; it follows the camera. @param {Rect | (() => Promise<Rect | undefined>)} rect */
  ring(rect) { this.rings.push({ from: this.n, path: [], rect: typeof rect === 'function' ? rect : () => rect }); }
  /** Takes the rings away. */
  unring() { for (const r of this.rings ?? []) r.rect = undefined; }

  /** Films for `ms`. @param {number} ms */
  async roll(ms) { for (let i = Camera.frames(ms); i > 0 && this.left > 0; i--) await this.step(); }
  /** Films until `ms` of the beat. @param {number} ms */
  async until(ms) { while (this.n < Camera.frames(ms) && this.left > 0) await this.step(); }
  async rest() { while (this.left > 0) await this.step(); }

  /** Walks the cursor to an element (or a point) while filming. @param {import('@playwright/test').Locator | {x: number, y: number}} to @param {number} ms */
  async point(to, ms) {
    const p = 'boundingBox' in to ? await center(to) : to;
    this.mouse.on = true;
    this.walk = { from: { x: this.mouse.x, y: this.mouse.y }, to: p, at: this.n, frames: Math.max(1, Camera.frames(ms)) };
    await this.roll(ms);
  }
  /** Presses the mouse where the cursor is, at this frame. */
  async click() { this.clicks.push(this.n); await this.page.mouse.down(); await this.roll(70); await this.page.mouse.up(); await this.flush(); }
}

/** @param {import('@playwright/test').Locator} loc */
export async function center(loc) { const r = await box(loc); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }
/** @param {import('@playwright/test').Locator} loc */
export async function box(loc) { const r = await loc.boundingBox(); if (!r) throw new Error(`nothing on screen for ${loc}`); return r; }
