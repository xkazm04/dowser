// @ts-check
// The bundled sample (src/sample/self-scan.json) as data only, so the inbox summary (cards.mjs) can say whether a later
// bundled scan is left for `sample.next` without importing the sample loader (core/sample.mjs).
import SELF_SCAN from '../sample/self-scan.json' with { type: 'json' };

/**
 * The source of the first bundled later scan (dowser-sample/2 `runs`) whose run is not among `runIds`, or undefined.
 * @param {Set<string>} runIds  the runs the sample inbox has pushes of
 * @param {any} [bundle]
 * @returns {{head_sha: string, scanned_at: string} | undefined}
 */
export function nextBundledRun(runIds, bundle = SELF_SCAN) {
  const runs = /** @type {any} */ (bundle).runs;
  const next = Array.isArray(runs) ? runs.find((r) => !runIds.has(String(r?.source?.run_id))) : undefined;
  return next ? { head_sha: String(next.source.head_sha), scanned_at: String(next.source.scanned_at) } : undefined;
}
