// @ts-check
// audit-eval/score - the bench's arithmetic, pure. What each number means is in README.md.

/**
 * @typedef {import('../../forge/src/core/audit/types.mjs').Verdict} Verdict
 * @typedef {{repo: string, issue: number, id: string, split: 'tune' | 'heldout', url: string, title: string, body: string, opened_at: string, fixed_at: string,
 *   fix_url: string, before: string, fixed: string, why: string, names_issue: boolean}} Issue
 * @typedef {{id: string, issue: Issue, truth: 'built' | 'real', sha: string}} Case
 * @typedef {{id: string, truth: 'built' | 'real', repo: string, sha: string, names_issue: boolean, verdict: Verdict, confidence: string, headline: string,
 *   quotes: {path: string, line: number, text: string}[], struck: {path: string, line: number, text: string}[], usage?: {input: number, output: number, cost_usd: number}, wire?: {input: number, output: number, usd: number}, ms: number, at: string}} Result
 * @typedef {{k: number, n: number, rate?: number, low?: number, high?: number}} Rate  no `rate` when n is 0
 */

/** The bar, set in the product plan before any run: Close is offered only when it is met on held-out issues. */
export const BAR = Object.freeze({ falseBuilt: 0.05, minN: 40 });
/** How many held-out issues are also run at their fixed commit (the first ones in cases.json). See README.md. */
export const HELDOUT_BUILT = 20;

/**
 * The cases of one split, in file order. Every issue gives its `real` case; the `built` case of a held-out issue only for
 * the first HELDOUT_BUILT, unless `full`.
 * @param {Issue[]} issues @param {'tune' | 'heldout'} split @param {boolean} [full] @returns {Case[]}
 */
export function casesOf(issues, split, full = false) {
  return issues.filter((i) => i.split === split).flatMap((issue, i) => [
    /** @type {Case} */ ({ id: `${issue.id}@before`, issue, truth: 'real', sha: issue.before }),
    ...(split === 'tune' || full || i < HELDOUT_BUILT ? [/** @type {Case} */ ({ id: `${issue.id}@fixed`, issue, truth: 'built', sha: issue.fixed })] : []),
  ]);
}

/** A share with its 95% Wilson interval, which stays honest at 0 of n. @param {number} k @param {number} n @returns {Rate} */
export function rate(k, n) {
  if (n === 0) return { k, n };
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { k, n, rate: p, low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** @param {Result[]} rs @param {number} asked cases the pass should have */
export function score(rs, asked) {
  const real = rs.filter((r) => r.truth === 'real');
  const built = rs.filter((r) => r.truth === 'built');
  const said = (/** @type {Result[]} */ xs, /** @type {Verdict} */ v) => xs.filter((r) => r.verdict === v).length;
  const quotes = rs.reduce((n, r) => n + r.quotes.length, 0);
  const struck = rs.reduce((n, r) => n + r.struck.length, 0);
  const falseBuilt = rate(said(real, 'built'), real.length);
  const pairs = built.map((b) => [b, real.find((r) => r.id === b.id.replace('@fixed', '@before'))]).filter(([, r]) => r);
  return {
    asked, answered: rs.length,
    accuracy: rate(rs.filter((r) => r.verdict === r.truth).length, rs.length),
    false_built: falseBuilt,
    missed_built: rate(built.length - said(built, 'built'), built.length),
    unclear: rate(said(rs, 'unclear'), rs.length),
    contradicted: rate(said(rs, 'contradicted'), rs.length),
    /** both sides of one issue right: telling the two trees apart, not a lean to one answer */
    both_right: rate(pairs.filter((p) => p.every((r) => r && r.verdict === r.truth)).length, pairs.length),
    struck: rate(struck, quotes + struck),
    /** built found when the fixed tree does not name the issue number itself */
    built_found_unnamed: rate(said(built.filter((r) => !r.names_issue), 'built'), built.filter((r) => !r.names_issue).length),
    ...(rs.some((r) => r.wire) ? { wire: { input: rs.reduce((n, r) => n + (r.wire?.input ?? 0), 0), output: rs.reduce((n, r) => n + (r.wire?.output ?? 0), 0), usd: Math.round(rs.reduce((n, r) => n + (r.wire?.usd ?? 0), 0) * 1e4) / 1e4 } } : {}),
    cost_usd: Math.round(rs.reduce((n, r) => n + (r.usage?.cost_usd ?? 0), 0) * 1e4) / 1e4,
    bar_met: rs.length === asked && real.length >= BAR.minN && (falseBuilt.rate ?? 1) <= BAR.falseBuilt,
  };
}

/** @param {Rate} r */
export const pct = (r) => (r.rate === undefined ? 'not measured (n = 0)' : `${(r.rate * 100).toFixed(1)}% (${r.k} of ${r.n}; 95% interval ${(/** @type {number} */ (r.low) * 100).toFixed(1)}% to ${(/** @type {number} */ (r.high) * 100).toFixed(1)}%)`);

/** Result rows by verdict, for people. @param {Result[]} rs @param {ReturnType<typeof score>} s @param {string} split */
export function report(rs, s, split) {
  const row = (/** @type {'real' | 'built'} */ t) => ['built', 'real', 'contradicted', 'unclear'].map((v) => String(rs.filter((r) => r.truth === t && r.verdict === v).length).padStart(13)).join('');
  return [
    `Answered ${s.answered} of ${s.asked} cases${s.answered < s.asked ? ' - INCOMPLETE, run it again to finish' : ''}`,
    `FALSE BUILT      ${pct(s.false_built)}   work still open, called built: this would close real work`,
    `accuracy         ${pct(s.accuracy)}`,
    `missed built     ${pct(s.missed_built)}`,
    `can't tell       ${pct(s.unclear)}`,
    `both sides right ${pct(s.both_right)}`,
    `built found where the fix does not name the issue ${pct(s.built_found_unnamed)}`,
    `struck quotes    ${pct(s.struck)}`,
    `cost on Forge    $${s.cost_usd} (Forge price of the requests that answered)`,
    ...(s.wire ? [`used here        ${s.wire.input} tokens in, ${s.wire.output} out, all requests; $${s.wire.usd} at the Claude API's list price`] : []),
    '',
    `${'truth \\ said'.padEnd(12)}${['built', 'real', 'contradicted', 'unclear'].map((v) => v.padStart(13)).join('')}`,
    `${'real'.padEnd(12)}${row('real')}`,
    `${'built'.padEnd(12)}${row('built')}`,
    '',
    split === 'heldout'
      ? `Bar (false built at most ${BAR.falseBuilt * 100}% on at least ${BAR.minN} open tickets): ${s.bar_met ? 'met' : 'NOT met'}`
      : 'A tune pass never decides the bar.',
  ].join('\n');
}
