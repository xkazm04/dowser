// @ts-check
// A public repository's open issues, read by the browser from api.github.com (manifest: external.fetch.client). No
// account and no token: GitHub allows 60 such requests an hour from one address, and the answer says so when it is spent.
import { LIMITS } from '../../../../../src/core/audit/types.mjs';
import { clock } from './model.js';

/** How many tickets a check reads when the start names no limit: what the server says, else the contract. @param {any} options @returns {number} */
export const ticketsPerCheck = (options) => options?.limits?.defaultTickets ?? LIMITS.defaultTickets;
const BODY = 6000;

/** A sentence a person can act on. */
export class GithubError extends Error {}

/**
 * At most `max` open issues, the most recently active first, pull requests left out.
 * @param {string} repo owner/name
 * @param {number} max
 * @returns {Promise<{key: string, title: string, body?: string, url?: string}[]>}
 */
export async function openIssues(repo, max) {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&sort=updated&direction=desc&per_page=100`, { headers: { accept: 'application/vnd.github+json' } });
  } catch {
    throw new GithubError('GitHub could not be reached from this browser. Check the connection, or pick a Jira project.');
  }
  if (res.status === 404) throw new GithubError(`There is no public repository at github.com/${repo}. Private ones cannot be read here.`);
  if (res.status === 410) throw new GithubError(`Issues are turned off for github.com/${repo}. Pick a Jira project, or another repository.`);
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    throw new GithubError(`GitHub allows 60 requests an hour from one address, and they are used up${reset ? ` until ${clock(reset * 1000)}` : ''}. A Jira project still works.`);
  }
  if (!res.ok) throw new GithubError(`GitHub answered with an error (${res.status}). Try again in a minute, or pick a Jira project.`);
  const list = await res.json();
  const issues = (Array.isArray(list) ? list : []).filter((i) => i && !i.pull_request && i.number && i.title).slice(0, max);
  if (!issues.length) throw new GithubError(`github.com/${repo} has no open issues to check. Pick a Jira project, or another repository.`);
  return issues.map((i) => ({ key: `#${i.number}`, title: String(i.title), ...(i.body ? { body: String(i.body).slice(0, BODY) } : {}), url: String(i.html_url) }));
}
