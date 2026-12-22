// @ts-check
// The check page's words and derivations, with no React and no bridge: what a verdict is called, what the headline says,
// what an agent is doing now, and the tickets of a run joined with the live field state.
import { claimOf } from '../../../../../src/core/audit/text.mjs';

/**
 * @typedef {import('../../field/state.js').FieldState} FieldState
 * @typedef {import('../../../../../src/core/audit/types.mjs').Verdict} Verdict
 * @typedef {import('../../../../../src/core/audit/types.mjs').Run} Run
 * @typedef {import('../../../../../src/core/audit/types.mjs').Counts} Counts
 * @typedef {{path: string, line: number, text: string}} Quote
 * @typedef {{key: string, title: string, url?: string, body?: string, verdict?: Verdict, confidence?: string, headline?: string, quotes: Quote[],
 *   struck: Quote[], struckCount: number, applied?: {as: string, at: string, issue_key?: string}}} Ticket
 */

/** @type {Verdict[]} */
export const ORDER = ['built', 'contradicted', 'real', 'unclear'];
/** @type {Record<Verdict, string>} */
export const WORD = { built: 'Already done', contradicted: "Doesn't match the code", real: 'Still real', unclear: "Can't tell" };
/** @type {Record<Verdict, string>} */
export const MEANS = {
  built: 'The code already does what the ticket asks.',
  contradicted: 'The ticket describes something the code does not do.',
  real: 'The work is not in the code yet. Keep it.',
  unclear: 'The code alone cannot settle it. A person has to.',
};

/** @param {number} n @param {string} one @param {string} [many] */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** @param {string | number | Date} at */
export const clock = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** @param {string | number | Date} at */
export const day = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** "14:05" today, else "21 December 2026, 16:21". @param {string} at */
export const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? `today at ${clock(at)}` : `${day(at)}, ${clock(at)}`);
/** @param {number} ms */
export function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
/** 0:07, for the running clock. @param {number} ms */
export const ticks = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** A server message as a full sentence: the resolvers send most of them without the last stop. @param {unknown} m */
export function sentence(m) {
  const s = String(m ?? '').trim();
  return s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}` : '';
}
/** @param {string} path */
export const fileName = (path) => path.split('/').pop() ?? path;

/**
 * What the run found, in one breath: a first sentence, and the number that matters.
 * @param {number} total @param {number} checked @param {Counts} counts
 * @returns {{lead: string, number?: string, rest: string, tone?: Verdict, note?: string}}
 */
export function headline(total, checked, counts) {
  const lead = checked < total ? `${checked} of ${count(total, 'ticket')} checked.` : `${count(total, 'ticket')}.`;
  const { built, contradicted, real } = counts;
  if (built) return { lead, number: String(built), rest: built === 1 ? 'is already done.' : 'are already done.', tone: 'built', ...(real ? { note: `Another ${real} ${real === 1 ? 'is' : 'are'} still real.` } : {}) };
  if (contradicted) return { lead, number: String(contradicted), rest: contradicted === 1 ? "doesn't match the code." : "don't match the code.", tone: 'contradicted', note: 'Nothing in it is already done.' };
  if (real === checked && checked > 0) {
    return { lead, rest: checked === 1 ? 'It is still real.' : 'All still real.', tone: 'real', note: 'Good news: this backlog is honest. Nothing here is already done, and nothing disagrees with the code.' };
  }
  if (real) return { lead, number: String(real), rest: real === 1 ? 'is still real.' : 'are still real.', tone: 'real', note: 'Nothing here is already done.' };
  return { lead, rest: "The code can't settle them.", tone: 'unclear', note: 'These tickets do not say enough to compare them with the code.' };
}

/**
 * What our own test says about this check, and where it is written up (tools/audit-eval/held-out.json holds the numbers,
 * and e2e/fixture/check-results.spec.mjs compares them). It is why Dowser comments and a person closes.
 */
export const TEST = Object.freeze({ wrong: 3, of: 42, url: 'https://github.com/xkazm04/dowser/blob/master/tools/audit-eval/README.md' });

/** What the program did with the quotes. @param {number} held @param {number} struck @returns {[string, number, string]} the words before, the struck, the words after */
export function quotesSaid(held, struck) {
  if (!struck) return [held === 1 ? 'A program found the one quote in its file.' : `A program found all ${held} quotes in the files.`, 0, ''];
  return [`A program found ${count(held, 'quote')} in the files and struck `, struck, ` that ${struck === 1 ? 'was' : 'were'} not there.`];
}

/** The one live line: what the newest event means. @param {FieldState} f @param {string} repo */
export function liveLine(f, repo) {
  const e = f.last;
  if (!e) return `Waiting for the check of ${repo} to start.`;
  switch (e.type) {
    case 'run.started': return `Downloading ${repo}.`;
    case 'repo.mapped': return `Mapped ${count(e.data.total_files, 'file')}. Four agents are starting.`;
    case 'ticket.assigned': return `Agent ${e.data.agent} picked up ${e.data.key}.`;
    case 'code.searched': return `Agent ${e.data.agent} is searching for \u201c${e.data.query}\u201d for ${e.data.key}.`;
    case 'code.read': return `Agent ${e.data.agent} is reading ${e.data.path} for ${e.data.key}.`;
    case 'quote.checked': return e.data.held ? `The quote for ${e.data.key} is in ${e.data.path}, line ${e.data.line}.` : `Struck: the quote for ${e.data.key} is not in ${e.data.path}.`;
    case 'ticket.verdict': return `${e.data.key}: ${WORD[e.data.verdict].toLowerCase()}. ${claimOf(e.data.verdict, e.data.headline)}`;
    case 'gap.found': return `Also seen in the code: ${e.data.title}.`;
    case 'run.finished': return 'Every ticket is checked.';
    case 'run.failed': return 'The check stopped.';
    default: return '';
  }
}

/** What one ticket's agent is doing now. @param {FieldState} f @param {string} key @returns {{agent: number, text: string} | undefined} */
export function doing(f, key) {
  const a = f.agents.find((x) => x.key === key);
  if (!a) return undefined;
  if (a.doing === 'reading' && a.path) return { agent: a.agent, text: `reading ${fileName(a.path)}` };
  if (a.doing === 'searching') return { agent: a.agent, text: a.query ? `searching \u201c${a.query}\u201d` : 'searching' };
  if (a.doing === 'checking') return { agent: a.agent, text: 'checking the quotes' };
  return { agent: a.agent, text: 'starting' };
}

/**
 * The tickets of a run: the stored items, plus what the events add (the struck quotes, and everything when the stored
 * result could not load). @param {any[] | undefined} items @param {FieldState} f @returns {Ticket[]}
 */
export function ticketsOf(items, f) {
  const live = new Map(f.tickets.map((t) => [t.key, t]));
  const base = items?.length ? items : f.tickets;
  return base.map((/** @type {any} */ i) => {
    const t = live.get(i.key);
    const struck = t?.struck ?? [];
    const verdict = i.verdict ?? t?.verdict;
    const text = claimOf(verdict, i.headline ?? t?.headline); // a recording's items never passed through the server's reader
    return {
      key: i.key, title: i.title, ...(i.url ? { url: i.url } : {}), ...(i.body ? { body: i.body } : {}), ...(verdict ? { verdict } : {}), ...(i.confidence ?? t?.confidence ? { confidence: i.confidence ?? t?.confidence } : {}), ...(text ? { headline: text } : {}),
      quotes: i.quotes ?? t?.quotes ?? [], struck, struckCount: Math.max(struck.length, typeof i.struck === 'number' ? i.struck : 0), ...(i.applied ? { applied: i.applied } : {}),
    };
  });
}

const SURE = ['high', 'medium', 'low'];
/**
 * The finished tickets, the easiest to judge first: the surest answers, then the shortest reason. Equals keep their order.
 * @param {Ticket[]} tickets
 */
export function easiestFirst(tickets) {
  const rank = (/** @type {Ticket} */ t) => { const i = SURE.indexOf(t.confidence ?? ''); return i < 0 ? SURE.length : i; };
  return [...tickets].sort((a, b) => rank(a) - rank(b) || (a.headline ?? '').length - (b.headline ?? '').length);
}

/** @param {Ticket[]} tickets @returns {Counts} */
export function countOf(tickets) {
  const c = { built: 0, contradicted: 0, real: 0, unclear: 0 };
  for (const t of tickets) if (t.verdict) c[t.verdict] += 1;
  return c;
}

/** A quote as numbered lines, without the indent its lines share. @param {Quote} q @returns {{n: number, text: string}[]} */
export function linesOf(q) {
  const all = q.text.replace(/\s+$/, '').split('\n').map((l) => l.replace(/\t/g, '  '));
  const indent = Math.min(...all.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return all.map((l, i) => ({ n: q.line + i, text: Number.isFinite(indent) ? l.slice(indent) : l }));
}

/** A line of the checked commit on GitHub. @param {Run | undefined} run @param {string} path @param {number} line */
export function codeUrl(run, path, line) {
  if (!run) return undefined;
  return `https://github.com/${run.repo}/blob/${run.head_sha ?? 'HEAD'}/${path.split('/').map(encodeURIComponent).join('/')}#L${line}`;
}

