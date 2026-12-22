// @ts-check
// The backlog check's ports on Forge: Claude through @forge/llm, a public repository's archive, the async queue. STUBS.
/** @type {import('../core/ports.mjs').Model} */
export const model = { async turn() { throw new Error('not built yet'); } };
/** @type {import('../core/ports.mjs').Repo} */
export const repo = { async open() { throw new Error('not built yet'); } };
/** @type {import('../core/ports.mjs').CheckQueue} */
export const checkQueue = { async push() { throw new Error('not built yet'); } };
