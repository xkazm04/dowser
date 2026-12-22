// The field map's state: a pure reduction of the check's event stream (forge/src/core/audit/types.mjs AuditEvent), so the
// live page, a recorded run and the film draw from one code path. STUB signatures (contract commit).

/**
 * @typedef {{agent: number, key?: string, path?: string, doing?: 'searching' | 'reading' | 'checking'}} AgentState
 * @typedef {{key: string, title: string, agent?: number, verdict?: string, confidence?: string, headline?: string,
 *   quotes?: {path: string, line: number, text: string}[], struck: {path: string, line: number, text: string}[], reads: string[]}} TicketState
 * @typedef {{repo?: string, files: [string, number][], totalFiles: number, tickets: TicketState[], agents: AgentState[],
 *   gaps: any[], heat: Record<string, number>, status: 'idle' | 'running' | 'done' | 'failed', counts: {built: number, contradicted: number, real: number, unclear: number},
 *   error?: {code: string, message: string}, usage?: {input: number, output: number, cost_usd: number}, ms?: number, lastSeq: number, last?: any}} FieldState
 *   `heat`: reads per path. `counts` counts the verdicts seen so far. `last` = the newest event.
 */

/** @returns {FieldState} */
export const emptyField = () => ({ files: [], totalFiles: 0, tickets: [], agents: [], gaps: [], heat: {}, status: 'idle', counts: { built: 0, contradicted: 0, real: 0, unclear: 0 }, lastSeq: 0 });

/** Applies one event; an event already seen (seq <= lastSeq) changes nothing. @param {FieldState} s @param {any} _event @returns {FieldState} */
export function applyEvent(s, _event) { return s; }

/** @param {any[]} events @returns {FieldState} */
export const fieldState = (events) => events.reduce(applyEvent, emptyField());
