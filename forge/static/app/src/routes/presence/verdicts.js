// What a verdict looks and reads like on the Jira surfaces, and the small pure helpers they share. One entry carries the
// word, the shape and the colour slot together, so colour never carries the meaning alone. Colours are field.css
// (`--dv-*`), picked by `data-verdict`.

/** @typedef {import('../../../../../src/core/audit/types.mjs').Verdict} Verdict */

/** Display order, then the word a person reads, a short plural for counts, and the glyph (a 16-unit path, stroked). */
export const VERDICT_ORDER = /** @type {const} */ (['built', 'contradicted', 'real', 'unclear']);
/** @type {Record<Verdict, {word: string, count: string, glyph: string}>} */
export const VERDICT = {
  built: { word: 'Already done', count: 'already done', glyph: 'M3.8 8.4 L6.8 11.3 L12.2 5' },
  contradicted: { word: "Doesn't match the code", count: "don't match the code", glyph: 'M4 6.2 H12 M4 9.8 H12 M10.4 3.4 L5.6 12.6' },
  real: { word: 'Still real', count: 'still real', glyph: 'M8 4.4 A3.6 3.6 0 1 0 8 11.6 A3.6 3.6 0 1 0 8 4.4' },
  unclear: { word: "Can't tell", count: "can't tell", glyph: 'M5.8 6.2 A2.2 2.2 0 1 1 8 8.5 V9.4 M8 12.2 V12.4' },
};
/** A word this build does not know reads as "Can't tell": never as something finished. @param {unknown} v @returns {Verdict} */
export const verdictOf = (v) => (typeof v === 'string' && Object.hasOwn(VERDICT, v) ? /** @type {Verdict} */ (v) : 'unclear');

/** `https://github.com/acme/shop.git` -> `acme/shop`; anything else comes back without its scheme. @param {string | undefined} url */
export const repoName = (url) => (url ?? '').replace(/^https?:\/\/(www\.)?(github\.com\/)?/i, '').replace(/(\.git)?\/*$/, '');

/**
 * The quoted lines on GitHub, at the commit that was read when it is known.
 * @param {string | undefined} repoUrl @param {string | undefined} sha @param {{path: string, line: number, text: string}} q
 */
export function codeUrl(repoUrl, sha, q) {
  if (!repoUrl || !/^https:\/\/(www\.)?github\.com\/[^/]+\/[^/]+/i.test(repoUrl)) return undefined;
  const last = q.line + q.text.replace(/\n+$/, '').split('\n').length - 1;
  const path = q.path.split('/').map(encodeURIComponent).join('/');
  return `${repoUrl.replace(/(\.git)?\/*$/, '')}/blob/${encodeURIComponent(sha ?? 'HEAD')}/${path}#L${q.line}${last > q.line ? `-L${last}` : ''}`;
}

/** A quote as numbered lines, without the indentation all its lines share. @param {{line: number, text: string}} q */
export function quoteLines(q) {
  const lines = q.text.replace(/\t/g, '  ').replace(/\n+$/, '').split('\n');
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => (l.match(/^ */) ?? [''])[0].length));
  return lines.map((text, i) => ({ n: q.line + i, text: text.slice(Number.isFinite(pad) ? pad : 0) }));
}

/**
 * The gadget's one sentence. The most useful true thing first: built, then contradicted, then the good news.
 * @param {{built: number, contradicted: number, real: number, unclear: number}} c @param {number} total
 * @returns {{n?: number, of: string, tone: Verdict}}
 */
export function headline(c, total) {
  const of = `of ${total} ${total === 1 ? 'ticket' : 'tickets'}`;
  if (c.built) return { n: c.built, of: `${of} ${c.built === 1 ? 'is' : 'are'} already done`, tone: 'built' };
  if (c.contradicted) return { n: c.contradicted, of: `${of} ${c.contradicted === 1 ? "doesn't" : "don't"} match the code`, tone: 'contradicted' };
  if (c.real) return { n: c.real, of: `${of} ${c.real === 1 ? 'is' : 'are'} still real`, tone: 'real' };
  return { of: 'The code did not settle any of these tickets', tone: 'unclear' };
}

/**
 * A Jira description (Atlassian document format) as plain blocks: enough to read what the ticket asks.
 * @param {any} doc @returns {{kind: 'text' | 'item' | 'head' | 'code', text: string}[]}
 */
export function adfBlocks(doc) {
  /** @type {{kind: 'text' | 'item' | 'head' | 'code', text: string}[]} */
  const out = [];
  /** @param {any} n @returns {string} */
  const text = (n) => {
    if (n?.type === 'text') return String(n.text ?? '');
    if (n?.type === 'hardBreak') return '\n';
    if (n?.type === 'mention' || n?.type === 'emoji' || n?.type === 'status') return String(n.attrs?.text ?? '');
    if (n?.type === 'inlineCard') return String(n.attrs?.url ?? '');
    return (n?.content ?? []).map(text).join('');
  };
  /** @param {any} n @param {boolean} item */
  const walk = (n, item) => {
    const leaf = { paragraph: item ? 'item' : 'text', heading: 'head', codeBlock: 'code', taskItem: 'item' }[/** @type {string} */ (n?.type)];
    if (leaf) {
      const t = text(n).trim();
      if (t) out.push({ kind: /** @type {'text' | 'item' | 'head' | 'code'} */ (leaf), text: t });
      return;
    }
    for (const c of n?.content ?? []) walk(c, item || n.type === 'listItem');
  };
  walk(doc, false);
  return out;
}
