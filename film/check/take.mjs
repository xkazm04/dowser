#!/usr/bin/env node
// @ts-check
// The film's capture adapter: drives the real page beat by beat, one frame at a time (camera.mjs), checks what the narration
// claims on the rendered page, and writes take/take.mp4 with take/take.json, the kit's Take.
//
//   node film/check/take.mjs                 everything, on the real core with the recorded run (tools/demo/check-stack.mjs)
//   node film/check/take.mjs --only a,b      those beats only; the other beats' frames of the last take are kept
//   node film/check/take.mjs --quick         every sixth frame, for a look (out/quick, no take is written)
//
// Each beat has its own browser, so a jump is never inside a window and beats run side by side. The voice sets the clock:
// a beat is as long as its hold, and actions wait for the words (onset()). A failed check is recorded, the take goes on, and
// the run exits 1 naming every one. What is real and what is staged is in README.md.
//
// Exit codes: 0 done, 1 a check failed, 2 no film.json or no clips.
/// <reference lib="dom" />
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Camera, PIC, TALL, box, glide } from './camera.mjs';
import { timeline } from '../../forge/static/app/src/replay/timeline.js';
import { startCheckStack } from '../../tools/demo/check-stack.mjs';
import { HERE, buildUi, serve } from './stage.mjs';
import { lengthOf, quoteWindow } from './windows.mjs';

