// @ts-check
// The field map's state: a pure reduction of the check's event stream (forge/src/core/audit/types.mjs AuditEvent), so the
// live page, a recorded run and the film draw from one code path. Start every run from emptyField(): seq restarts at 1.

import { claimOf } from '../../../../src/core/audit/text.mjs';

/**
 * @typedef {import('../../../../src/core/audit/types.mjs').AuditEvent} AuditEvent
 * @typedef {import('../../../../src/core/audit/types.mjs').Verdict} Verdict
 * @typedef {{path: string, line: number, text: string}} Quote
 * @typedef {{agent: number, key?: string, path?: string, query?: string, doing?: 'searching' | 'reading' | 'checking'}} AgentState
 *   `path` = the last place it looked; without `key` the agent is between two tickets.
 * @typedef {{key: string, title: string, agent?: number, verdict?: Verdict, confidence?: string, headline?: string,
 *   quotes?: Quote[], struck: Quote[], reads: string[]}} TicketState
 * @typedef {{repo?: string, files: [string, number][], totalFiles: number, tickets: TicketState[], agents: AgentState[],
 *   gaps: any[], heat: Record<string, number>, status: 'idle' | 'running' | 'done' | 'failed', counts: {built: number, contradicted: number, real: number, unclear: number},
 *   error?: {code: string, message: string}, usage?: {input: number, output: number, cost_usd: number}, ms?: number, lastSeq: number, last?: AuditEvent,
 *   recent: AuditEvent[]}} FieldState
 *   `heat`: reads per path. `counts` counts the verdicts seen so far. `last` = the newest event. `recent` = the newest
 *   events, oldest first: a poll delivers many at once, and the map animates each of them.
 */

/** How many events `recent` keeps. */
export const RECENT = 400;

/** @returns {FieldState} */
export const emptyField = () => ({ files: [], totalFiles: 0, tickets: [], agents: [], gaps: [], heat: {}, status: 'idle', counts: { built: 0, contradicted: 0, real: 0, unclear: 0 }, lastSeq: 0, recent: [] });

/** Replaces one agent; `at` is its whole new state. @param {FieldState} s @param {AgentState} at @returns {AgentState[]} */
const withAgent = (s, at) => [...s.agents.filter((a) => a.agent !== at.agent), at].sort((a, b) => a.agent - b.agent);

/** Changes one ticket; one the run did not announce is added, so no work is lost. @param {FieldState} s @param {string} key @param {(t: TicketState) => TicketState} fn @returns {TicketState[]} */
function withTicket(s, key, fn) {
  const i = s.tickets.findIndex((t) => t.key === key);
  if (i < 0) return [...s.tickets, fn({ key, title: key, struck: [], reads: [] })];
  const next = s.tickets.slice();
  next[i] = fn(next[i]);
  return next;
}

/** @param {TicketState[]} tickets */
function countVerdicts(tickets) {
  const counts = { built: 0, contradicted: 0, real: 0, unclear: 0 };
  for (const t of tickets) if (t.verdict && t.verdict in counts) counts[t.verdict] += 1;
  return counts;
}

/** What one event changes. @param {FieldState} s @param {AuditEvent} e @returns {Partial<FieldState>} */
function change(s, e) {
  switch (e.type) {
    case 'run.started':
      return { ...emptyField(), repo: e.data.repo, status: 'running', recent: s.recent,
        tickets: e.data.tickets.map((t) => ({ key: t.key, title: t.title, struck: [], reads: [] })) };
    case 'repo.mapped':
      return { files: e.data.files, totalFiles: e.data.total_files };
    case 'ticket.assigned': {
      const { agent, key } = e.data;
      const path = s.agents.find((a) => a.agent === agent)?.path;
      return { agents: withAgent(s, { agent, key, ...(path ? { path } : {}) }), tickets: withTicket(s, key, (t) => ({ ...t, agent })) };
    }
    case 'code.searched': {
      const { agent, key, query } = e.data;
      const path = s.agents.find((a) => a.agent === agent)?.path;
      return { agents: withAgent(s, { agent, key, query, doing: 'searching', ...(path ? { path } : {}) }) };
    }
    case 'code.read': {
      const { agent, key, path } = e.data;
      return { agents: withAgent(s, { agent, key, path, doing: 'reading' }), heat: { ...s.heat, [path]: (s.heat[path] ?? 0) + 1 },
        tickets: withTicket(s, key, (t) => (t.reads.includes(path) ? t : { ...t, reads: [...t.reads, path] })) };
    }
    case 'quote.checked': {
      const { agent, key, path, line, text, held } = e.data;
      const agents = withAgent(s, { agent, key, path, doing: 'checking' });
      return held ? { agents } : { agents, tickets: withTicket(s, key, (t) => ({ ...t, struck: [...t.struck, { path, line, text }] })) };
    }
    case 'ticket.verdict': {
      const { agent, key, verdict, confidence, quotes } = e.data;
      const headline = claimOf(verdict, e.data.headline);
      const tickets = withTicket(s, key, (t) => ({ ...t, agent, verdict, confidence, headline, quotes }));
      const path = quotes[0]?.path ?? s.agents.find((a) => a.agent === agent)?.path;
      return { tickets, counts: countVerdicts(tickets), agents: withAgent(s, { agent, ...(path ? { path } : {}) }) };
    }
    case 'gap.found':
      return { gaps: [...s.gaps, e.data] };
    case 'run.finished':
      return { status: 'done', agents: [], counts: e.data.counts, usage: e.data.usage, ms: e.data.ms };
    case 'run.failed':
      return { status: 'failed', agents: [], error: { code: e.data.code, message: e.data.message } };
    default:
      return {};
  }
}

/** Applies one event; an event already seen (seq <= lastSeq) changes nothing. @param {FieldState} s @param {any} event @returns {FieldState} */
export function applyEvent(s, event) {
  if (!(event?.seq > s.lastSeq)) return s;
  return { ...s, ...change(s, event), lastSeq: event.seq, last: event, recent: [...s.recent, event].slice(-RECENT) };
}

/** @param {any[]} events @returns {FieldState} */
export const fieldState = (events) => events.reduce(applyEvent, emptyField());
