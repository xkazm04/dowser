// @ts-check
// The seeded lens fixture as a real git repository in a temp folder, shared by tools/lens-eval.mjs and
// tools/refute-eval.mjs: one commit per skill/scripts/tests/fixtures/lens-fixture/_history/commits.json entry, each
// the final tree (fixture files starting with `_` left out) with that entry's overrides. Nothing is written into the
// fixture or this repository.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURE = fileURLToPath(new URL('../skill/scripts/tests/fixtures/lens-fixture', import.meta.url));

/** Every file of the final fixture tree, repo-relative with forward slashes; top-level `_` entries left out. */
export function fixtureFiles() {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      const rel = relative(FIXTURE, abs).replace(/\\/g, '/');
      if (dir === FIXTURE && e.name.startsWith('_')) continue;
      if (e.isDirectory()) walk(abs); else out.push(rel);
    }
  };
  walk(FIXTURE);
  return out.sort();
}

/**
 * Runs git in `repo`; LF content is committed as is on every platform.
 * @param {string} repo @param {string[]} args @param {Record<string, string>} [env]
 */
export const git = (repo, args, env = {}) => execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args],
  { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Builds the repo copy: one commit per _history entry, each the final tree with that entry's overrides.
 * @param {string} repo
 * @returns {{commits: number, files: number}}
 */
export function buildRepo(repo) {
  const history = JSON.parse(readFileSync(join(FIXTURE, '_history/commits.json'), 'utf8'));
  const final = fixtureFiles();
  mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  /** @type {Set<string>} */
  let present = new Set();
  for (const c of history.commits) {
    /** @type {Map<string, string>} */
    const tree = new Map(final.map((p) => [p, join(FIXTURE, p)]));
    for (const [p, src] of Object.entries(c.files ?? {})) {
      if (src === null) tree.delete(p); else tree.set(p, join(FIXTURE, String(src)));
    }
    for (const p of present) if (!tree.has(p)) rmSync(join(repo, p), { force: true });
    for (const [p, src] of tree) { mkdirSync(dirname(join(repo, p)), { recursive: true }); copyFileSync(src, join(repo, p)); }
    present = new Set(tree.keys());
    const when = new Date(Date.now() - c.days_ago * 86400000).toISOString();
    const who = history.author;
    // Re-hash every file: an override written in the same second as the last commit, with the same size (50 ->
    // 20), passes git's stat check as unchanged.
    git(repo, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '.']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '--no-verify', '-m', c.message], {
      GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email,
      GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when,
    });
  }
  // The project-scope skill install lands in .claude/; keep it out of the scan's git view.
  appendFileSync(join(repo, '.git/info/exclude'), '\n.claude/\n');
  return { commits: history.commits.length, files: final.length };
}
