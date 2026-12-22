// @ts-check
// One ticket: the model asks for searches and reads, the program runs them, and the answer goes through the verdict law.
// The agent has no other power: its tools only read the snapshot in memory.
//
// Cost. Everything shown is paid for again on each later turn, so a line of code is shown once: a read leaves out what an
// earlier read showed, a search names the hits already on the page by number. Nothing the model saw is taken away again.
import { firstLook, listFiles, overview, readFile, searchCode } from './search.mjs';
import { SYSTEM, TOOLS, ticketBlock, turnMessage } from './prompt.mjs';
import { checkQuote, settle, unseen } from './law.mjs';
import { oneLine } from './text.mjs';
import { LIMITS, TURN_TOKENS } from './types.mjs';

/**
 * @typedef {import('../ports.mjs').Model} Model
 * @typedef {import('../ports.mjs').ToolCall} ToolCall
 * @typedef {import('./search.mjs').RepoIndex} RepoIndex
 * @typedef {import('./search.mjs').Place} Place
 * @typedef {import('./types.mjs').Ticket} Ticket
 * @typedef {{path: string, from: number, to: number}} Read
 * @typedef {{
 *   ix: RepoIndex,
 *   emit: import('./runs.mjs').RunLog['emit'],
 *   turn: (r: Omit<Parameters<Model['turn']>[0], 'model'>) => ReturnType<Model['turn']>,
 *   mustFinish: () => boolean,
 * }} AgentCtx  `turn` meters the usage; `mustFinish`: the run is out of money or time, so answer now
 * @typedef {import('./law.mjs').Settled & {reads: Read[], noticed?: string}} Checked
 * @typedef {{lines: Set<string>, read: Set<string>, asked: Set<string>}} Shown  `path:line` of every line on the page, of those
 *   from a read, and the calls made
 */

const CALLS_PER_TURN = 5;

/**
 * Checks one ticket and emits its events, `quote.checked` for every quote before `ticket.verdict`. Throws what the model
 * port throws; the ticket then has no verdict.
 * @param {AgentCtx} c @param {number} agent @param {Ticket} ticket
 * @param {(v: Checked) => Promise<void>} store writes the verdict; called before `ticket.verdict` is emitted
 * @returns {Promise<Checked>}
 */
export async function checkTicket(c, agent, ticket, store) {
  const { ix, emit } = c;
  const at = { agent, key: ticket.key };
  const look = firstLook(ix, ticket);
  emit('code.searched', { ...at, query: look.query, hits: look.hits, ...(look.paths.length ? { paths: look.paths } : {}) });
  const block = ticketBlock(ticket, { repo: ix.snap.repo, files: ix.paths.length, folders: overview(ix) });
  /** @type {Read[]} */
  const reads = [];
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const earlier = [];
  let newest = look.text;
  /** @type {Shown} */
  const shown = { lines: new Set(look.lines.map(place)), read: new Set(), asked: new Set() };
  /** @type {Record<string, any>} */
  let answer = {};
  let force = false;
  let sentBack = false;
  for (let turn = 1; ; turn++) {
    const last = force || turn >= LIMITS.turns || c.mustFinish();
    const message = turnMessage(block, { earlier: earlier.join('\n\n'), notes, newest, turn, last });
    const r = await c.turn({ system: SYSTEM, messages: [{ role: 'user', content: message }], tools: TOOLS, toolChoice: last ? { name: 'submit_verdict' } : 'auto', maxTokens: TURN_TOKENS });
    const submit = r.toolCalls.find((t) => t.name === 'submit_verdict');
    if (typeof submit?.args.verdict === 'string') {
      const open = ['built', 'unclear'].includes(submit.args.verdict) && !last && !sentBack ? unseen(submit.args) : [];
      if (!open.length) { answer = submit.args; break; }
      // "Built" or "can't tell", with a part it did not look at: it can still look, so it does, once.
      sentBack = true;
      notes.push(`I was about to answer ${submit.args.verdict}, but had not seen the code for: ${open.join('; ')}. Look at that code, then submit.`);
      continue;
    }
    const calls = r.toolCalls.filter((t) => t.name !== 'submit_verdict' && Object.keys(t.args).length > 0);
    // Nothing usable: an empty answer, one cut at the token limit, or an unreadable submit. Asked once more for the verdict
    // alone (a forced call does not think first, so it is short), then the ticket stays open as unclear.
    if (last || (!calls.length && !r.content.trim()) || submit) {
      if (force) break;
      force = true;
      continue;
    }
    if (r.content.trim()) notes.push(oneLine(r.content, 400));
    if (!calls.length) continue;
    earlier.push(newest);
    newest = calls.map((call, i) => (i < CALLS_PER_TURN ? runTool(c, at, call, reads, shown) : `${call.name}: not run, at most ${CALLS_PER_TURN} calls a turn.`)).join('\n\n');
  }
  const settled = settle(ix.snap.files, answer, ix.snap.sizes);
  for (const q of settled.checks) emit('quote.checked', { ...at, path: q.path, line: q.line, held: q.held, text: q.text });
  /** @type {Checked} */
  const out = { ...settled, reads };
  const note = answer.noticed;
  if (note && typeof note === 'object' && typeof note.note === 'string') {
    const q = checkQuote(ix.snap.files, note, ix.snap.sizes);
    if (q.held) out.noticed = `${q.path}:${q.line} \`${oneLine(q.text, 160)}\` ${oneLine(note.note, 240)}`;
  }
  await store(out);
  emit('ticket.verdict', { ...at, verdict: out.verdict, confidence: out.confidence, headline: out.headline, quotes: out.quotes });
  return out;
}

