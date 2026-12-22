// @ts-check
// A public GitHub repository at one commit, read from its source archive: one download, no API limit, nothing written to
// disk. Forge-free: the caller passes `fetch` (adapters/audit.mjs, the local stack and the bench share this reader).
//
// The archive is untrusted bytes: it is streamed (never held whole), the download and the unpacked size are capped, only
// text files are kept, and a path is only ever a key in a Map.
import { PassThrough, Readable, Transform, pipeline } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { AppError, errTag } from '../util.mjs';
import { checkError } from './errors.mjs';
import { LIMITS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').RepoSnapshot} RepoSnapshot
 * @typedef {{archiveBytes?: number, unpackedBytes?: number, textBytes?: number, fileBytes?: number, entries?: number, timeoutMs?: number}} ArchiveLimits
 * @typedef {(url: string, init?: any) => Promise<any>} FetchLike  global fetch, or @forge/api's
 */

export const ARCHIVE_HOST = 'https://codeload.github.com';
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

/**
 * `owner/name` from what a person types: `https://github.com/o/n[.git][/...]`, `github.com/o/n` or `o/n`. Any other host is refused.
 * @param {unknown} input
 * @returns {string}
 */
export function parseRepo(input) {
  const bad = () => checkError('bad-input', 'Give a public GitHub repository, such as https://github.com/owner/name');
  if (typeof input !== 'string') throw bad();
  let s = input.trim();
  if (s.length === 0 || s.length > 500) throw bad();
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    /** @type {URL} */
    let u;
    try { u = new URL(s); } catch { throw bad(); }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !/^(www\.)?github\.com$/i.test(u.hostname) || u.port || u.username || u.password) throw bad();
    s = u.pathname;
  } else if (/^(www\.)?github\.com\//i.test(s)) {
    s = s.replace(/^[^/]+/, '').replace(/[?#].*$/, '');
  } else if (s.split('/').length !== 2) {
    throw bad();
  }
  const [owner, rawName] = s.replace(/^\/+/, '').split('/');
  const name = (rawName ?? '').replace(/\.git$/i, '');
  if (!OWNER_RE.test(owner ?? '') || !NAME_RE.test(name) || name === '.' || name === '..') throw bad();
  return `${owner}/${name}`;
}

/** The repository's page. @param {string} repo owner/name */
export const repoUrlOf = (repo) => `https://github.com/${repo}`;

/** One line of one file at the commit that was read. @param {string} repo @param {string} sha @param {string} path @param {number} line */
export const permalink = (repo, sha, path, line) => `${repoUrlOf(repo)}/blob/${encodeURIComponent(sha)}/${path.split('/').map(encodeURIComponent).join('/')}#L${line}`;

// ---------------------------------------------------------------------------------------------- what is kept

const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'jspm_packages', 'vendor', 'third_party', 'third-party', 'dist', '.git', '.next', '.nuxt', '.yarn',
  'coverage', '__pycache__', 'site-packages', 'pods', '__snapshots__']);
const BINARY_EXT = new Set(('png jpg jpeg gif webp avif bmp ico icns tif tiff psd ai eps svg pdf zip gz tgz bz2 xz zst 7z rar jar war ear class dll exe so dylib a o obj lib '
  + 'bin dat db sqlite sqlite3 wasm woff woff2 ttf otf eot mp3 mp4 m4a wav ogg flac webm mov avi mkv glb gltf fbx blend pyc pyo whl nupkg doc docx xls xlsx ppt pptx '
  + 'parquet npy npz pkl onnx pt h5 keystore jks p12 pfx der crt snap map lock').split(' '));
const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'go.sum', 'packages.lock.json', 'project.assets.json', 'gradle.lockfile', 'bun.lockb']);
const MINIFIED_RE = /[.-]min\.(js|mjs|cjs|css)$|\.bundle\.(js|css)$/i;

/** Whether a file's name says it is text a person wrote. @param {string} path */
export function readablePath(path) {
  const parts = path.split('/');
  const base = /** @type {string} */ (parts.pop()).toLowerCase();
  if (parts.some((p) => SKIP_DIRS.has(p.toLowerCase()))) return false;
  if (LOCKFILES.has(base) || MINIFIED_RE.test(base)) return false;
  const dot = base.lastIndexOf('.');
  return dot <= 0 || !BINARY_EXT.has(base.slice(dot + 1));
}

