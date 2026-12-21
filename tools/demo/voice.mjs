// @ts-check
// The voice-over: each line of a scene's voice file (<scene>.voice.json: voice, model, settings, lines with the
// output second each starts at and the second it must end by) is spoken by ElevenLabs text-to-speech, measured, sped
// up a little (at most 1.12x) when it overruns its slot, and placed at its start on one track of the cut's length.
//
//   ELEVEN_LABS_API_KEY=... node tools/demo/voice.mjs tools/demo/scenes/docs-lie.voice.json --out <dir>
//   node tools/demo/compose.mjs <capture dir> --audio <dir>/voice.m4a
//
// Lines already spoken with the same text and voice are reused from <dir>/lines (delete one to speak it again).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const file = resolve(args[0] ?? '');
const outDir = resolve(args[args.indexOf('--out') + 1] ?? '.');
const key = process.env.ELEVEN_LABS_API_KEY;
if (!key) throw new Error('set ELEVEN_LABS_API_KEY');
const spec = JSON.parse(readFileSync(file, 'utf8'));
const linesDir = join(outDir, 'lines');
mkdirSync(linesDir, { recursive: true });

/** @param {string} f */
const durationOf = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());

/** @type {{file: string, at: number, tempo: number, dur: number, slot: number}[]} */
const placed = [];
for (const [i, l] of spec.lines.entries()) {
  const h = createHash('sha256').update(`${spec.voice_id}|${spec.model_id}|${JSON.stringify(spec.settings)}|${l.text}`).digest('hex').slice(0, 10);
  const mp3 = join(linesDir, `${String(i + 1).padStart(2, '0')}-${h}.mp3`);
  if (!existsSync(mp3)) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${spec.voice_id}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ text: l.text, model_id: spec.model_id, voice_settings: spec.settings,
        previous_text: spec.lines[i - 1]?.text, next_text: spec.lines[i + 1]?.text }),
    });
    if (!r.ok) throw new Error(`line ${i + 1}: ${r.status} ${(await r.text()).slice(0, 300)}`);
    writeFileSync(mp3, Buffer.from(await r.arrayBuffer()));
  }
  const dur = durationOf(mp3);
  const slot = l.end - l.at;
  const tempo = dur > slot ? Math.min(1.12, dur / slot) : 1;
  placed.push({ file: mp3, at: l.at, tempo, dur, slot });
  process.stdout.write(`${String(i + 1).padStart(2)} ${dur.toFixed(2)}s in ${slot.toFixed(1)}s${tempo > 1 ? ` x${tempo.toFixed(3)}` : ''}${dur / tempo > slot + 0.05 ? '  OVERRUNS' : ''}\n`);
}
const inputs = placed.flatMap((p) => ['-i', p.file]);
const chains = placed.map((p, i) => `[${i}:a]${p.tempo > 1 ? `atempo=${p.tempo.toFixed(4)},` : ''}adelay=${Math.round(p.at * 1000)}:all=1[a${i}]`);
const mix = `${placed.map((_, i) => `[a${i}]`).join('')}amix=inputs=${placed.length}:normalize=0,apad=whole_dur=${spec.duration},loudnorm=I=-16:TP=-1.5:LRA=11[out]`;
const out = join(outDir, 'voice.m4a');
execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', [...chains, mix].join(';'), '-map', '[out]', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', out]);
process.stdout.write(`${out}\n`);
