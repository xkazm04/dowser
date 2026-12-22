#!/usr/bin/env node
// @ts-check
// The thumbnail, 1280x720: the run's own number over the finished map. node film/check/thumb.mjs <out.png>
import { chromium } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HERE } from './stage.mjs';

const out = process.argv[2];
if (!out) { console.error('usage: thumb.mjs <out.png>'); process.exit(2); }
const f = JSON.parse(readFileSync(join(HERE, 'out', 'facts.json'), 'utf8'));
const dir = join(HERE, 'out', 'frames', 'end'), pics = readdirSync(dir).filter((n) => n.endsWith('.jpg')).sort();
const map = readFileSync(join(dir, pics[pics.length - 1])).toString('base64'), logo = readFileSync(join(HERE, 'logo.svg'), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.setContent(`<!doctype html><style>
body{margin:0;width:1280px;height:720px;overflow:hidden;background:#0b0e24;font-family:"Segoe UI Variable Display","Segoe UI";color:#e9ecff}
.m{position:absolute;inset:0;background:url(data:image/jpeg;base64,${map}) 660px -10px/1560px auto no-repeat}
.g{position:absolute;inset:0;background:linear-gradient(90deg,#0b0e24 51%,#0b0e2400 66%)}
.t{position:absolute;left:64px;top:92px;font-weight:800;letter-spacing:-.045em;line-height:.98}
.a{font-size:88px;color:#c3c9f2}.n{color:#4be3a0;font-size:330px;line-height:.86;display:block;margin:14px 0 6px -10px}.b{font-size:104px;color:#4be3a0}
.l{position:absolute;right:52px;bottom:44px;display:flex;gap:14px;align-items:center;font-size:44px;font-weight:700;letter-spacing:-.02em;background:#0b0e24;border-radius:18px;padding:12px 26px 14px 18px}.l svg{width:54px;height:54px}
</style><div class="m"></div><div class="g"></div><div class="t"><div class="a">${f.tickets} open tickets.</div><span class="n">${f.counts.built}</span><div class="b">already done.</div></div><div class="l">${logo}Dowser for Jira</div>`);
await page.screenshot({ path: resolve(out) });
await browser.close();