/** The text of a file, or undefined when its bytes are not text or are machine-packed. @param {Buffer} buf @returns {string | undefined} */
function textOf(buf) {
  if (buf.subarray(0, 8000).includes(0)) return undefined;
  const t = buf.toString('utf8');
  // Minified code under an ordinary name: a few enormous lines nobody could quote.
  if (t.length > 5000) {
    const head = t.slice(0, 50_000);
    if (head.length / (head.split('\n').length || 1) > 500) return undefined;
  }
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

// ---------------------------------------------------------------------------------------------------- tar

/** Pulls exact byte counts out of a stream of chunks. */
class Bytes {
  /** @param {AsyncIterable<Buffer>} source */
  constructor(source) {
    this.it = source[Symbol.asyncIterator]();
    /** @type {Buffer} */
    this.buf = Buffer.alloc(0);
  }

  /** @returns {Promise<boolean>} false at the end */
  async fill() {
    const r = await this.it.next();
    if (r.done) return false;
    this.buf = this.buf.length ? Buffer.concat([this.buf, r.value]) : r.value;
    return true;
  }

  /** The next `n` bytes, or undefined when the stream ends first. @param {number} n @returns {Promise<Buffer | undefined>} */
  async take(n) {
    if (this.buf.length < n) {
      const parts = [this.buf];
      let have = this.buf.length;
      while (have < n) {
        const r = await this.it.next();
        if (r.done) return undefined;
        parts.push(r.value);
        have += r.value.length;
      }
      this.buf = Buffer.concat(parts, have);
    }
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }

  /** @param {number} n @returns {Promise<boolean>} false when the stream ends first */
  async skip(n) {
    let left = n;
    while (left > this.buf.length) {
      left -= this.buf.length;
      this.buf = Buffer.alloc(0);
      if (!(await this.fill())) return false;
    }
    this.buf = this.buf.subarray(left);
    return true;
  }
}

/** @param {Buffer} b */
const cstr = (b) => { const z = b.indexOf(0); return b.toString('utf8', 0, z < 0 ? b.length : z); };

/** A tar number: octal text, or base-256 when the top bit is set (sizes over 8 GB). @param {Buffer} b */
function tarNumber(b) {
  if (b[0] & 0x80) {
    let n = b[0] & 0x7f;
    for (const x of b.subarray(1)) n = n * 256 + x;
    return n;
  }
  const s = cstr(b).trim();
  return s ? Number.parseInt(s, 8) : 0;
}

/** pax records: `<len> <key>=<value>\n`, the length in bytes. @param {Buffer} b @returns {Record<string, string>} */
function paxRecords(b) {
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 0; i < b.length;) {
    const sp = b.indexOf(0x20, i);
    const len = sp < 0 ? NaN : Number.parseInt(b.toString('latin1', i, sp), 10);
    if (!Number.isInteger(len) || len <= sp - i || i + len > b.length) break;
    const rec = b.toString('utf8', sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

/** The header block's checksum field matches its bytes. @param {Buffer} h */
function checksumOk(h) {
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
  return sum === tarNumber(h.subarray(148, 156));
}

const META_MAX = 1024 * 1024;

/**
 * The entries of a tar stream: every file with its path and size; `read()` answers its bytes and must be called (or not)
 * before the next entry. `comment` = the pax global header's comment (git archive: the commit).
 * @param {AsyncIterable<Buffer>} source
 * @returns {AsyncGenerator<{path: string, size: number, comment?: string, read: () => Promise<Buffer>}>}
 */
export async function* tarEntries(source) {
  const bytes = new Bytes(source);
  const cut = () => checkError('unavailable', 'GitHub’s archive ended early; try again');
  /** @type {string | undefined} */
  let comment;
  /** @type {string | undefined} */
  let longName;
  /** @type {Record<string, string>} */
  let pax = {};
  for (;;) {
    const h = await bytes.take(512);
    if (!h) throw cut();
    if (h.every((x) => x === 0)) return; // the end-of-archive marker
    if (!checksumOk(h)) throw checkError('unavailable', 'GitHub’s archive could not be read; try again');
    const type = String.fromCharCode(h[156] || 0x30);
    const headerSize = tarNumber(h.subarray(124, 136));
    const size = type !== 'g' && type !== 'x' && pax.size !== undefined ? Number(pax.size) : headerSize;
    if (!Number.isSafeInteger(size) || size < 0) throw checkError('unavailable', 'GitHub’s archive could not be read; try again');
    const pad = (512 - (size % 512)) % 512;
    if (type === 'g' || type === 'x' || type === 'L' || type === 'K') {
      if (size > META_MAX) throw checkError('unavailable', 'GitHub’s archive could not be read; try again');
      const meta = await bytes.take(size);
      if (!meta || !(await bytes.skip(pad))) throw cut();
      if (type === 'g') comment = paxRecords(meta).comment ?? comment;
      else if (type === 'x') pax = paxRecords(meta);
      else if (type === 'L') longName = cstr(meta);
      continue;
    }
    const prefix = h.toString('latin1', 257, 262) === 'ustar' ? cstr(h.subarray(345, 500)) : '';
    const name = cstr(h.subarray(0, 100));
    const path = pax.path ?? longName ?? (prefix ? `${prefix}/${name}` : name);
    pax = {};
    longName = undefined;
    let left = size;
    if (type === '0' || type === '7') {
      yield {
        path, size, ...(comment ? { comment } : {}),
        async read() {
          const b = await bytes.take(size);
          if (!b) throw cut();
          left = 0;
          return b;
        },
      };
    }
    if (!(await bytes.skip(left + pad))) throw cut();
  }
}

// ----------------------------------------------------------------------------------------------- snapshot

/** Fails the stream once more than `max` bytes went through. @param {number} max @param {() => Error} err */
function capped(max, err) {
  let n = 0;
  return new Transform({
    transform(chunk, _enc, done) {
      n += chunk.length;
      if (n > max) done(err()); else done(null, chunk);
    },
  });
}

/**
 * A repository's text files from its `.tar.gz` bytes. Throws `too-large` past a limit, `unavailable` for bytes that are no archive.
 * @param {Readable} source
 * @param {string} repo owner/name
 * @param {ArchiveLimits & {ref?: string}} [o]
 * @returns {Promise<RepoSnapshot>}
 */
export async function readArchive(source, repo, o = {}) {
  const archiveBytes = o.archiveBytes ?? LIMITS.archiveBytes;
  const textBytes = o.textBytes ?? LIMITS.textBytes;
  const fileBytes = o.fileBytes ?? LIMITS.fileBytes;
  const mb = (/** @type {number} */ n) => Math.max(1, Math.round(n / 1024 / 1024));
  const tooLarge = () => checkError('too-large', `${repo} is too large to check here: its archive is over ${mb(archiveBytes)} MB`);
  const out = new PassThrough({ highWaterMark: 1024 * 1024 });
  const timer = setTimeout(() => source.destroy(checkError('unavailable', `GitHub took too long to send ${repo}; try again`)), o.timeoutMs ?? 120_000);
  // `pipeline` carries a failure of any step to `out`, and tears every step down when the loop below leaves early.
  pipeline(source, capped(archiveBytes, tooLarge), createGunzip(), capped(o.unpackedBytes ?? archiveBytes * 10, tooLarge), out, () => {});
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Map<string, number>} */
  const sizes = new Map();
  let kept = 0;
  /** @type {string | undefined} */
  let headSha;
  try {
    for await (const e of tarEntries(out)) {
      headSha ??= e.comment;
      const path = e.path.slice(e.path.indexOf('/') + 1); // the archive's root folder, <name>-<ref>/
      if (!path) continue;
      sizes.set(path, e.size);
      if (sizes.size > (o.entries ?? 200_000)) throw tooLarge();
      if (e.size > fileBytes || !readablePath(path)) continue;
      const text = textOf(await e.read());
      if (text === undefined) continue;
      kept += e.size;
      // Not read in part: an answer about code nobody was shown would look like any other.
      if (kept > textBytes) throw checkError('too-large', `${repo} is too large to check here: it holds over ${mb(textBytes)} MB of readable text`);
      files.set(path, text);
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw checkError('unavailable', `The archive of ${repo} could not be read (${errTag(e)}); try again`);
  } finally {
    clearTimeout(timer);
    source.destroy();
    out.destroy();
  }
  const sha = headSha && /^[0-9a-f]{7,64}$/.test(headSha) ? headSha : /^[0-9a-f]{40}$/.test(o.ref ?? '') ? o.ref : undefined;
  if (!sha) throw checkError('unavailable', `The archive of ${repo} does not name its commit, so no quote could be linked; try again`);
  return { repo, headSha: sha, files, sizes, totalFiles: sizes.size };
}

/** A response's body as a Node stream, whichever fetch made it. @param {any} res @returns {Promise<Readable>} */
async function bodyStream(res) {
  const b = res.body;
  if (b && typeof b.getReader === 'function') return Readable.fromWeb(b);
  if (b && typeof b.pipe === 'function') return /** @type {Readable} */ (b);
  return Readable.from([Buffer.from(await res.arrayBuffer())]);
}

/**
 * Downloads and reads a public repository (the Repo port's `open`). Throws AppError `not-found`, `too-large`, `bad-input` or `unavailable`.
 * @param {FetchLike} fetch
 * @param {{repo: string, ref?: string} & ArchiveLimits} r  `repo` as `owner/name` or a GitHub URL
 * @returns {Promise<RepoSnapshot>}
 */
export async function openRepo(fetch, r) {
  const repo = parseRepo(r.repo);
  const ref = r.ref ?? 'HEAD';
  if (!REF_RE.test(ref) || ref.includes('..')) throw checkError('bad-input', `${ref} is not a branch, tag or commit`);
  /** @type {any} */
  let res;
  try { res = await fetch(`${ARCHIVE_HOST}/${repo}/tar.gz/${ref.split('/').map(encodeURIComponent).join('/')}`, { method: 'GET', redirect: 'follow' }); } catch (e) {
    throw checkError('unavailable', `GitHub did not answer (${errTag(e)}); try again`);
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch { /* nothing to free */ }
    if (res.status === 404) throw checkError('not-found', `${repo}: public repository not found. Check the spelling; private repositories cannot be checked here`);
    throw checkError('unavailable', `GitHub answered ${res.status} for ${repo}; try again in a minute`);
  }
  const { archiveBytes = LIMITS.archiveBytes } = r;
  if (Number(res.headers?.get?.('content-length')) > archiveBytes) {
    try { await res.body?.cancel?.(); } catch { /* nothing to free */ }
    throw checkError('too-large', `${repo} is too large to check here: its archive is over ${Math.round(archiveBytes / 1024 / 1024)} MB`);
  }
  return readArchive(await bodyStream(res), repo, { ...r, ref });
}
