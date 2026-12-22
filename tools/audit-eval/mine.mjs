#!/usr/bin/env node
// @ts-check
// audit-eval/mine - finds and freezes the bench data of the backlog check. Reads public data only, through `gh api`.
//
//   node tools/audit-eval/mine.mjs find --out <dir> [--since 2026-01-01] <owner/name> ...
//     Lists closed issues with exactly one merged pull request that closed them, small enough to read, whose text was
//     not edited after the merge, and writes one file per candidate (issue, then diff) for a PERSON to read. It labels
//     nothing: a candidate becomes a case only through picks.json.
//   node tools/audit-eval/mine.mjs build
//     Turns picks.json (repo, issue, why: written by hand after reading issue and diff) into cases.json: the
//     issue text, and the two commits. At most PER_REPO issues a repository, and the split, are chosen by the hash of
//     the id, so no hand picks which issue is held out. `fixed` is the pull request's merge commit, `before` its first parent, so the
//     two trees differ by that one change. Refuses when cases.json exists: it is fixed before any run.
//   node tools/audit-eval/mine.mjs check
//     Asks for every case whether its `before` commit belongs to the fixing pull request itself. Then it holds part of the
//     fix (a rebase merge of several commits), and `real` is the wrong answer for it. Changes nothing.
//
// Exit codes: 0 done, 1 a pick does not hold up (says which), 2 bad arguments.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CASES = join(HERE, 'cases.json');
export const PICKS = join(HERE, 'picks.json');
const PER_REPO = 5;
const TUNE = 10;

/** @param {{repo: string, issue: number}} p */
const hash = (p) => createHash('sha256').update(`${p.repo}#${p.issue}`).digest('hex');

/**
 * The issues that become cases, with their split: at most PER_REPO a repository, the first TUNE by hash are tune.
 * @template {{repo: string, issue: number}} T
 * @param {T[]} picks
 * @returns {(T & {split: 'tune' | 'heldout'})[]}
 */
export function choose(picks) {
  /** @type {Record<string, number>} */
  const seen = {};
  return [...picks].sort((a, b) => (hash(a) < hash(b) ? -1 : 1))
    .filter((p) => { seen[p.repo] = (seen[p.repo] ?? 0) + 1; return seen[p.repo] <= PER_REPO; })
    .map((p, i) => ({ ...p, split: i < TUNE ? 'tune' : 'heldout' }));
}