const argv = process.argv.slice(2);
const opt = (/** @type {string} */ n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
const quick = argv.includes('--quick');
const only = opt('--only')?.split(',');
const read = (/** @type {string} */ f) => JSON.parse(readFileSync(join(HERE, f), 'utf8'));
if (!existsSync(join(HERE, 'film.json'))) { console.error('no film.json: run build.mjs first'); process.exit(2); }
const film = read('film.json'), manifest = read('audio/manifest.json');
/** @type {import('./facts.mjs').Facts} */
const facts = read('out/facts.json');
// The player cuts long waits short: from here on every time is the player's, not the run's.
const line = timeline(facts.recording.events);
const events = facts.recording.events.map((/** @type {any} */ e) => ({ ...e, at_ms: Math.round(line.played(e.at_ms)) }));
const VIEW = { width: 1280, height: 720 }, TALLER = { width: 1280, height: 1040 }, FLAT = { width: 1280, height: Math.ceil(1280 * TALL) }, MAP = { width: 1120, height: 800 }, DPR = 3;
const OUT = join(HERE, 'out', quick ? 'quick' : 'frames');

// ---- the clock: each beat's frames, as the kit's timeline rounds them ------------------------------------------------
/** @type {Record<string, {ms: number, frames: number}>} */
const LEN = {};
let sum = 0;
for (const b of film.beats) {
  const clip = manifest.clips[b.id];
  if (!clip) { console.error(`no clip for ${b.id}: run the kit's narrate (or build.mjs --silent)`); process.exit(2); }
  const hold = Math.max(clip.ms, b.settleMs) + film.breathMs;
  LEN[b.id] = { ms: hold, frames: Math.round(((sum + hold) * 30) / 1000) - Math.round((sum * 30) / 1000) };
  sum += hold;
}
/** When a phrase of a beat is spoken, ms from the beat's start. @param {string} id @param {string} phrase */
function onset(id, phrase) {
  const b = film.beats.find((/** @type {any} */ x) => x.id === id), i = b.line.indexOf(phrase);
  const at = manifest.clips[id].onsets?.[i];
  if (i < 0 || at === undefined) throw new Error(`"${phrase}" has no time in ${id}`);
  return at;
}

// ---- the stand-in Jira's data ----------------------------------------------------------------------------------------
/** @type {{project: string, issues: Record<string, any>}} */
const jira = { project: facts.project, issues: {} };
const forge = await startCheckStack(facts.recording);
/** Reads a ticket as the local Jira has it now. @param {string} key */
async function refresh(key) { jira.issues[key] = (await (await fetch(`${forge.url}/browse/${key}`)).json()).issue; }

const server = await serve(buildUi('local', forge.port), () => jira);
// the inbox is filled by the skill's scans, which this backlog has none of: it is shown with the app's sample data, and says so
const sample = await serve(buildUi('fixture'), () => jira);

const REMARK = 'No regression test'; // of DWB-3's headline, see shoot()

// ---- one beat's page ---------------------------------------------------------------------------------------------------
const START = new Date(Date.parse(facts.recorded_at) + 26 * 60_000);
/** @typedef {{cam: Camera, id: string, record: Record<string, unknown>, check: (label: string, ok: boolean) => void, open: (path: string, view?: {width: number, height: number}, init?: () => void) => Promise<import('@playwright/test').Page>, on: (phrase: string) => number}} Beat */

/** Waits for something on the page while its clock runs, and gives a real server its real time. @param {Camera} cam @param {import('@playwright/test').Locator} loc */
async function ready(cam, loc) {
  for (let i = 0; i < 300; i++) { if (await loc.first().isVisible().catch(() => false)) return; await cam.run(50); await new Promise((r) => { setTimeout(r, 20); }); }
  throw new Error(`never appeared: ${loc}`);
}
/** Films until something is there. @param {Camera} cam @param {import('@playwright/test').Locator} loc @param {number} [most] ms */
async function filmTo(cam, loc, most = 4000) {
  for (let i = 0; i < Camera.frames(most); i++) { if (await loc.first().isVisible().catch(() => false)) return; await cam.step(); await new Promise((r) => { setTimeout(r, 25); }); }
  throw new Error(`did not appear within ${most} ms of film: ${loc}`);
}

/** From the last result, where the page opens, to its question. @param {Camera} cam */
async function leave(cam) {
  await ready(cam, cam.page.locator('.dck-head')); // before that the button comes and goes
  await cam.page.getByRole('button', { name: 'New check' }).evaluate((e) => /** @type {HTMLElement} */ (e).click());
  await cam.run(300);
}
/** Opens the player and goes to a moment of the run. @param {Beat} b @param {number} at player time, ms @param {number} speed below 1 = the player's 1x on a slower clock @param {{width: number, height: number}} [view] */
async function replay(b, at, speed, view = MAP) {
  const page = await b.open('/index.html#check&mode=dark', view), { cam } = b;
  await leave(cam);
  const watch = page.getByRole('button', { name: 'Watch a recorded check' });
  await ready(cam, watch);
  await watch.evaluate((e) => /** @type {HTMLElement} */ (e).click());
  await cam.run(200);
  // a jump to 1.6 s of film before the moment, then those seconds played, so agents are under way when the window opens
  const lead = 1600, target = Math.max(0, at - lead * speed);
  // a short jump hands the map its first events in one go, and it then loses the repository (the stage empties its queue when
  // a run starts): the first seconds are played instead
  if (events.filter((/** @type {any} */ e) => e.at_ms < target).length > 60) await cam.skip(target - 200); else if (target > 300) await cam.run(target - 200);
  if (speed > 1) await page.getByRole('button', { name: '4x' }).evaluate((e) => /** @type {HTMLElement} */ (e).click());
  cam.rate = speed > 1 ? speed / 4 : speed;
  await cam.run((at > lead * speed ? lead : Math.max(0, at / speed)) * cam.rate);
  await page.mouse.move(1, 1);
  if (at > (events.find((/** @type {any} */ e) => e.type === 'repo.mapped')?.at_ms ?? 0)) b.check('the map holds the repository', await page.evaluate(() => /** @type {any} */ (window).__map.layout.byPath.size > 100));
  b.record.speed = speed;
  return page;
}
/** The map's canvas on the page. @param {import('@playwright/test').Page} page */
const mapBox = (page) => box(page.locator('.dck-map canvas'));
/** @param {import('@playwright/test').Page} page */
const mapSpot = async (page, /** @type {string} */ path) => { const m = await mapBox(page), p = await page.evaluate((x) => /** @type {any} */ (window).__map.spotOf(x), path); return { x: m.x + p.x, y: m.y + p.y }; };

/** The finished check, live (not the recording): the page as a person has it. @param {Beat} b @param {{width: number, height: number}} [view] */
async function finished(b, view = VIEW) {
  const page = await b.open(`/index.html#check&mode=dark`, view);
  await ready(b.cam, page.locator('.dck-head'));
  await b.cam.run(1500);
  return page;
}

/** The box of a word inside an element. @param {import('@playwright/test').Locator} loc @param {string} word @returns {Promise<{x: number, y: number, w: number, h: number} | undefined>} */
const wordBox = (loc, word) => loc.evaluate((el, w) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const i = (n.textContent ?? '').indexOf(w); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length); const q = r.getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; } }
  return undefined;
}, word);
/** Prepares a marker over a sentence, not yet drawn (grow() draws it). It is the film's own, like the ring. @param {import('@playwright/test').Locator} loc @param {string} name @param {string} sentence @returns {Promise<number>} its characters, 0 = not there */
const mark = (loc, name, sentence) => loc.evaluate((el, [id, w]) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = (n.textContent ?? '').indexOf(w);
    if (i < 0) continue;
    const at = /** @type {any} */ (window); (at.__marks ??= {})[id] = { n, i, w: w.length };
    document.head.append(Object.assign(document.createElement('style'), { textContent: `::highlight(${id}) { background: #4be3a0; color: #06160f; }` }));
    return w.length;
  }
  return 0;
}, /** @type {[string, string]} */ ([name, sentence]));
/** @param {import('@playwright/test').Page} page @param {string} name @param {number} part 0 to 1 */
const grow = (page, name, part) => page.evaluate(([id, t]) => {
  const m = /** @type {any} */ (window).__marks?.[id];
  if (!m) return;
  const r = document.createRange(); r.setStart(m.n, m.i); r.setEnd(m.n, m.i + Math.round(m.w * Math.min(1, t)));
  /** @type {any} */ (CSS).highlights.set(id, new /** @type {any} */ (window).Highlight(r));
}, /** @type {[string, number]} */ ([name, part]));

