#!/usr/bin/env node
// @ts-check
// A contact sheet of pictures, for judging: node film/check/sheet.mjs <out.jpg> <columns> <picture>...
import { execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [out, cols, ...files] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'film-sheet-'));
files.forEach((f, i) => copyFileSync(f, join(dir, `${String(i).padStart(4, '0')}.jpg`)));
const w = Math.floor(1920 / Number(cols));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, '%04d.jpg'), '-vf', `scale=${w - 4}:-2,pad=${w}:ih+4:2:2:gray,tile=${cols}x${Math.ceil(files.length / Number(cols))}`, '-frames:v', '1', '-q:v', '3', resolve(out)]);
rmSync(dir, { recursive: true, force: true });