/** @param {string[]} args @returns {string} */
function gh(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

/** @param {string} query @param {Record<string, string | number>} vars */
function graphql(query, vars) {
  const args = ['api', 'graphql', '-f', `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`);
  return JSON.parse(gh(args)).data;
}

const ISSUE_FIELDS = `number title body url createdAt closedAt lastEditedAt stateReason
  closedByPullRequestsReferences(first: 3, includeClosedPrs: false) { nodes {
    number title url mergedAt changedFiles additions deletions repository { nameWithOwner }
    mergeCommit { oid parents(first: 2) { nodes { oid } } } } }`;

/** @param {any} is @param {string} repo @returns {string | undefined} why this issue cannot be a case */
export function refusal(is, repo) {
  const prs = is.closedByPullRequestsReferences.nodes;
  if (is.stateReason && is.stateReason !== 'COMPLETED') return `closed as ${is.stateReason}`;
  if (prs.length !== 1) return `${prs.length} closing pull requests`;
  const pr = prs[0];
  if (!pr.mergedAt || !pr.mergeCommit) return 'not merged';
  if (pr.repository.nameWithOwner.toLowerCase() !== repo.toLowerCase()) return 'fixed in another repository';
  if (!pr.mergeCommit.parents.nodes.length) return 'no parent commit';
  if (is.lastEditedAt && is.lastEditedAt > pr.mergedAt) return 'issue edited after the fix';
  return undefined;
}

/** @param {string} repo @param {string} since @param {string} out */
function find(repo, since, out) {
  const [owner, name] = repo.split('/');
  const data = graphql(`query($q: String!) { search(query: $q, type: ISSUE, first: 60) { nodes { ... on Issue { ${ISSUE_FIELDS} } } } }`,
    { q: `repo:${owner}/${name} is:issue is:closed linked:pr closed:>=${since} sort:created-desc` });
  let kept = 0;
  for (const is of data.search.nodes) {
    if (refusal(is, repo)) continue;
    const pr = is.closedByPullRequestsReferences.nodes[0];
    if (pr.changedFiles > 8 || pr.additions + pr.deletions > 260 || (is.body ?? '').length < 60 || is.body.length > 5000) continue;
    const diff = gh(['api', `repos/${repo}/pulls/${pr.number}`, '-H', 'Accept: application/vnd.github.diff']);
    if (diff.length > 16000) continue;
    const file = join(out, `${owner}-${name}-${is.number}.txt`);
    writeFileSync(file, `${repo} #${is.number} ${is.title}\n${is.url}\ncreated ${is.createdAt} merged ${pr.mergedAt} PR #${pr.number} ${pr.title}\n\n${is.body}\n\n######## DIFF\n${diff}`);
    kept++;
  }
  console.log(`${repo}: ${data.search.nodes.length} closed issues, ${kept} candidates`);
}

/** Whether a commit is part of a pull request, as GitHub links them. @param {string} repo @param {string} sha @param {number} pr */
const inPull = (repo, sha, pr) => /** @type {number[]} */ (JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/pulls`, '--jq', '[.[].number]']))).includes(pr);

function check() {
  /** @type {import('./score.mjs').Issue[]} */
  const issues = JSON.parse(readFileSync(CASES, 'utf8')).issues;
  const bad = issues.filter((i) => inPull(i.repo, i.before, Number(i.fix_url.split('/').pop())));
  for (const i of bad) console.log(`${i.id} (${i.split}): ${i.before.slice(0, 8)} is part of ${i.fix_url}`);
  console.log(`${issues.length} issues, ${bad.length} whose earlier commit already holds part of the fix`);
  return bad.length ? 1 : 0;
}

function build() {
  /** @type {{repo: string, issue: number, why: string}[]} */
  const all = JSON.parse(readFileSync(PICKS, 'utf8')).picks;
  const picks = choose(all);
  const old = existsSync(CASES);
  if (old) { console.error('cases.json exists: the cases and the split are fixed. Delete it only together with every result in runs.jsonl.'); return 2; }
  /** @type {any[]} */
  const issues = [];
  let bad = 0;
  for (const p of picks) {
    const [owner, name] = p.repo.split('/');
    const is = graphql(`query($o: String!, $n: String!, $i: Int!) { repository(owner: $o, name: $n) { issue(number: $i) { ${ISSUE_FIELDS} } } }`,
      { o: owner, n: name, i: p.issue }).repository.issue;
    const no = refusal(is, p.repo);
    if (no) { console.error(`${p.repo}#${p.issue}: ${no}`); bad++; continue; }
    const pr = is.closedByPullRequestsReferences.nodes[0];
    const fixed = pr.mergeCommit.oid;
    const before = pr.mergeCommit.parents.nodes[0].oid;
    if (inPull(p.repo, before, Number(pr.url.split('/').pop()))) { console.error(`${p.repo}#${p.issue}: the commit before the merge is part of the same pull request`); bad++; continue; }
    const added = gh(['api', `repos/${p.repo}/compare/${before}...${fixed}`, '-H', 'Accept: application/vnd.github.diff'])
      .split('\n').filter((l) => l.startsWith('+')).join('\n');
    issues.push({
      id: `${p.repo}#${p.issue}`, split: p.split, repo: p.repo, issue: p.issue, url: is.url, title: is.title, body: String(is.body ?? '').replace(/\r\n/g, '\n'),
      opened_at: is.createdAt, fixed_at: pr.mergedAt, fix_url: pr.url, before, fixed, why: p.why,
      // the fixed tree names the issue number itself (a changelog line, a test name): an easier "built" than most
      names_issue: new RegExp(`(#|issues/|GH-?|issue[ _-]?)${p.issue}\\b`, 'i').test(added),
    });
  }
  if (bad) return 1;
  writeFileSync(CASES, `${JSON.stringify({ about: 'See README.md. Two cases an issue: at `fixed` the truth is built, at `before` it is real.', frozen_at: new Date().toISOString(), issues }, null, 1)}\n`);
  const n = (/** @type {string} */ s) => issues.filter((i) => i.split === s).length;
  console.log(`${issues.length} issues (${n('tune')} tune, ${n('heldout')} held-out), ${new Set(issues.map((i) => i.repo)).size} repositories, ${issues.filter((i) => i.names_issue).length} name their issue in the fix`);
  return 0;
}

const [cmd, ...rest] = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) ? process.argv.slice(2) : ['none'];
if (cmd === 'none') { /* imported */ }
else if (cmd === 'find') {
  let out = '';
  let since = '2026-01-01';
  const repos = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--out') out = rest[++i];
    else if (rest[i] === '--since') since = rest[++i];
    else repos.push(rest[i]);
  }
  if (!out || !repos.length) { console.error('usage: mine.mjs find --out <dir> [--since <date>] <owner/name> ...'); process.exit(2); }
  mkdirSync(out, { recursive: true });
  for (const r of repos) { try { find(r, since, out); } catch (e) { console.error(`${r}: ${/** @type {Error} */ (e).message.slice(0, 300)}`); } }
} else if (cmd === 'build') process.exit(build());
else if (cmd === 'check') process.exit(check());
else { console.error('usage: mine.mjs find|build|check'); process.exit(2); }