// ---- the beats ---------------------------------------------------------------------------------------------------------
/** @type {Record<string, (b: Beat) => Promise<void>>} */
const BEATS = {
  async open(b) {
    const { key } = facts.proof;
    await refresh(key);
    const it = await b.open(`/stage/issue.html?key=${key}&bare`, FLAT), { cam } = b, state = await box(it.locator('.state'));
    b.check('the ticket is still To Do', (await it.locator('.state').innerText()) === 'To Do' && (await it.locator('h1').innerText()) === facts.recording.items.find((/** @type {any} */ i) => i.key === key).title);
    cam.shot = cam.inside({ x: 0, y: 0, w: 1280 });
    cam.to(cam.inside({ x: 22, y: 50, w: 950 }), 2400);
    await cam.until(b.on('still open') - 100);
    cam.ring({ x: state.x, y: state.y, w: state.width, h: state.height });
    await cam.until(b.on('But the code') - 60);
    // the line that fixed it, then out to the eight
    const page = await finished(b, { width: 1240, height: 900 }), row = page.locator(`#dck-t-${key}`), first = page.locator('.dck-row').first();
    if (await first.locator('.dck-proof').count()) await first.locator('.dck-row__btn').click();
    await row.locator('.dck-row__btn').click();
    await page.mouse.move(1, 1);
    const list = page.locator('.dck-group').first();
    await list.evaluate((el) => { window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 84); });
    await cam.run(600);
    const at = [];
    for (const w of facts.proof.points) { const x = await wordBox(row.locator('.dck-proof__code'), w); b.check(`the quote holds "${w}"`, Boolean(x)); if (x) at.push(x); }
    if (!at.length) return;
    // the whole line in the picture, from its number on
    const c = b.cam, q = await box(row.locator('.dck-proof__code')), y = at[0].y + at[0].h / 2, full = 1240 - q.x + 12;
    c.shot = c.inside({ x: q.x - 14, y: y - full * TALL * 0.42, w: full });
    c.to(c.inside({ x: q.x - 2, y: y - (full - 50) * TALL * 0.42, w: full - 50 }), b.on('Dowser found') - b.on('But the code'));
    c.ring(at[0]);
    await c.until(b.on('But the code') + 560);
    if (at[1]) c.ring(at[1]);
    await c.until(b.on('Dowser found') - 150);
    c.unring();
    await row.locator('.dck-row__btn').evaluate((e) => /** @type {HTMLElement} */ (e).click());
    await c.run(60);
    const g = await box(list);
    c.to(c.inside({ x: g.x - 20, y: g.y - 12, w: 1240 }), 1100);
    await c.roll(1100);
    b.check('the list names the eight', await list.locator('.dck-row').count() === facts.counts.built);
    c.to(c.inside({ x: g.x - 4, y: g.y - 2, w: g.width + 8 }), 4000);
    await c.rest();
  },

  async start(b) {
    const { cam } = b;
    // the page before its recorded check has loaded: the picture beside the question is the rod, not a finished map
    const page = await b.open('/index.html#check&mode=dark', { width: 1120, height: 830 }, () => { /** @type {any} */ (window).__noRecording = true; });
    await leave(cam);
    const source = page.locator('#dck-source'), repo = page.locator('#dck-repo'), go = page.locator('.dck-go');
    await ready(cam, source);
    // a first visit starts on the example, and a project has no repository yet
    await source.selectOption(`jira:${facts.project}`);
    await repo.fill('');
    await source.selectOption('example');
    // the button's request is held back: what follows is the recorded run, and no second check is started
    await page.route('**/invoke', async (r) => { if (r.request().postDataJSON()?.key === 'audit.start') return; await r.continue(); });
    await cam.run(1200);
    const form = await box(page.locator('.dck-form'));
    // down to the lower edge of the fields: the line under them names a limit this run did not have
    const low = await box(page.locator('.dck-form__fields')), foot = low.y + low.height + 12;
    cam.shot = cam.inside({ x: 0, y: foot - 1120 * TALL, w: 1120 });
    cam.to(cam.inside({ x: 40, y: foot - 1040 * TALL, w: 1040 }), 1700);
    b.check('no finished result is shown before the button', await page.locator('.dck-poster--rest').count() === 1 && !(await page.locator('.dck-hero').innerText()).includes('already done'));
    await cam.point(source, Math.max(500, b.on('pick a project') + 250));
    await source.selectOption(`jira:${facts.project}`);
    cam.clicks.push(cam.n);
    await cam.roll(350);
    await cam.point({ x: (await box(repo)).x + 130, y: (await box(repo)).y + 20 }, 450);
    await cam.click();
    const url = `github.com/${facts.repo}`;
    for (const c of url) { await page.keyboard.type(c); await cam.step(); }
    await cam.point(go, Math.max(400, b.on('one button') - (cam.n * 1000) / 30));
    b.check('the project and the repository are the run\'s own', await source.inputValue() === `jira:${facts.project}` && await repo.inputValue() === url);
    await cam.click();
    await cam.roll(330);
    // what the button starts is the recorded run, joined as its map appears
    await replay(b, Math.max(0, (events.find((/** @type {any} */ e) => e.type === 'repo.mapped')?.at_ms ?? 0) - 350), 1);
    delete b.record.speed;
    b.cam.mouse.on = false;
    const st = await box(b.cam.page.locator('.dck-stage'));
    b.cam.shot = b.cam.inside({ x: 0, y: st.y, w: 1120 });
    b.cam.to({ x: 40, y: st.y + 8, w: 1040 }, b.cam.left * 33);
    await b.cam.rest();
  },

  async hunt(b) {
    // one agent on the film's own ticket: it opens its last file, and two of its quotes are looked up. Time only runs forward. The
    // picture ends above the busy middle of the map, where the tickets answered before crowd each other.
    const { cam } = b, w = quoteWindow(events, facts.proof.key, facts.proof.points[1]), said = b.on('quote the lines') + 100;
    const page = await replay(b, w.clear, 1, { width: 1700, height: 1180 });
    cam.rate = (w.quote.at_ms - w.clear) / said;
    b.record.speed = cam.rate; b.record.follows = `agent ${w.agent} on ${w.key}: ${w.two.map((e) => `${e.data.path}:${e.data.line}`).join(', ')}`;
    const m = await mapBox(page), file = await mapSpot(page, w.two[0].data.path), spot = await mapSpot(page, w.quote.data.path);
    /** @typedef {{x: number, y: number, w: number, h: number}} Box */
    /** @returns {Promise<{two: (Box & {age: number})[], others: Box[], labels: (Box & {t: string})[]}>} page px; `two` in the order they are ringed */
    const look = () => page.evaluate(([two, dx, dy]) => {
      const s = /** @type {any} */ (window).__map, cards = s.effects.filter((/** @type {any} */ e) => e.box && (e.kind === 'held' || e.kind === 'struck'));
      const on = (/** @type {any} */ q) => ({ x: q.x + dx, y: q.y + dy, w: q.w, h: q.h }), is = (/** @type {any} */ e, /** @type {any[]} */ q) => e.path === q[0] && e.line === q[1];
      const agents = [...s.agents.values()].filter((/** @type {any} */ g) => g.show > 0.3).map((/** @type {any} */ g) => ({ t: `agent ${g.n}`, x: g.x - 9, y: g.y - 9, w: 18, h: 18 }));
      const keys = [...s.springs.values()].flatMap((/** @type {any} */ k) => [{ t: k.key, x: k.x - 9, y: k.y - 9, w: 18, h: 18 }, ...(k.box ? [{ t: k.key, ...k.box }] : [])]);
      const areas = s.layout.regions.flatMap((/** @type {any} */ r) => (r.label ? [{ t: 'an area name', ...r.label }] : []));
      return { two: two.flatMap((q) => cards.filter((/** @type {any} */ e) => is(e, q)).map((/** @type {any} */ e) => ({ ...on(e.box), age: performance.now() - e.born }))),
        others: cards.filter((/** @type {any} */ e) => !two.some((q) => is(e, q))).map((/** @type {any} */ e) => on(e.box)), labels: [...agents, ...keys, ...areas].map((k) => ({ t: k.t, ...on(k) })) };
    }, /** @type {[any[][], number, number]} */ ([w.two.map((e) => [e.data.path, e.data.line]), m.x, m.y]));
    const hit = (/** @type {Box} */ p, /** @type {Box} */ q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
    /** The shot of width `wide` around `x` whose lower edge is `low`, kept on the map. @param {number} x @param {number} low @param {number} wide */
    const above = (x, low, wide) => ({ w: wide, x: Math.min(m.x + m.width - wide, Math.max(m.x, x - wide / 2)), y: Math.max(m.y, low - wide * TALL) });
    const low = file.y + 28, start = Math.min(700, (low - m.y) / TALL), mid = (file.x + spot.x) / 2, checks = b.on('And a program checks') - 100;
    let landed = -1, cutOff = 0, crossed = 0;
    /** @type {Record<string, number>} */
    const touch = {};
    cam.shot = above(mid, low, start);
    cam.track = async (s) => {
      const now = await look(), t = (cam.n * 1000) / 30;
      if (now.two.length === 2 && landed < 0) landed = cam.n;
      let want = above(mid, low, start - 60 * glide(t / said));
      if (now.two.length) {
        const x = Math.min(...now.two.map((c) => c.x)), r = Math.max(...now.two.map((c) => c.x + c.w)), y = Math.min(...now.two.map((c) => c.y)), foot = Math.max(...now.two.map((c) => c.y + c.h));
        want = above((x + r) / 2, foot + (t < checks ? 7 : 12), Math.max((r - x) * (t < checks ? 1.3 : 1.04), (foot - y + 14 + (t < checks ? 80 : 12)) / TALL));
      }
      const k = now.two.length && t >= checks ? 0.025 : 0.08, next = { w: s.w + (want.w - s.w) * k, x: s.x + (want.x - s.x) * k, y: s.y + (want.y - s.y) * k };
      const pic = { x: next.x, y: next.y, w: next.w, h: next.w * TALL }, whole = (/** @type {Box} */ c) => c.x >= pic.x && c.y >= pic.y && c.x + c.w <= pic.x + pic.w && c.y + c.h <= pic.y + pic.h;
      crossed += now.others.filter((c) => hit(c, pic)).length;
      if (landed >= 0 && !now.two.every(whole)) cutOff += 1;
      const seen = [...now.labels, ...now.two.map((c, i) => ({ t: `quote ${i}`, ...c }))].filter((c) => hit(c, pic));
      seen.forEach((p, i) => { for (const q of seen.slice(i + 1)) if (p.t !== q.t && hit(p, q)) touch[`${p.t} / ${q.t}`] = (touch[`${p.t} / ${q.t}`] ?? 0) + 1; });
      return next;
    };
    for (let i = 0; i < 400 && landed < 0 && cam.left > 0; i++) await cam.step();
    b.record.landed_ms = Math.round((landed * 1000) / 30) - b.on('quote the lines');
    cam.rate = 0.8; await cam.roll(330);
    // a quote lives 1.5 s of the page's time and fades in its last 0.4: the rest of the beat stays before that
    cam.rate = Math.max(0.02, (1040 - Math.max(...(await look()).two.map((c) => c.age))) / (cam.left * 33.4));
    const verdictOf = (/** @type {number} */ i) => async () => { const o = (await look()).two[i]; return o && { x: o.x + 5, y: o.y + o.h * 0.5, w: o.w - 10, h: o.h * 0.44 }; };
    await cam.until(b.on('And a program checks') + 350);
    cam.ring(verdictOf(0));
    await cam.until(b.on('really in the file') - 100);
    cam.ring(verdictOf(1));
    await cam.rest();
    b.record.touch = touch;
    b.check('the quotes land while the narration speaks of quotes', landed > 0 && Math.abs(Number(b.record.landed_ms)) < 1300);
    b.check('no other quote is in the picture', crossed === 0);
    b.check('both quotes are whole in the picture', cutOff === 0 && (await look()).two.length === 2);
    b.check('no two labels touch for longer than a passing light', Object.values(touch).every((n) => n < 20));
    b.check('no quote of this run was struck', events.every((/** @type {any} */ e) => e.type !== 'quote.checked' || e.data.held));
  },

  async result(b) {
    const { cam } = b, page = await finished(b, { width: 1120, height: 800 });
    const s = await box(page.locator('.dck-stage--after')), said = (await page.locator('.dck-head').innerText()).replace(/\s+/g, ' ');
    cam.shot = cam.inside({ x: 0, y: s.y - 6, w: 1120 });
    cam.to(cam.inside({ x: s.x + 6, y: s.y + 4, w: 860 }), LEN.result.ms, (t) => 1 - (1 - t) ** 2);
    b.check(`the page says ${facts.tickets} tickets, ${facts.counts.built} already done`, said.includes(`${facts.tickets} tickets. ${facts.counts.built} `) && said.includes('already done'));
    b.check('it is a finished check, not the recording', !(await page.evaluate(() => document.body.innerText)).includes('This is a recording'));
    await cam.rest();
  },

  async proof(b) {
    const { cam } = b, page = await finished(b, { width: 1020, height: 700 });
    const row = page.locator(`#dck-t-${facts.proof.key}`);
    if (await row.locator('.dck-proof').count() === 0) await row.locator('.dck-row__btn').click();
    await row.evaluate((el) => { window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 210); });
    await cam.run(600);
    const all = await box(row), code = await box(row.locator('.dck-proof__code'));
    // what the ticket asks, marked as the narration says it; then the two lines that answer it
    const ask = row.locator('.dck-proof__ask'), left = await box(ask), asked = await wordBox(ask, facts.proof.ask);
    b.check(`the ticket says "${facts.proof.ask}"`, await mark(ask, 'ask', facts.proof.ask) > 0);
    cam.shot = cam.inside({ x: 0, y: all.y - 60, w: 1020 });
    cam.to(cam.inside({ x: left.x - 26, y: Math.max(all.y - 20, (asked?.y ?? 0) + 60 - 640 * TALL), w: 640 }), 2200);
    const from = Camera.frames(b.on('When Jira') + 250), to = Camera.frames(b.on('nobody was told') + 700);
    while (cam.n < from) await cam.step();
    while (cam.n < to) { await grow(page, 'ask', (cam.n - from + 1) / (to - from)); await cam.step(); }
    await cam.until(b.on('Now the code') - 350);
    const at = [];
    for (const w of facts.proof.points) { const x = await wordBox(row.locator('.dck-proof__code'), w); b.check(`the quote holds "${w}"`, Boolean(x)); if (x) at.push(x); }
    const y = at[0].y + at[0].h / 2;
    cam.to(cam.inside({ x: code.x + code.width + 24 - 620, y: y - 620 * TALL * 0.4, w: 620 }), 800);
    await cam.until(b.on('names the refused') + 100);
    cam.ring(at[0]);
    cam.to(cam.inside({ x: code.x - 4, y: y - 585 * TALL * 0.42, w: 585 }), 2600);
    await cam.until(b.on('what to try next') - 150);
    if (at[1]) cam.ring(at[1]);
    b.check('the proof ticket is already done and shows its lines', await row.locator('.dck-quote:not(.dck-quote--struck) code').count() > 0);
    await cam.rest();
  },

  async act(b) {
    const { cam } = b, page = await finished(b, { width: 1280, height: 660 });
    const go = page.locator('.dck-act__go'), dlg = page.getByRole('dialog');
    await page.evaluate(() => window.scrollTo(0, 0));
    await cam.run(400);
    const bar = await box(page.locator('.dck-act'));
    const under = Math.min(660, bar.y + bar.height + 16);
    cam.shot = cam.inside({ x: 0, y: under - 1280 * TALL, w: 1280 });
    cam.to(cam.inside({ x: bar.x + bar.width + 20 - 1130, y: under - 1130 * TALL, w: 1130 }), 900);
    cam.mouse.x = 860; cam.mouse.y = 480;
    await cam.point(go, 620);
    await cam.click();
    await cam.roll(200);
    // the whole dialog, its title, its tickets and its button
    const d = await box(dlg), wide = Math.min(1280, Math.max(900, (d.height + 40) / TALL));
    cam.to(cam.inside({ x: d.x + d.width / 2 - wide / 2, y: d.y + d.height / 2 - (wide * TALL) / 2, w: wide }), 380);
    const yes = dlg.locator('.dw-dialog__foot .dw-btn--primary');
    await cam.roll(1400);
    await cam.point(yes, 850);
    await cam.click();
    await filmTo(cam, dlg.getByRole('button', { name: 'Done' }), 2500);
    const states = await dlg.locator('.dck-dlg__state').allInnerTexts();
    b.check(`the dialog reports all ${facts.counts.built} tickets commented`, states.filter((s) => s === 'Commented').length === facts.counts.built);
    b.record.finished = states.length; b.record.done_ms = Math.round((cam.n * 1000) / 30);
    await cam.roll(650);
    // the ticket itself, with what the click put there: the comment is read from its first line to its last
    await refresh(facts.proof.key);
    const it = await b.open(`/stage/issue.html?key=${facts.proof.key}&panel`, TALLER), c = b.cam;
    c.mouse.on = false;
    await ready(c, it.locator('#comment'));
    const say = await box(it.locator('.said'));
    c.shot = c.inside({ x: 0, y: 0, w: 1200 });
    c.to(c.inside({ x: say.x - 30, y: say.y - 24, w: Math.max(say.width + 60, (say.height + 40) / TALL) }), c.left * 33, (t) => glide(Math.min(1, t * 1.15)));
    b.check('the ticket carries the proof', (await it.locator('#comment').innerText()).includes('Checked by Dowser') && await it.locator('#comment pre').count() > 0);
    b.check('the comment is whole on the page', say.y + say.height <= TALLER.height);
    await c.rest();
  },

  async everywhere(b) {
    const { key } = facts.proof;
    await refresh(key);
    if (jira.issues[key]) jira.issues[key] = { ...jira.issues[key], comments: [] };
    // the issue
    const a = await b.open(`/stage/issue.html?key=${key}&panel`, FLAT), panel = a.frameLocator('#panel iframe');
    await ready(b.cam, panel.locator('.pz-verdict')); await b.cam.run(600);
    const p = await box(a.locator('#panel'));
    b.cam.shot = b.cam.inside({ x: 0, y: 0, w: 1280 });
    b.cam.to(b.cam.inside({ x: 1280 - 860, y: p.y - 50, w: 860 }), 1500);
    b.check('the issue shows its answer', (await panel.locator('.pz-verdict').innerText()).includes('Already done'));
    await b.cam.until(b.on("It's in the issue menu") - 200);
    b.check('the panel still shows it at the cut', await panel.locator('.pz-verdict').isVisible());
    // its menu
    const m = await b.open(`/stage/issue.html?key=${key}&panel&modal`, FLAT), modal = m.frameLocator('.modal iframe');
    await ready(b.cam, m.frameLocator('#panel iframe').locator('.pz-verdict')); await b.cam.run(2500);
    await modal.locator('.pz-ticket').waitFor({ state: 'attached', timeout: 5000 });
    const more = await box(m.locator('#more'));
    b.cam.shot = b.cam.inside({ x: 420, y: 0, w: 860 });
    b.cam.mouse = { x: more.x - 30, y: more.y + 60, on: true };
    await b.cam.point(m.locator('#more'), 200); await b.cam.click();
    await b.cam.point(m.locator('#own'), 380); await b.cam.roll(130); await b.cam.click();
    await modal.locator('.pz-action').waitFor({ timeout: 5000 });
    b.cam.to({ x: 0, y: 0, w: 1280 }, 350);
    await b.cam.until(b.on("It's on your dashboard") + 120);
    b.check('the menu opens the check, with the ticket\'s own words', await modal.locator('.pz-ticket').isVisible() && !(await modal.locator('body').innerText()).includes('did not return'));
    // the dashboard
    const g = await b.open('/stage/dashboard.html', FLAT), gadget = g.frameLocator('#gadget iframe');
    b.cam.mouse.on = false;
    await ready(b.cam, gadget.locator('.pz-big')); await b.cam.run(2500);
    const r = await box(g.locator('#gadget'));
    b.cam.shot = b.cam.inside({ x: 0, y: 0, w: 1280 });
    // the gadget on the left, room for the two labels beside it
    b.cam.to(b.cam.inside({ x: r.x - 18, y: r.y - 60, w: 1130 }), b.cam.left * 33, (t) => 1 - (1 - t) ** 3);
    b.check('the dashboard shows the count', /already done/.test(await gadget.locator('.pz-gadget__say').innerText()));
    await b.cam.rest(); // Rovo and Automation are said, and named in labels over the gadget: they are not shown
  },

  async missing(b) {
    const { cam } = b, page = await b.open(`${sample.url}/index.html#inbox&mode=dark`, FLAT);
    const card = page.getByText('Let users recover from a declined card payment').first();
    await ready(cam, card); await cam.run(600);
    await card.evaluate((e) => /** @type {HTMLElement} */ (e).click());
    await page.mouse.move(1, 1);
    await ready(cam, page.locator('.dwr-ev .dwr-code')); await cam.run(900);
    b.check('the card shows its evidence', (await page.locator('.dwr-detail__title').innerText()).includes('declined card') && await page.locator('.dwr-ev .dwr-code').count() > 0);
    cam.shot = cam.inside({ x: 0, y: 0, w: 1280 });
    await cam.until(b.on('an open-source') - 300);
    // the card first, then down to the lines it rests on, as a reader would scroll
    const pane = await box(page.locator('.dwr-detail__head'));
    cam.to(cam.inside({ x: pane.x - 26, y: pane.y - 40, w: Math.min(860, pane.width + 60) }), 1500);
    await cam.until(b.on('an open-source') + 1500);
    const far = await page.locator('.dwr-section--evidence').evaluate((el) => {
      let up = el.parentElement;
      while (up && up.scrollHeight <= up.clientHeight + 4) up = up.parentElement;
      if (!up) return { most: 0, at: 0 };
      up.setAttribute('data-film', '1');
      return { most: up.scrollHeight - up.clientHeight, at: Math.min(up.scrollHeight - up.clientHeight, el.getBoundingClientRect().top - up.getBoundingClientRect().top - 40) };
    });
    // to the evidence, then on through its list until the beat ends
    const from = cam.n, long = Camera.frames(1400), rest = cam.left;
    const down = (/** @type {number} */ n) => far.at * glide(n / long) + Math.min(far.most - far.at, 150) * Math.max(0, (n - long * 0.7) / (rest - long * 0.7));
    cam.track = async (s) => { await page.evaluate((y) => { const up = document.querySelector('[data-film]'); if (up) up.scrollTop = y; }, down(cam.n - from)); return s; };
    await cam.rest();
    b.check('the evidence is in the picture', await page.locator('.dwr-ev .dwr-code').first().isVisible());
  },

  async end(b) {
    const view = { width: 1600, height: 1400 };
    const page = await replay(b, lengthOf(events) - 2500, 1, view), { cam } = b;
    await cam.run(2500 + 260);
    delete b.record.speed;
    const m = await mapBox(page);
    // the finished map stays 1.8 s before the number takes over: those seconds are played slowly, as a background
    cam.rate = 1400 / LEN.end.ms;
    const w = m.height / TALL;
    cam.shot = cam.inside({ x: m.x + m.width - w, y: m.y, w });
    cam.to({ x: m.x + m.width - w * 0.93 - 30, y: m.y + 16, w: w * 0.93 }, LEN.end.ms, (t) => t);
    await cam.rest();
    b.check('every ticket is answered on the closing map', Number(await page.locator('.dck-now strong').innerText()) === facts.tickets);
  },
};

