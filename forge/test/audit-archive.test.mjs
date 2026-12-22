// @ts-check
// The archive reader (core/audit/archive.mjs) over archives built here, byte by byte: names, limits, bad input.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { openRepo, parseRepo, permalink, readArchive } from '../src/core/audit/archive.mjs';

const SHA = '6e11b9508b6a2a2cbd209e9f67b6502c7d3391d3';

/** @param {string} name @param {Buffer | string} body @param {string} [type] */
function entry(name, body, type = '0') {
  const data = Buffer.from(body);
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0);
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136); h.write('        ', 148); h.write(type, 156); h.write('ustar\0' + '00', 257);
  h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
/** @param {string} k @param {string} v */
function pax(k, v) {
  const rest = ` ${k}=${v}\n`;
  let n = Buffer.byteLength(rest);
  n += String(n + String(n).length).length;
  return `${n}${rest}`;
}
/** @param {Buffer[]} entries */
const tgz = (entries) => gzipSync(Buffer.concat([entry('pax_global_header', pax('comment', SHA), 'g'), entry('shop-main/', '', '5'), ...entries, Buffer.alloc(1024)]));
/** @param {Buffer} b @param {number} [chunk] */
const stream = (b, chunk = 700) => Readable.from((function* () { for (let i = 0; i < b.length; i += chunk) yield b.subarray(i, i + chunk); })());

test('reads text files, names every file, knows the commit', async () => {
  const long = `src/${'deep/'.repeat(30)}file.js`;
  const longer = `lib/${'x'.repeat(150)}.py`;
  const s = await readArchive(stream(tgz([
    entry('shop-main/src/a.js', 'export const a = 1;\n'),
    entry('././@PaxHeader', pax('path', `shop-main/${long}`), 'x'), entry('short', 'deep();\n'),
    entry('././@LongLink', `shop-main/${longer}\0`, 'L'), entry('short2', 'print(1)\n'),
    entry('shop-main/é.txt', 'accents: é\n'),
    entry('shop-main/link', '', '2'),
    entry('shop-main/logo.png', Buffer.from([137, 80, 78, 71, 0, 0])), entry('shop-main/data', Buffer.from([1, 0, 2])),
    entry('shop-main/package-lock.json', '{}'), entry('shop-main/node_modules/x/i.js', 'x'), entry('shop-main/dist/app.js', 'x'), entry('shop-main/app.min.js', 'x'),
    entry('shop-main/bundle.js', 'a'.repeat(6000)), entry('shop-main/big.js', 'line\n'.repeat(400)),
    entry('shop-main/empty.js', ''),
  ])), 'acme/shop', { fileBytes: 6001 });
  assert.equal(s.headSha, SHA);
  assert.deepEqual([...s.files.keys()].sort(), ['big.js', 'empty.js', long, longer, 'src/a.js', 'é.txt'].sort());
  assert.equal(s.files.get(long), 'deep();\n');
  assert.equal(s.files.get('é.txt'), 'accents: é\n');
  assert.equal(s.totalFiles, 13);
  assert.equal(s.sizes.get('logo.png'), 6);
});

test('stops at its limits', async () => {
  const noise = Buffer.from(Array.from({ length: 60_000 }, () => Math.floor(Math.random() * 256)));
  await assert.rejects(readArchive(stream(tgz([entry('shop-main/n.bin', noise)])), 'acme/shop', { archiveBytes: 20_000 }), { code: 'too-large' });
  await assert.rejects(readArchive(stream(tgz([entry('shop-main/zeros.txt', Buffer.alloc(400_000, 97))])), 'acme/shop', { unpackedBytes: 100_000 }), { code: 'too-large' }, 'a small download that unpacks to a large one');
  const three = () => stream(tgz([entry('shop-main/a.js', 'a'.repeat(60)), entry('shop-main/b.js', 'b'.repeat(60)), entry('shop-main/logo', Buffer.alloc(3000)), entry('shop-main/c.js', 'c')]));
  await assert.rejects(readArchive(three(), 'acme/shop', { textBytes: 100 }), { code: 'too-large', message: /acme\/shop is too large to check here: it holds over 1 MB of readable text/ }, 'never read in part');
  assert.equal((await readArchive(three(), 'acme/shop', { textBytes: 121 })).files.size, 3, 'a binary file does not count');
});

test('bad bytes end in a plain error', async () => {
  const good = tgz([entry('shop-main/a.js', 'x'.repeat(5000))]);
  await assert.rejects(readArchive(stream(Buffer.from('not a gzip at all')), 'acme/shop'), { code: 'unavailable' });
  await assert.rejects(readArchive(stream(good.subarray(0, good.length - 30)), 'acme/shop'), { code: 'unavailable' });
  await assert.rejects(readArchive(stream(gzipSync(Buffer.alloc(2048, 7))), 'acme/shop'), { code: 'unavailable' });
});

test('only GitHub repositories', () => {
  for (const s of ['https://github.com/acme/shop', 'https://github.com/acme/shop.git', 'http://www.github.com/acme/shop/tree/main/src?x=1#y', 'github.com/acme/shop/', 'acme/shop', '  acme/shop.git ']) assert.equal(parseRepo(s), 'acme/shop', s);
  for (const s of ['https://gitlab.com/acme/shop', 'https://github.com.evil.io/a/b', 'https://evil.io/github.com/a/b', 'https://user:pw@github.com/a/b', 'https://github.com:444/a/b', 'git@github.com:acme/shop.git',
    'acme', 'https://github.com/acme', 'acme/..', '../shop', 'a/b/c', 'acme/sh op', 'file:///etc/passwd', '', undefined, 7]) assert.throws(() => parseRepo(s), { code: 'bad-input' }, String(s));
  assert.equal(permalink('acme/shop', SHA, 'src/a b#.js', 4), `https://github.com/acme/shop/blob/${SHA}/src/a%20b%23.js#L4`);
});

test('openRepo asks codeload and maps its answers', async () => {
  /** @type {string[]} */
  const urls = [];
  const body = tgz([entry('shop-main/a.js', 'const a = 1;\n')]);
  const ok = async (/** @type {string} */ u) => { urls.push(u); return new Response(new Uint8Array(body)); };
  assert.equal((await openRepo(ok, { repo: 'acme/shop' })).files.size, 1);
  await openRepo(ok, { repo: 'https://github.com/acme/shop', ref: 'feat/x' });
  assert.deepEqual(urls, ['https://codeload.github.com/acme/shop/tar.gz/HEAD', 'https://codeload.github.com/acme/shop/tar.gz/feat/x']);
  // @forge/api's fetch may answer a Node stream, or no stream at all
  assert.equal((await openRepo(async () => ({ ok: true, status: 200, headers: new Headers(), body: stream(body) }), { repo: 'acme/shop' })).files.size, 1);
  assert.equal((await openRepo(async () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => new Uint8Array(body).buffer }), { repo: 'acme/shop' })).files.size, 1);
  await assert.rejects(openRepo(async () => new Response('', { status: 404 }), { repo: 'acme/shop' }), { code: 'not-found', message: /public repository not found/ });
  await assert.rejects(openRepo(async () => new Response('', { status: 503 }), { repo: 'acme/shop' }), { code: 'unavailable' });
  await assert.rejects(openRepo(async () => { throw new Error('secret detail'); }, { repo: 'acme/shop' }), (e) => /** @type {any} */ (e).code === 'unavailable' && !/secret/.test(/** @type {any} */ (e).message));
  await assert.rejects(openRepo(ok, { repo: 'acme/shop', ref: '../../x' }), { code: 'bad-input' });
});
