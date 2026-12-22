// @ts-check
// The example backlog: a first check that works on a site with no tickets. example-backlog.json holds 12 tickets of
// Dowser's own backlog, key, title and text copied unchanged from recorded-run.json, and the page sends them to a live
// check of Dowser's public repository. Nothing is prepared: Claude reads the code again each time, and the answers may
// differ from the recording's.
//
// We picked the 12, for short titles that make sense without knowing Dowser, and so that both finished and unfinished work
// is among them: the recorded run called 6 of these 12 already done. It is an example, not a measurement (that one is
// tools/audit-eval/README.md). The file does not say which 5, so nothing on the page can give it away.
import example from './example-backlog.json';

export const EXAMPLE_URL = example.repo_url;
export const EXAMPLE_REPO = EXAMPLE_URL.replace('https://github.com/', '');
/** @type {{key: string, title: string, body: string}[]} */
export const EXAMPLE_TICKETS = example.tickets;
const KEYS = new Set(EXAMPLE_TICKETS.map((t) => t.key));

/**
 * Whether a run is a check of the example. A stored run names only its repository; with its tickets the answer is exact.
 * @param {{source?: string, repo?: string} | undefined} run @param {{key: string}[]} [tickets]
 */
export const isExample = (run, tickets) => run?.source === 'github' && run.repo?.toLowerCase() === EXAMPLE_REPO.toLowerCase() && (!tickets?.length || tickets.every((t) => KEYS.has(t.key)));