/** The proof of one ticket as Markdown, to paste where Dowser does not write. @param {Ticket} t @param {Run | undefined} run */
export function proofText(t, run) {
  const quotes = t.quotes.map((q) => `[${q.path}:${q.line}](${codeUrl(run, q.path, q.line)})\n\n\`\`\`\n${q.text}\n\`\`\``);
  return [`**${t.verdict ? WORD[t.verdict] : 'Not checked'}.** ${t.headline ?? ''}`.trim(), ...quotes, 'Checked by Dowser. Each quote was found in the file by a program.'].join('\n\n');
}

/** Tickets as a Markdown list to plan from: what each asks, what the code says, and where. @param {Ticket[]} tickets @param {Run | undefined} run */
export function listText(tickets, run) {
  return tickets.map((t) => {
    const q = t.quotes[0];
    return `- ${t.url ? `[${t.key}](${t.url})` : t.key} ${t.title}\n  ${[t.headline, q && `[${q.path}:${q.line}](${codeUrl(run, q.path, q.line)})`].filter(Boolean).join(' ')}`;
  }).join('\n');
}

/** The ticket that quotes the very line a gap is about, so nobody files it twice. @param {{path: string, line: number}} gap @param {Ticket[]} tickets */
export const sameLine = (gap, tickets) => tickets.find((t) => t.quotes.some((q) => q.path === gap.path && gap.line >= q.line && gap.line < q.line + q.text.split('\n').length));

/** owner/name of a public GitHub repository, from a URL or the short form. @param {string} input @returns {string | undefined} */
export function repoName(input) {
  const s = input.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (/^[a-z]+:\/\//i.test(s)) return undefined;
  const [owner, name, ...rest] = s.split('/');
  // owner/name alone, or a github.com page inside the repository; `example.com/a/b` is not one
  if (rest.length && !/github\.com\//i.test(input)) return undefined;
  const clean = name?.replace(/\.git$/i, '');
  return owner && clean && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(owner) && /^[\w.-]+$/.test(clean) && !/^\.+$/.test(clean) ? `${owner}/${clean}` : undefined;
}
