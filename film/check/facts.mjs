// @ts-check
// Where every number and name in the film comes from. Nothing here is typed by hand: the run is the recorded run, and how often
// Dowser is right is the held-out measurement, tools/audit-eval/held-out.json. The run on screen is never used as a measure of
// accuracy.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './stage.mjs';

export const RECORDING = join(ROOT, 'forge', 'static', 'app', 'src', 'replay', 'recorded-run.json');
const BENCH = join(ROOT, 'tools', 'audit-eval', 'held-out.json');

/**
 * @typedef {{key: string, title: string, verdict: string}} Row
 * @typedef {{cases: number, repos: number, right: number, early: number, unfinished: number, bar: number}} Bench
 *   `early` = unfinished tickets wrongly called done, of `unfinished`; `bar` = the share of them we would accept
 * @typedef {{project: string, repo: string, recorded_at: string, tickets: number, counts: Record<string, number>, quotes: number,
 *   items: Row[], bench: Bench, limits: {usual: number, most: number}, proof: {key: string, line: string, points: string[], ask: string}, recording: any}} Facts
 */

/** @param {any} script @param {{recording?: string}} [o] @returns {Promise<Facts>} */
export async function gather(script, { recording = RECORDING } = {}) {
  if (!existsSync(recording)) throw new Error(`no recorded run at ${recording}; make one with tools/demo/record-run.mjs`);
  const rec = JSON.parse(readFileSync(recording, 'utf8'));
  if (rec.run.status !== 'done') throw new Error(`the recorded run ended as ${rec.run.status}`);
  /** @type {any[]} */
  const items = rec.items;
  const open = items.filter((i) => !i.verdict);
  if (open.length) throw new Error(`${open.length} tickets of the recorded run were not checked`);
  const counts = { built: 0, contradicted: 0, real: 0, unclear: 0 };
  for (const i of items) counts[/** @type {keyof typeof counts} */ (i.verdict)] += 1;
  const checks = rec.events.filter((/** @type {any} */ e) => e.type === 'quote.checked');
  const { CLOSE_BAR_MET } = await import('../../forge/src/core/audit/apply.mjs');
  if (CLOSE_BAR_MET) throw new Error('closing is on, and the film says Dowser never closes a ticket');
  if (checks.some((/** @type {any} */ e) => !e.data.held)) throw new Error('the run has a struck quote, and the film does not show it');
  const { LIMITS, TICKETS_MAX } = await import('../../forge/src/core/audit/types.mjs');
  const { proof } = script;
  const shown = items.find((i) => i.key === proof.key);
  if (shown?.verdict !== 'built' || !shown.quotes?.length) throw new Error(`the proof ticket ${proof.key} is not "already done" with a quote in this run`);
  for (const w of proof.points) if (!shown.quotes.some((/** @type {any} */ q) => q.text.includes(w))) throw new Error(`no quote of ${proof.key} says "${w}"`);
  if (!shown.body.includes(proof.ask)) throw new Error(`${proof.key} does not say "${proof.ask}"`);
  return {
    project: rec.run.jira_project, repo: rec.repo, recorded_at: rec.recorded_at, tickets: items.length, counts, quotes: checks.length,
    items: items.map(({ key, title, verdict }) => ({ key, title, verdict })), bench: measured(), limits: { usual: LIMITS.defaultTickets, most: TICKETS_MAX }, proof, recording: rec,
  };
}

/** The held-out measurement. The narration says it missed our bar, so a file that says otherwise stops the film. @returns {Bench} */
function measured() {
  const h = JSON.parse(readFileSync(BENCH, 'utf8'));
  if (h.bar_met || h.false_built.k / h.false_built.n <= h.close_bar) throw new Error('the measurement meets the bar now; the truth beat has to be written again');
  return { cases: h.cases, repos: h.repos, right: h.right, early: h.false_built.k, unfinished: h.false_built.n, bar: h.close_bar };
}
