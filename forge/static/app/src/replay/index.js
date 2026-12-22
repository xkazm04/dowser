// @ts-check
// The recorded check: a real run's stored events, played back through the same reducer the live page uses. The slot is
// `recorded-run.json` beside this file: {recorded_at, repo, run, items, gaps, events}, exported from a real run. While
// the file is absent there is no recording, and the page offers none: nothing invented is ever shown as a recording.
// The fixture build (tests, screenshots) brings its own scripted one from dev/, which no served build contains.

/**
 * @typedef {import('../../../../src/core/audit/types.mjs').AuditEvent} AuditEvent
 * @typedef {{recorded_at: string, repo: string, run: import('../../../../src/core/audit/types.mjs').Run,
 *   items: any[], gaps: any[], events: AuditEvent[]}} Recording
 */

const slot = /** @type {Record<string, () => Promise<any>>} */ (import.meta.glob('./recorded-run.json', { import: 'default' }));

/** The recording, or undefined when this build has none. @returns {Promise<Recording | undefined>} */
export async function loadRecording() {
  if (import.meta.env.MODE === 'fixture') {
    const dev = await import('../dev/audit-fixture.js');
    return dev.recordingHidden() ? undefined : dev.fixtureRecording();
  }
  const load = slot['./recorded-run.json'];
  if (!load) return undefined;
  const r = await load();
  return Array.isArray(r?.events) && r.events.length && r.run && r.recorded_at ? r : undefined;
}