// ---- the run -----------------------------------------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
const beats = film.beats.filter((/** @type {any} */ b) => b.capture && (!only || only.includes(b.id)));
/** @type {string[]} */
const failed = [];
const t0 = Date.now();

// One ticket store for all beats: the proof is filmed before the comments are added, the issue's own page after.
/** @type {Record<string, () => void>} */
const settled = {};
/** @type {Record<string, Promise<void>>} */
const ended = Object.fromEntries(beats.map((/** @type {any} */ b) => [b.id, new Promise((r) => { settled[b.id] = () => r(undefined); })]));
/** @type {Record<string, () => Promise<void> | undefined>} */
const AFTER = { act: () => Promise.all([ended.proof, ended.open, ended.result]).then(() => {}), everywhere: () => ended.act };

/** @param {any} fb */
async function shoot(fb) {
  const dir = join(OUT, fb.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch();
  /** @type {{label: string, ok: boolean}[]} */
  const checks = [];
  /** @type {Beat} */
  const b = {
    cam: new Camera(/** @type {any} */ (undefined), { dir, frames: LEN[fb.id].frames, view: VIEW, every: quick ? 6 : 1 }), id: fb.id, record: {}, check: (label, ok) => { checks.push({ label, ok }); }, on: (p) => onset(fb.id, p),
    open: async (path, view = VIEW, init) => {
      const page = await browser.newPage({ viewport: view, deviceScaleFactor: view.width > 1300 && fb.id !== 'hunt' ? 2 : DPR, colorScheme: 'dark' });
      page.on('pageerror', (e) => { checks.push({ label: `the page threw: ${e.message}`, ok: false }); });
      if (init) await page.addInitScript(init);
      await page.clock.install({ time: new Date(START.getTime() - 5000) });
      await page.goto(path.startsWith('http') ? path : server.url + path);
      await page.evaluate(() => document.fonts.ready);
      await page.clock.pauseAt(START);
      const old = b.cam.page;
      b.cam.cut(page, view);
      await old?.close();
      return page;
    },
  };
  // the record's headline of DWB-3 goes on after its first sentence with a remark that is wrong (the test exists):
  // the app shows the first sentence only, and the film must never show the rest
  let wrong = false;
  b.cam.watch = async () => { for (const f of b.cam.page.frames()) wrong ||= await f.evaluate((t) => t !== '' && document.body?.innerText.includes(t), REMARK).catch(() => false); };
  /** @type {string | undefined} */
  let error;
  await AFTER[fb.id]?.();
  try { await BEATS[fb.capture.beat](b); } catch (e) { error = /** @type {Error} */ (e).message.split('\n')[0]; await b.cam.page?.screenshot({ path: join(dir, 'error.png'), timeout: 5000 }).catch(() => {}); }
  checks.push({ label: 'no remark after the first sentence of DWB-3 is on screen', ok: !wrong });
  await browser.close();
  settled[fb.id]?.();
  const { cam } = b;
  const bad = checks.filter((c) => !c.ok).map((c) => c.label);
  if (error || bad.length) failed.push(`${fb.id}: ${[error, ...bad].filter(Boolean).join('; ')}`);
  writeFileSync(join(dir, 'beat.json'), JSON.stringify({ id: fb.id, frames: cam.n, want: LEN[fb.id].frames, cursor: cam.cursor, clicks: cam.clicks, rings: cam.rings.map(({ from, path }) => ({ from, path })), record: b.record, checks, ...(error ? { error } : {}) }));
  console.error(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${fb.id.padEnd(11)} ${cam.n}/${LEN[fb.id].frames} frames, ${checks.length - bad.length}/${checks.length} checks  ${JSON.stringify(b.record)}${error ? `  ERROR ${error}` : ''}`);
}
const queue = [...beats];
await Promise.all(Array.from({ length: 4 }, async () => { for (let b = queue.shift(); b; b = queue.shift()) await shoot(b); }));
server.stop();
sample.stop();
forge.stop();

// ---- the join: every beat's frames in film order, one clock ----------------------------------------------------------
if (!quick) {
  /** @type {string[]} */
  const list = [];
  /** @type {any[]} */
  const out = [];
  let n = 0;
  for (const fb of film.beats.filter((/** @type {any} */ b) => b.capture)) {
    const file = join(OUT, fb.id, 'beat.json');
    const j = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
    if (!j || j.frames !== LEN[fb.id].frames) { failed.push(`${fb.id}: ${j ? `${j.frames} frames where the film needs ${LEN[fb.id].frames}` : 'never filmed'}`); continue; }
    for (let i = 0; i < j.frames; i++) list.push(`file '${fb.id}/${String(i).padStart(5, '0')}.jpg'`, 'duration 0.0333333');
    const ms = (/** @type {number} */ f) => Math.round((f * 1000) / 30);
    out.push({ id: fb.id, startMs: ms(n), endMs: ms(n + j.frames), clicks: [], rects: {}, record: { ...j.record, rings: j.rings, cursor: j.cursor, pressed: j.clicks,
      ...(n === 0 ? { items: facts.items, bench: facts.bench } : {}) }, ...(j.error ? { error: j.error } : {}) });
    n += j.frames;
  }
  writeFileSync(join(OUT, 'frames.txt'), `${list.join('\n')}\n`);
  mkdirSync(join(HERE, 'take'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-r', '30', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-vf', `scale=${PIC.w}:${PIC.h},pad=1920:1080:0:0:0x070919,format=yuv420p`, '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'medium', '-crf', '13', '-g', '15', join(HERE, 'take', 'take.mp4')], { cwd: OUT });
  writeFileSync(join(HERE, 'take', 'take.json'), `${JSON.stringify({ video: 'take/take.mp4', width: 1920, height: 1080, fps: 30, offsetUncertaintyMs: 0, beats: out })}\n`);
  console.error(`take: ${out.length} beats, ${n} frames, ${(n / 30).toFixed(1)} s`);
}
if (failed.length) { console.error(`FAILED (a diagnostic, not a take):\n  ${failed.join('\n  ')}`); process.exitCode = 1; }
