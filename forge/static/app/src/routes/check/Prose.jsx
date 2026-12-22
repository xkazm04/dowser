// @ts-check
// A ticket's own words. Tickets are written in Markdown, or in something close to it: paragraphs, lists, headings, `code`
// and fences are shown as such, everything else as plain text. A long ticket starts with its opening and unfolds.
import React, { useId, useMemo, useState } from 'react';

/** How much of a long ticket shows at first, in characters. */
const OPENING = 520;

/** @typedef {{kind: 'p' | 'h' | 'ul' | 'ol' | 'code', text: string}} Block */

/** @param {string} body @returns {Block[]} */
export function blocksOf(body) {
  /** @type {Block[]} */
  const out = [];
  // a fence keeps its blank lines, so it is taken out before the paragraphs are split
  body.replace(/\r\n?/g, '\n').split(/^```.*\n([\s\S]*?)(?:^```\s*$|$(?![\s\S]))/m).forEach((part, i) => {
    if (i % 2) { if (part.trim()) out.push({ kind: 'code', text: part.replace(/\s+$/, '') }); return; }
    for (const chunk of part.split(/\n\s*\n/)) {
      /** @type {Block | undefined} */
      let open;
      for (const line of chunk.split('\n')) {
        const item = /^\s*(?:([-*+])|\d+[.)])\s+(.*)$/.exec(line);
        const head = /^\s*#{1,6}\s+(.*)$/.exec(line);
        const kind = head ? 'h' : item ? (item[1] ? 'ul' : 'ol') : open && open.kind !== 'h' ? open.kind : 'p';
        const text = head ? head[1] : item ? item[2] : line.trim();
        if (!text) continue;
        if (open && open.kind === kind && kind !== 'h') open.text += item ? `\n${text}` : ` ${text}`;
        else { open = { kind, text }; out.push(open); }
      }
    }
  });
  return out;
}

/** The first blocks that fit; a first block that does not is cut at a word. @param {Block[]} all @returns {Block[]} */
export function openingOf(all) {
  /** @type {Block[]} */
  const out = [];
  let n = 0;
  for (const b of all) {
    if (n + b.text.length > OPENING) break;
    out.push(b); n += b.text.length;
  }
  if (out.length || !all.length) return out;
  let cut = all[0].text.slice(0, all[0].text.lastIndexOf(' ', OPENING) > 0 ? all[0].text.lastIndexOf(' ', OPENING) : OPENING);
  if ((cut.match(/`/g) ?? []).length % 2) cut = cut.slice(0, cut.lastIndexOf('`')).trimEnd(); // not through the middle of `code`
  return [{ ...all[0], text: `${cut}\u2026` }];
}

/** `code`, **bold** and the text of links. @param {string} text */
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/).map((s, i) => {
    if (i % 2 === 0) return s;
    if (s[0] === '`') return <code key={i}>{s.slice(1, -1)}</code>;
    if (s[0] === '*') return <strong key={i}>{s.slice(2, -2)}</strong>;
    return s.slice(1, s.indexOf(']('));
  });
}

/** @param {{b: Block}} props */
function Part({ b }) {
  if (b.kind === 'code') return <pre>{b.text}</pre>;
  if (b.kind === 'h') return <p className="dck-prose__h">{inline(b.text)}</p>;
  if (b.kind === 'p') return <p>{inline(b.text)}</p>;
  const List = b.kind;
  return <List>{b.text.split('\n').map((t, i) => <li key={i}>{inline(t)}</li>)}</List>;
}

/** @param {{text: string}} props */
export function Prose({ text }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const blocks = useMemo(() => blocksOf(text), [text]);
  const opening = useMemo(() => openingOf(blocks), [blocks]);
  // a fold that would hide a line or two is not worth a click
  const size = (/** @type {Block[]} */ l) => l.reduce((n, b) => n + b.text.length, 0);
  const long = size(blocks) - size(opening) > 160;
  return (
    <div className="dck-prose">
      <div id={id}>{(all || !long ? blocks : opening).map((b, i) => <Part key={i} b={b} />)}</div>
      {long && <button type="button" className="dck-inline" aria-expanded={all} aria-controls={id} onClick={() => setAll((v) => !v)}>{all ? 'Show less' : 'Show more of the ticket'}</button>}
    </div>
  );
}
