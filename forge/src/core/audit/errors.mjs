// @ts-check
import { AppError } from '../util.mjs';

/** The model provider's hourly usage quota is used up (Forge LLMs: 429 FORGE_LLMS_USAGE_QUOTA_EXCEEDED). */
export class ModelQuotaError extends Error {
  constructor() { super('the hourly model quota is used up'); this.name = 'ModelQuotaError'; }
}

/**
 * The check's own error codes, beside the contract's ERROR_CODES (core/types.mjs): what the page tells a person apart.
 * `stalled`, `time` and `budget` only ever sit on a stored run.
 * @typedef {'not-found' | 'too-large' | 'busy' | 'site-limit' | 'quota' | 'no-tickets' | 'no-repo' | 'unavailable' | 'bad-input' | 'forbidden' | 'stalled' | 'time' | 'budget'} CheckCode
 */

/**
 * An AppError with one of the check's codes: `{error, message}` on the wire, one plain sentence for a person.
 * @param {CheckCode} code @param {string} message @returns {AppError}
 */
export const checkError = (code, message) => new AppError(/** @type {any} */ (code), message);

/** The code of an AppError, as a plain string (the check's codes are wider than the contract's). @param {unknown} e @returns {string | undefined} */
export const codeOf = (e) => (e instanceof AppError ? /** @type {string} */ (e.code) : undefined);
