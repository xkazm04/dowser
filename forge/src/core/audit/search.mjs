// @ts-check
// The read-only tools over one repository snapshot: search, read, list, and the program's own first search for a ticket.
// Pure and synchronous. Results are short on purpose: what a tool answers is paid for again on every later turn.
import { linesOf, numbered, squash } from './text.mjs';

/** @typedef {import('../ports.mjs').RepoSnapshot} RepoSnapshot */

export const READ_MAX = 200;
const READ_DEFAULT = 80;
const READ_CHARS = 9000;
const FILES_SHOWN = 8;
const LINES_PER_FILE = 4;
const LINES_SHOWN = 24;
/** Longest line a pattern is tried on, and the time one search may take. */
const PATTERN_LINE = 300;
const SEARCH_MS = 1500;
/** The most ways a pattern may be tried at one place of a line, all its alternatives together. */
const PATTERN_WAYS = 1000;
const REPEAT = String.raw`(?:(?<!\\)[*+]|(?<!\\)\{\d+,?\d*\})`;
const ATOM = String.raw`(?:\\.|\[[^\]]*\]|[^\\[()\s])`;
/** A repeat right beside a group, or beside a character or class that is optional. The space made of `\s*` does not count. */
const REPEAT_BESIDE = new RegExp(String.raw`${REPEAT}\??(?:\(|${ATOM}\?)|(?:\)\??|${ATOM}\?)${ATOM}${REPEAT}`);

/** A snapshot with its lower-case text and line splits kept once made (four agents ask for the same files). @param {RepoSnapshot} snap */
export function repoIndex(snap) {
  /** @type {Map<string, string[]>} */
  const lines = new Map();
  /** @type {Map<string, string>} */
  const lower = new Map();
  for (const [p, t] of snap.files) lower.set(p, t.toLowerCase());
  return {
    snap, lower, paths: [...snap.files.keys()],
    /** @param {string} p */
    lines(p) {
      let l = lines.get(p);
      if (!l) { l = linesOf(/** @type {string} */ (snap.files.get(p))); lines.set(p, l); }
      return l;
    },
  };
}

/** @typedef {ReturnType<typeof repoIndex>} RepoIndex */

/** How much a path is worth reading first: product code, then config, then tests, then prose. @param {string} path */
export function pathWeight(path) {
  const p = path.toLowerCase();
  if (/(^|\/)(tests?|__tests__|spec|specs|e2e|fixtures?|testdata|mocks?|__mocks__|examples?|samples?|demo)\//.test(p) || /[._-](test|spec|stories)\.[a-z]+$|(^|\/)test_[^/]+$|_test\.[a-z]+$/.test(p)) return 0.45;
  if (/\.(md|mdx|rst|txt|adoc)$/.test(p) || /(^|\/)(docs?|changelog[^/]*|changes)(\/|$)/.test(p)) return 0.4;
  if (/\.(json|ya?ml|toml|ini|cfg|xml|csv|html?|css|scss|less)$/.test(p)) return 0.7;
  return 1;
}

/** Files that only record what changed: a change note is not the change. @param {string} path */
const isHistory = (path) => /(^|\/)(changelog|changes|history|releases?|news)([^/]*)$/i.test(path);

// -------------------------------------------------------------------------------------------------- patterns

/**
 * A line test for a query that may be a pattern, or undefined when the pattern is not one that is safe to run. JavaScript's
 * engine backtracks, and the query comes from a model that read a stranger's ticket, so only a small, bounded subset runs:
 * no back-references, look-arounds or repeated groups; `.*` splits the pattern into parts found in order, which costs one pass;
 * of any other repeat (`*`, `+`, `{n,}`, bounded to 60) an alternative holds at most one, never beside an optional or a group.
 * What is left can still multiply (optionals and alternatives in groups), so the ways to try it at one place are counted and
 * capped at PATTERN_WAYS. The line is cut at PATTERN_LINE characters, its spaces collapsed. A refused query was already
 * searched as literal text, and is then searched by its words (searchCode).
 * @param {string} query
 * @returns {((line: string) => boolean) | undefined}
 */
export function safePattern(query) {
  if (query.length > 160 || /\(\?|\\[1-9kpPuxc]|\)\s*[*+{]/.test(query)) return undefined;
  /** @type {RegExp[][]} */
  const alts = [];
  let ways = 0;
  // An escaped backslash becomes a class, so what follows it (`\\\\*`) is counted like any other repeat or group below.
  const plain = query.replace(/\[(?:\\.|[^\]\\])*\]|\\(.)/g, (m, c) => (c === '\\' ? '[\\\\]' : m));
  for (const alt of splitTop(plain)) {
    let repeated = 0;
    /** @type {RegExp[]} */
    const parts = [];
    for (const raw of alt.split(/\.[*+]\??/)) {
      if (!raw) continue;
      let part = raw.replace(/\\s[*]\??/g, ' ?').replace(/\\s\+?\??/g, ' ');
      const repeats = part.match(/(?<!\\)[*+]|(?<!\\)\{\d+,?\d*\}/g) ?? [];
      const optional = part.match(/(?<!\\)\?/g) ?? [];
      const groups = part.match(/(?<!\\)\(/g) ?? [];
      repeated += repeats.length;
      if (repeated > 1 || REPEAT_BESIDE.test(part) || optional.length > 6 || groups.length > 3 || repeats.some((r) => (r.match(/\d+/g) ?? []).some((n) => Number(n) > 60))) return undefined;
      ways += 60 ** repeats.length * 2 ** optional.length * groups.reduce((n) => n * (1 + (part.match(/(?<!\\)\|/g) ?? []).length), 1);
      if (ways > PATTERN_WAYS) return undefined;
      part = part.replace(/(?<!\\)\*\??/g, '{0,60}').replace(/(?<!\\)\+\??/g, '{1,60}').replace(/(\{\d+),\}/g, '$1,60}');
      try { parts.push(new RegExp(part, 'gi')); } catch { return undefined; }
    }
    if (parts.length) alts.push(parts);
  }
  if (!alts.length) return undefined;
  return (line) => {
    const l = squash(line.slice(0, PATTERN_LINE));
    return alts.some((parts) => {
      let at = 0;
      for (const re of parts) {
        re.lastIndex = at;
        const m = re.exec(l);
        if (!m || m[0].length === 0) return false;
        at = m.index + m[0].length;
      }
      return true;
    });
  };
}

/** Splits at the `|` outside groups, classes and escapes. @param {string} q @returns {string[]} */
function splitTop(q) {
  const out = [''];
  let depth = 0;
  let cls = false;
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (c === '\\') { out[out.length - 1] += c + (q[++i] ?? ''); continue; }
    if (cls) { if (c === ']') cls = false; } else if (c === '[') cls = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0) { out.push(''); continue; }
    out[out.length - 1] += c;
  }
  return out;
}