/** @param {Place} p */
const place = (p) => `${p.path}:${p.line}`;

/**
 * Leaves out of a tool's answer the numbered lines already on the page, and says which. Short breaks in a read stay whole.
 * @param {string} text @param {Place[]} lines the numbered lines in `text`, in order @param {Set<string>} seen @param {number} run the shortest run worth leaving out
 */
function once(text, lines, seen, run) {
  const out = [];
  /** @type {{n: number, row: string}[]} */
  let held = [];
  const flush = () => {
    if (held.length && held.length < run) out.push(...held.map((h) => h.row));
    else if (held.length) out.push(run > 1 ? `(lines ${held[0].n} to ${held[held.length - 1].n}: shown above)` : `(also line ${held.map((h) => h.n).join(', ')}, shown above)`);
    held = [];
  };
  let i = 0;
  for (const row of text.split('\n')) {
    const at = lines[i];
    if (at && row.startsWith(`${at.line}|`)) {
      i++;
      if (seen.has(place(at))) { held.push({ n: at.line, row }); continue; }
    }
    flush();
    out.push(row);
  }
  flush();
  return out.join('\n');
}

/** @param {AgentCtx} c @param {{agent: number, key: string}} at @param {ToolCall} call @param {Read[]} reads @param {Shown} shown @returns {string} */
function runTool(c, at, call, reads, shown) {
  const id = `${call.name} ${JSON.stringify(call.args, Object.keys(call.args).sort())}`;
  if (shown.asked.has(id)) return `${oneLine(id, 160)}: you asked exactly this before; the answer is above.`;
  shown.asked.add(id);
  if (call.name === 'search_code') {
    const query = oneLine(call.args.query, 120);
    const where = oneLine(call.args.path, 80);
    const r = searchCode(c.ix, call.args);
    c.emit('code.searched', { ...at, query, hits: r.hits, ...(r.paths.length ? { paths: r.paths } : {}) });
    const text = once(r.text, r.lines, shown.lines, 1);
    for (const p of r.lines) shown.lines.add(place(p));
    return `[search "${query}"${where ? ` in ${where}` : ''}: ${r.hits} matching lines]\n${text}`;
  }
  if (call.name === 'read_file') {
    const r = readFile(c.ix, call.args);
    if (!r.path || !r.from || !r.to) return r.text;
    const { path, from, to } = r;
    reads.push({ path, from, to });
    c.emit('code.read', { ...at, path, from, to });
    const lines = Array.from({ length: to - from + 1 }, (_, i) => ({ path, line: from + i }));
    const text = once(r.text, lines, shown.read, 4);
    for (const p of lines) { shown.lines.add(place(p)); shown.read.add(place(p)); }
    return text;
  }
  if (call.name === 'list_files') return `[files ${oneLine(call.args.pattern, 80)}]\n${listFiles(c.ix, call.args)}`;
  return `${oneLine(call.name, 40)}: there is no such tool.`;
}
