#!/usr/bin/env node
// @ts-check
// script.json + the facts -> film.json, the kit's script. Numbers enter the narration (as words) and the captions (as digits) here.
//
//   node film/check/build.mjs                       the film
//   node film/check/build.mjs --silent              with silent clips of an estimated length, to walk the page before a voice is paid for
//   node film/check/build.mjs --recording <file>    another recording than the one in the app's slot
//
// Exit codes: 0 written, 1 a fact is missing or does not hold.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gather } from './facts.mjs';
import { HERE } from './stage.mjs';

const argv = process.argv.slice(2);
const silent = argv.includes('--silent');
const other = argv.indexOf('--recording');

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
/** A number as it is spoken, 0 to 99. @param {number} n */
export const spoken = (n) => { if (!Number.isInteger(n) || n < 0 || n > 99) throw new Error(`no words for ${n}`); return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : ''); };
/** @param {string} s */
const capital = (s) => s[0].toUpperCase() + s.slice(1);

/** @param {any} script @param {import('./facts.mjs').Facts} f */
export function film(script, f) {
  const n = { tickets: f.tickets, built: f.counts.built, cases: f.bench.cases, repos: f.bench.repos, percent: Math.round((100 * f.bench.right) / f.bench.cases), usual: f.limits.usual, most: f.limits.most };
  const same = { are: f.counts.built === 1 ? 'is' : 'are', early: f.bench.early === 1 ? 'once' : f.bench.early === 2 ? 'twice' : `${spoken(f.bench.early)} times`, proof: f.proof.line };
  /** @type {Record<string, string>} */
  const words = { ...same }, digits = /** @type {Record<string, string>} */ ({ ...same });
  for (const [k, v] of Object.entries(n)) { words[k] = spoken(v); words[capital(k)] = capital(spoken(v)); digits[k] = digits[capital(k)] = String(v); }
  const fill = (/** @type {string} */ s, /** @type {Record<string, string>} */ from = words) => s.replace(/\{(\w+)\}/g, (_, k) => { if (!(k in from)) throw new Error(`no fact named {${k}}`); return from[k]; });
  const beats = script.beats.map((/** @type {any} */ b) => {
    const parts = fill(b.line).split('|'), shown = fill(b.line, digits).split('|').map((p) => p.trim());
    const line = parts.join('');
    /** The nth time a phrase is spoken, for a cue at a place in the line. @param {string} phrase @param {number} at */
    const cue = (phrase, at) => { let n = 0; for (let i = line.indexOf(phrase); i >= 0 && i <= at; i = line.indexOf(phrase, i + 1)) n += 1; const more = line.split(phrase).length > 2; return { phrase, ...(more ? { occurrence: n } : {}) }; };
    /** @type {Record<string, any>} */
    const say = {};
    let at = 0;
    parts.forEach((p, i) => { say[`c${i}`] = cue(p.trim(), at + (p.length - p.trimStart().length)); at += p.length; });
    /** @type {Record<string, any>} */
    const cues = {};
    for (const [k, v] of Object.entries(b.cues ?? {})) {
      const phrase = fill(/** @type {string} */ (v)).trim();
      const i = line.indexOf(phrase);
      if (i < 0) throw new Error(`${b.id}: "${phrase}" is not in its line`);
      cues[k] = cue(phrase, i);
    }
    const hero = b.hero ?? b.overlay;
    /** @type {any[]} */
    const moments = [];
    if (b.film) moments.push({ id: `${b.id}-cursor`, tier: 1, kind: 'hero', component: 'Cursor' });
    if (b.tag || b.note || b.jira) moments.push({ id: `${b.id}-tag`, tier: 1, kind: 'hero', component: 'Labels', props: { ...(b.tag ? { speed: true } : {}), ...(b.note ? { note: fill(b.note, digits) } : {}), ...(b.late ? { late: true } : {}), ...(b.jira ? { jira: true } : {}) } });
    if (hero) moments.push({ id: `${b.id}-hero`, tier: 1, kind: 'hero', component: hero, ...(b.cues ? { cues } : {}) });
    moments.push({ id: `${b.id}-say`, tier: 1, kind: 'hero', component: 'Captions', cues: say, props: { parts: shown } });
    // one chapter for the whole film: the kit starts a voice early at a chapter turn, and this film cuts on the words
    return { id: b.id, chapter: 'film', settleMs: b.settleMs, line, ...(b.film ? { capture: { beat: b.film } } : {}), moments };
  });
  const ids = beats.map((/** @type {any} */ b) => b.id);
  return { title: script.title, fps: 30, size: { w: 1920, h: 1080 }, voice: script.voice, breathMs: script.breathMs, maxMs: script.maxMs, style: script.style,
    music: { cues: [{ id: script.music.id, from: { beat: ids[0], edge: 'start' }, to: { beat: ids[ids.length - 1], edge: 'end' }, prompt: script.music.prompt, gainDb: script.music.gainDb }] }, beats };
}

/** When each character would be spoken, at the pace the narrator had in the last film: 62 ms a character, a pause at each stop. @param {string} line */
export function guess(line) {
  /** @type {number[]} */
  const onsets = [];
  let t = 60;
  for (let i = 0; i < line.length; i++) { onsets.push(Math.round(t)); t += /[.?]/.test(line[i]) ? 330 : line[i] === ',' ? 170 : 56; }
  return { onsets, ms: Math.round(t + 60) };
}

const script = JSON.parse(readFileSync(join(HERE, 'script.json'), 'utf8'));
try {
  const f = await gather(script, other >= 0 ? { recording: argv[other + 1] } : {});
  const out = film(script, f);
  mkdirSync(join(HERE, 'out'), { recursive: true });
  mkdirSync(join(HERE, 'audio'), { recursive: true });
  writeFileSync(join(HERE, 'film.json'), `${JSON.stringify(out, null, 1)}\n`);
  writeFileSync(join(HERE, 'out', 'facts.json'), `${JSON.stringify(f, null, 1)}\n`);
  if (silent) {
    /** @type {Record<string, any>} */
    const clips = {};
    for (const b of out.beats) {
      const g = guess(b.line), file = `audio/${b.id}.mp3`;
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(g.ms / 1000), '-b:a', '64k', join(HERE, file)]);
      clips[b.id] = { file, ms: g.ms, hash: 'silence, not a voice', onsets: g.onsets };
    }
    writeFileSync(join(HERE, 'audio', 'manifest.json'), `${JSON.stringify({ clips, music: {}, estimated: [] }, null, 1)}\n`);
  }
  const chars = out.beats.reduce((/** @type {number} */ n, /** @type {any} */ b) => n + b.line.length, 0);
  let at = 0;
  for (const b of out.beats) {
    const hold = Math.max(guess(b.line).ms, b.settleMs) + out.breathMs;
    console.log(`${String((at / 1000).toFixed(1)).padStart(6)} s  ${b.id.padEnd(11)} ${(hold / 1000).toFixed(1).padStart(5)} s  ${b.line}`);
    at += hold;
  }
  console.log(`${out.beats.length} beats, ${(at / 1000).toFixed(1)} s at the guessed pace, ${chars} characters to speak${silent ? ' (silent)' : ''}`);
} catch (e) { console.error(`build: ${/** @type {Error} */ (e).message}`); process.exitCode = 1; }
