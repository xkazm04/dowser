// @ts-check
// Backlog check: the entry points the dispatch door, the queue consumer and Rovo call. STUBS (contract commit).
import { AppError } from '../util.mjs';

/**
 * @typedef {import('../ports.mjs').Deps} Deps
 * @typedef {import('../access.mjs').Access} Access
 * @typedef {import('./types.mjs').AuditContract} AuditContract
 */

/** @returns {never} */
const todo = () => { throw new AppError('unavailable', 'The backlog check is not built yet'); };

/** @type {{[K in keyof AuditContract]: (d: Deps, p: Record<string, any>, accountId: string, acc: Access) => Promise<AuditContract[K][1]>}} */
export const AUDIT = {
  'audit.options': async () => todo(),
  'audit.start': async () => todo(),
  'audit.events': async () => todo(),
  'audit.get': async () => todo(),
  'audit.latest': async () => todo(),
  'audit.apply': async () => todo(),
  'audit.issue': async () => todo(),
  'audit.check': async () => todo(),
};

/** Runs one queued check to its end. Never throws: a failure is the run's `run.failed` event. @param {Deps} _d @param {string} _runId @returns {Promise<void>} */
export async function runAudit(_d, _runId) {}

/**
 * The issue context panel's lozenge, read without a person: only the verdict word of the newest checked run.
 * @param {Deps} _d @param {string} _issueKey @returns {Promise<{status?: {type: 'lozenge', value: {label: string, type: string}}}>}
 */
export async function issueStatus(_d, _issueKey) { return {}; }

/** The Rovo and Automation action `dowser_ticket_check`. @param {Deps} _d @param {Record<string, any>} _a @param {string} _accountId @param {Access} _acc @returns {Promise<object>} */
export async function ticketCheck(_d, _a, _accountId, _acc) { return todo(); }