/** A path test for a glob (`*.ts`, with `**` for any folders), a folder or any part of a path. @param {string} pattern @returns {(path: string) => boolean} */
export function pathTest(pattern) {
  const p = pattern.trim().toLowerCase().replace(/\\/g, '/').replace(/^(\.?\/)+/, '').slice(0, 200);
  if (!p || p === '.' || p === '*' || p === '**') return () => true;
  if (!/[*?{]/.test(p)) return (path) => path.toLowerCase().includes(p);
  // Matched by hand, `*` and `**` by the greedy two-pointer rule: linear, so a pattern can never blow up.
  const wants = braces(p).map((g) => (g.includes('/') ? g : `**/${g}`));
  return (path) => { const l = path.toLowerCase(); return wants.some((g) => globMatch(g.split('/'), l.split('/'))); };
}

/** `*.{ts,js}` as its alternatives (one brace group). @param {string} g @returns {string[]} */
function braces(g) {
  const m = g.match(/^([^{]*)\{([^{}]*)\}(.*)$/);
  return m ? m[2].split(',').slice(0, 20).map((x) => m[1] + x + m[3]) : [g];
}

/** @param {string[]} g @param {string[]} p @returns {boolean} */
function globMatch(g, p) {
  let i = 0; let j = 0; let star = -1; let back = 0;
  while (j < p.length) {
    if (i < g.length && g[i] === '**') { star = i++; back = j; } else if (i < g.length && segMatch(g[i], p[j])) { i++; j++; } else if (star >= 0) { i = star + 1; j = ++back; } else return false;
  }
  while (i < g.length && g[i] === '**') i++;
  return i === g.length;
}

/** @param {string} g @param {string} s @returns {boolean} */
function segMatch(g, s) {
  let i = 0; let j = 0; let star = -1; let back = 0;
  while (j < s.length) {
    if (i < g.length && g[i] === '*') { star = i++; back = j; } else if (i < g.length && (g[i] === '?' || g[i] === s[j])) { i++; j++; } else if (star >= 0) { i = star + 1; j = ++back; } else return false;
  }
  while (i < g.length && g[i] === '*') i++;
  return i === g.length;
}

// ---------------------------------------------------------------------------------------------------- tools

/**
 * @typedef {{path: string, lines: number[]}} FileHits  1-based line numbers, in order
 * @typedef {{path: string, line: number}} Place
 * @typedef {{hits: number, paths: string[], text: string, lines: Place[]}} SearchResult  `hits` = matching lines, `lines` = those in `text`
 */

/** @param {RepoIndex} ix @param {(path: string) => boolean} inPath @param {(path: string) => number[]} linesIn @returns {FileHits[]} */
function scan(ix, inPath, linesIn) {
  /** @type {FileHits[]} */
  const out = [];
  const until = Date.now() + SEARCH_MS;
  for (const path of ix.paths) {
    if (!inPath(path)) continue;
    const lines = linesIn(path);
    if (lines.length) out.push({ path, lines });
    if (Date.now() > until) break;
  }
  return out;
}

/** Files by worth: product code first, then more matches, then a path that names the query. @param {FileHits[]} found @param {string[]} words */
function rank(found, words) {
  const score = (/** @type {FileHits} */ f) => {
    const p = f.path.toLowerCase();
    return pathWeight(f.path) * (1 + Math.log2(1 + f.lines.length)) + (words.some((w) => w.length > 2 && p.includes(w)) ? 1.5 : 0) - (isHistory(f.path) ? 1 : 0);
  };
  return found.map((f) => ({ f, s: score(f) })).sort((a, b) => b.s - a.s || (a.f.path < b.f.path ? -1 : 1)).map((x) => x.f);
}

/** @param {RepoIndex} ix @param {FileHits[]} ranked @param {string} [note] @returns {SearchResult} */
function shown(ix, ranked, note) {
  const hits = ranked.reduce((n, f) => n + f.lines.length, 0);
  const out = note ? [note] : [];
  /** @type {Place[]} */
  const lines = [];
  let left = LINES_SHOWN;
  const top = ranked.slice(0, FILES_SHOWN);
  for (const f of top) {
    if (left <= 0) break;
    const take = f.lines.slice(0, Math.min(LINES_PER_FILE, left));
    left -= take.length;
    out.push(`${f.path}${f.lines.length > take.length ? ` (${f.lines.length} matches)` : ''}`);
    for (const n of take) { lines.push({ path: f.path, line: n }); out.push(numbered(n, ix.lines(f.path)[n - 1].trimEnd())); }
  }
  const rest = ranked.slice(FILES_SHOWN);
  if (rest.length) out.push(`and ${rest.length} more files: ${rest.slice(0, 10).map((f) => f.path).join(', ')}${rest.length > 10 ? ', ...' : ''}`);
  return { hits, paths: top.map((f) => f.path), text: out.join('\n'), lines };
}

/**
 * `search_code`: the text as written, any case; else as a simple pattern; else the lines that hold every word of it.
 * @param {RepoIndex} ix @param {{query?: unknown, path?: unknown}} a
 * @returns {SearchResult}
 */
export function searchCode(ix, a) {
  const query = typeof a.query === 'string' ? a.query.trim().slice(0, 300) : '';
  if (query.length < 2) return { hits: 0, paths: [], lines: [], text: 'Give a query of at least 2 characters.' };
  const inPath = typeof a.path === 'string' && a.path.trim() ? pathTest(a.path) : () => true;
  const needle = query.toLowerCase();
  const words = needle.split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 1);
  /** @param {(line: string) => boolean} test @param {string} path */
  const matching = (test, path) => {
    /** @type {number[]} */
    const out = [];
    for (const [i, l] of ix.lines(path).entries()) if (test(l)) out.push(i + 1);
    return out;
  };
  const text = (/** @type {string} */ p) => /** @type {string} */ (ix.lower.get(p));
  let found = scan(ix, inPath, (p) => (text(p).includes(needle) ? matching((l) => l.toLowerCase().includes(needle), p) : []));
  let note;
  if (!found.length && /[\\|.*+?[({^$]/.test(query)) {
    const test = safePattern(query);
    if (test) {
      const until = Date.now() + SEARCH_MS;
      found = scan(ix, inPath, (p) => (Date.now() > until ? [] : matching((l) => Date.now() <= until && test(l), p)));
    } else note = 'That pattern is too complex to run here, so its words were searched instead.';
  }
  if (!found.length && words.length > 1) {
    found = scan(ix, inPath, (p) => (words.every((w) => text(p).includes(w)) ? matching((l) => { const s = l.toLowerCase(); return words.every((w) => s.includes(w)); }, p) : []));
    if (found.length) note = 'No line holds that text as written; these lines hold all of its words:';
    else {
      const files = rank(scan(ix, inPath, (p) => (words.every((w) => text(p).includes(w)) ? [1] : [])), words);
      if (files.length) return { hits: 0, paths: files.slice(0, FILES_SHOWN).map((f) => f.path), lines: [], text: `No line holds that. Files that hold all of its words somewhere: ${files.slice(0, 12).map((f) => f.path).join(', ')}` };
    }
  }
  if (!found.length) return { hits: 0, paths: [], lines: [], text: `Nothing found for that${typeof a.path === 'string' && a.path.trim() ? ' in that path' : ''}. Try another word the code might use.` };
  return shown(ix, rank(found, words), note);
}

/**
 * The file a path names: itself, or the one file that ends with it.
 * @param {RepoIndex} ix @param {unknown} raw @returns {string | undefined}
 */
export function resolvePath(ix, raw) {
  if (typeof raw !== 'string') return undefined;
  const p = raw.trim().replace(/\\/g, '/').replace(/^(\.?\/)+/, '');
  if (!p) return undefined;
  if (ix.snap.files.has(p)) return p;
  const ends = ix.paths.filter((x) => x.endsWith(`/${p}`));
  return ends.length === 1 ? ends[0] : undefined;
}

/**
 * `read_file`: numbered lines, at most READ_MAX.
 * @param {RepoIndex} ix @param {{path?: unknown, from?: unknown, to?: unknown}} a
 * @returns {{text: string, path?: string, from?: number, to?: number}}  without `path`, nothing was read
 */
export function readFile(ix, a) {
  const path = resolvePath(ix, a.path);
  if (!path) {
    const name = String(a.path ?? '').trim();
    const size = ix.snap.sizes.get(name.replace(/^(\.?\/)+/, ''));
    if (size !== undefined) return { text: `${name} exists but is not readable text here (binary, generated or too large).` };
    const base = name.split('/').pop()?.toLowerCase() ?? '';
    const like = base ? ix.paths.filter((p) => p.toLowerCase().includes(base)).slice(0, 5) : [];
    return { text: `There is no file ${name.slice(0, 200)}.${like.length ? ` Close names: ${like.join(', ')}` : ''}` };
  }
  const lines = ix.lines(path);
  const n = Number(a.from);
  const from = Number.isInteger(n) && n > 0 ? Math.min(n, lines.length) : 1;
  const m = Number(a.to);
  let to = Math.min(Number.isInteger(m) && m >= from ? m : from + READ_DEFAULT - 1, from + READ_MAX - 1, lines.length);
  /** @type {string[]} */
  const out = [];
  let chars = 0;
  for (let i = from; i <= to; i++) {
    const l = numbered(i, lines[i - 1].trimEnd());
    chars += l.length + 1;
    if (chars > READ_CHARS && out.length) { to = i - 1; break; }
    out.push(l);
  }
  return { text: `${path}, lines ${from} to ${to} of ${lines.length}\n${out.join('\n')}`, path, from, to };
}

/** `list_files`: paths by glob, folder or part of a name. @param {RepoIndex} ix @param {{pattern?: unknown}} a @returns {string} */
export function listFiles(ix, a) {
  const pattern = typeof a.pattern === 'string' ? a.pattern : '';
  const test = pathTest(pattern);
  const found = ix.paths.filter(test);
  if (!found.length) return 'No file matches. Try a part of a name, or a folder.';
  if (found.length <= 60) return found.join('\n');
  /** @type {Map<string, number>} */
  const dirs = new Map();
  for (const p of found) { const d = p.split('/').slice(0, -1).slice(0, 3).join('/') || '.'; dirs.set(d, (dirs.get(d) ?? 0) + 1); }
  const top = [...dirs].sort((x, y) => y[1] - x[1]).slice(0, 30);
  return `${found.length} files match. By folder:\n${top.map(([d, n]) => `${d}/ ${n}`).join('\n')}\nGive a narrower pattern to see names.`;
}

/** The repository's shape in a few words: its folders and how many files each holds. @param {RepoIndex} ix */
export function overview(ix) {
  /** @type {Map<string, number>} */
  const dirs = new Map();
  for (const p of ix.paths) {
    const parts = p.split('/');
    const d = parts.length === 1 ? '(root)' : parts.slice(0, parts.length > 3 ? 2 : 1).join('/');
    dirs.set(d, (dirs.get(d) ?? 0) + 1);
  }
  return [...dirs].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([d, n]) => `${d} (${n})`).join(', ');
}

// ------------------------------------------------------------------------------------------------- first search

const STOP = new Set(('the and for with that this from have has had not but are was were will would should could can cannot when where which while what who why how into onto over under '
  + 'about after before again also any all each every some more most less least very just only than then them they their there here our your you its his her out off per via '
  + 'add adds added adding make makes made use uses used using get gets set sets new old want wants need needs needed like please able support allow allows let lets show shows '
  + 'issue issues ticket tickets bug bugs feature request user users app application currently instead still does doesn don didn isn won work works working way via see being been '
  + 'expected actual behavior behaviour steps reproduce description summary version latest following example examples https http www com github one two first last same other '
  + 'time times thing things problem error errors fix fixed fixes change changes changed update updates updated value values code file files name names data type types').split(' '));

/**
 * The ticket's own search terms, best first: names written as code or as identifiers, then uncommon words; the title counts more.
 * @param {{title: string, body?: string}} t @returns {{term: string, weight: number}[]}
 */
export function keyTerms(t) {
  /** @type {Map<string, number>} */
  const out = new Map();
  /** @param {string} term @param {number} w */
  const add = (term, w) => {
    const k = term.toLowerCase();
    if (k.length < 3 || k.length > 60 || STOP.has(k) || /^\d+$/.test(k)) return;
    out.set(k, Math.max(out.get(k) ?? 0, w));
  };
  for (const [text, base] of /** @type {[string, number][]} */ ([[t.title, 2], [(t.body ?? '').slice(0, 2500), 1]])) {
    for (const m of text.matchAll(/`([^`\n]{3,60})`/g)) { add(m[1].trim(), base * 2); for (const w of m[1].split(/[^A-Za-z0-9_-]+/)) add(w, base * 1.6); }
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9]*(?:[_-][A-Za-z0-9]+)+|[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+/g)) add(m[0], base * 1.6);
    for (const m of text.matchAll(/[\p{L}][\p{L}\p{N}]{2,}/gu)) {
      add(m[0], base);
      // "exports", "exporting" also find "export": the stem is searched as part of a word
      const stem = m[0].toLowerCase().replace(/(ing|ers|er|ed|es|s)$/, '');
      if (stem.length >= 4 && stem !== m[0].toLowerCase()) add(stem, base * 0.8);
    }
  }
  return [...out].map(([term, weight]) => ({ term, weight })).sort((a, b) => b.weight - a.weight).slice(0, 24);
}

/**
 * The program's search before the model's first turn: the files where the ticket's rarest terms meet, with their best lines.
 * @param {RepoIndex} ix @param {{title: string, body?: string}} ticket
 * @returns {SearchResult & {query: string}}
 */
export function firstLook(ix, ticket) {
  const total = ix.paths.length || 1;
  /** @type {{term: string, idf: number, files: Set<string>}[]} */
  const terms = [];
  for (const { term, weight } of keyTerms(ticket)) {
    const files = new Set(ix.paths.filter((p) => p.toLowerCase().includes(term) || /** @type {string} */ (ix.lower.get(p)).includes(term)));
    if (!files.size || files.size > Math.max(30, total * 0.4)) continue;
    terms.push({ term, idf: weight * Math.log2(1 + total / files.size), files });
  }
  terms.sort((a, b) => b.idf - a.idf);
  const best = terms.slice(0, 10);
  const query = best.slice(0, 5).map((t) => t.term).join(' ');
  if (!best.length) return { query: squash(ticket.title).slice(0, 80), hits: 0, paths: [], lines: [], text: 'The first search found none of the ticket’s words in the code.' };
  /** @type {Map<string, number>} */
  const score = new Map();
  for (const t of best) for (const p of t.files) score.set(p, (score.get(p) ?? 0) + t.idf * (p.toLowerCase().includes(t.term) ? 1.6 : 1));
  const ranked = [...score].map(([p, s]) => ({ p, s: s * pathWeight(p) * (isHistory(p) ? 0.3 : 1) })).sort((a, b) => b.s - a.s || (a.p < b.p ? -1 : 1)).slice(0, 6);
  const out = [];
  /** @type {Place[]} */
  const places = [];
  let hits = 0;
  for (const { p } of ranked) {
    const lines = ix.lines(p).map((l, i) => {
      const low = l.toLowerCase();
      return { n: i + 1, l, s: best.reduce((x, t) => x + (low.includes(t.term) ? t.idf : 0), 0) };
    }).filter((x) => x.s > 0);
    hits += lines.length;
    out.push(`${p} (${ix.lines(p).length} lines)`);
    for (const x of lines.sort((a, b) => b.s - a.s || a.n - b.n).slice(0, 3).sort((a, b) => a.n - b.n)) { places.push({ path: p, line: x.n }); out.push(numbered(x.n, x.l.trimEnd())); }
  }
  return { query, hits, paths: ranked.map((r) => r.p), text: out.join('\n'), lines: places };
}
