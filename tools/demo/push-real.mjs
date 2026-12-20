// @ts-check
// Pushes a skill outbox (the dowser_proposals_push arguments, from `dowser.mjs outbox`) into the demo stack over the
// real MCP door (local-forge --stdio on the stack's db), then sets the inbox's Accept target to the local project DOW.
//   node tools/demo/push-real.mjs <outbox.json> [areas.json]
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withMcp } from '../../e2e/lib/mcp.mjs';

/**
 * @param {string} file @param {{db: string, forge: string}} stack
 * @param {string} [areasFile] the dowser_areas_push arguments (`dowser.mjs areas --run <id>`), pushed after the cards
 */
export async function pushOutbox(file, stack, areasFile) {
  const o = JSON.parse(readFileSync(file, 'utf8'));
  const out = await withMcp(stack.db, async (mcp) => {
    const r = await mcp.tool('dowser_proposals_push', o);
    if (areasFile) await mcp.tool('dowser_areas_push', JSON.parse(readFileSync(areasFile, 'utf8')));
    return r;
  });
  await fetch(new URL('invoke', stack.forge), { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'settings.set', payload: { project_key: o.project_key, jira_project_key: 'DOW', issue_type_id: '10001' } }) });
  return out;
}

export const readStack = () => JSON.parse(readFileSync(join(tmpdir(), 'dowser-demo', 'stack.json'), 'utf8'));

if (process.argv[1]?.endsWith('push-real.mjs')) {
  const r = await pushOutbox(process.argv[2], readStack(), process.argv[3]);
  process.stdout.write(`${JSON.stringify((r.results ?? []).map((/** @type {any} */ x) => `${x.external_ref} ${x.result}`))}\n`);
}
