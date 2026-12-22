// One ticket's check, as the issue surfaces see it: the stored verdict (audit.issue), a new check (audit.check), and the
// live one read event by event (audit.events) through the field map's own reducer. A verdict already held is never
// taken away by a failure: the failure becomes a note beside it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as bridge from '@forge/bridge';
import { call } from '../../api.js';
import { applyEvent, emptyField } from '../../field/state.js';
import { adfBlocks } from './verdicts.js';

/**
 * @typedef {import('../../../../../src/core/audit/types.mjs').AuditEvent} AuditEvent
 * @typedef {import('../../../../../src/core/audit/types.mjs').Quote} Quote
 * @typedef {import('../../../../../src/core/audit/types.mjs').Item} Item
 * @typedef {import('../../../../../src/core/audit/types.mjs').Run} Run
 * @typedef {import('../../field/state.js').FieldState} FieldState
 * @typedef {{run_id: string, field: FieldState, events: AuditEvent[], over: boolean, lost: boolean, quiet: boolean, error?: string}} Live
 *   `over`: the run ended. `lost`: the page cannot reach the run. `quiet`: no new event for a while.
 * @typedef {{verdict: string, title?: string, headline?: string, confidence?: string, quotes: Quote[], struck: number, struckQuotes: Quote[],
 *   applied?: Item['applied'], at?: string, repo_url?: string, sha?: string}} Result
 * @typedef {'loading' | 'error' | 'norepo' | 'unchecked' | 'running' | 'done' | 'failed'} Phase
 */

const POLL_MS = 1000;
const QUIET_MS = 45_000;
const GIVE_UP = 5; // failed polls in a row (about 25 seconds with the back-off) before the page says so

/** @param {unknown} e */
const said = (e) => String(/** @type {any} */ (e)?.message ?? 'Something went wrong.');

/**
 * @param {{issueKey?: string, freshMs?: number}} o  `freshMs`: start by itself when no verdict is younger than this
 */
export function useCheck({ issueKey, freshMs }) {
  const subject = useMemo(() => (issueKey ? { issue_key: issueKey } : {}), [issueKey]);
  const [stored, setStored] = useState(/** @type {{status: 'loading' | 'ready' | 'error', item?: Item, run?: Run, repo_url?: string, error?: any}} */ ({ status: 'loading' }));
  const [live, setLive] = useState(/** @type {Live | undefined} */ (undefined));
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [typed, setTyped] = useState('');
  const auto = useRef(false);
  const asked = useRef(0);

  const start = useCallback(async (/** @type {string} */ repo = '') => {
    setStarting(true);
    setProblem('');
    setLive(undefined);
    try {
      const { run_id } = await call('audit.check', { ...subject, ...(repo ? { repo_url: repo } : {}) });
      if (repo) setTyped(repo);
      setLive({ run_id, field: emptyField(), events: [], over: false, lost: false, quiet: false });
    } catch (e) {
      setProblem(said(e));
    } finally { setStarting(false); }
  }, [subject]);

  /** @type {(quietly?: boolean) => Promise<void>} */
  const load = useCallback(async (quietly = false) => {
    const mine = ++asked.current;
    if (!quietly) setStored({ status: 'loading' });
    try {
      const r = await call('audit.issue', subject);
      if (mine !== asked.current) return;
      setStored({ status: 'ready', ...r });
      if (quietly) return;
      if (r.run && (r.run.status === 'queued' || r.run.status === 'running') && !r.item?.verdict) {
        setLive({ run_id: r.run.id, field: emptyField(), events: [], over: false, lost: false, quiet: false });
      } else if (freshMs !== undefined && r.repo_url && !auto.current) {
        const age = Date.now() - Date.parse(r.run?.finished_at ?? '');
        if (!r.item?.verdict || !(age < freshMs)) { auto.current = true; start(); }
      }
    } catch (error) {
      if (mine === asked.current && !quietly) setStored({ status: 'error', error });
    }
  }, [subject, freshMs, start]);
  useEffect(() => { load(); return () => { asked.current += 1; }; }, [load]);

  const runId = live?.run_id;
  useEffect(() => {
    if (!runId) return undefined;
    let stopped = false;
    let after = 0;
    let fails = 0;
    let heard = Date.now();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const put = (/** @type {(l: Live) => Live} */ f) => setLive((l) => (l && l.run_id === runId ? f(l) : l));
    async function tick() {
      let wait = POLL_MS;
      try {
        /** @type {{events: AuditEvent[], status: string, next: number}} */
        const r = await call('audit.events', { run_id: /** @type {string} */ (runId), after });
        if (stopped) return;
        const first = after === 0;
        fails = 0;
        after = Math.max(after, r.next ?? 0);
        if (r.events.length) heard = Date.now();
        const end = r.events.find((e) => e.type === 'run.finished' || e.type === 'run.failed');
        const over = Boolean(end) || ((r.status === 'done' || r.status === 'failed') && !r.events.length);
        const quiet = !over && Date.now() - heard > QUIET_MS;
        const failed = end?.type === 'run.failed' ? end.data.message : over && r.status === 'failed' ? 'The check stopped before it reached a verdict.' : undefined;
        put((l) => ({
          ...l, over, quiet, lost: false,
          field: r.events.reduce(applyEvent, first ? emptyField() : l.field),
          events: first ? r.events : [...l.events, ...r.events],
          ...(failed ? { error: failed } : {}),
        }));
        if (over) { load(true); return; }
        if (r.events.length > 50) wait = 0; // a run already under way arrives in pages
      } catch {
        if (stopped) return;
        fails += 1;
        if (fails >= GIVE_UP) { put((l) => ({ ...l, lost: true })); return; }
        wait = Math.min(POLL_MS * 2 ** fails, 10_000);
      }
      timer = setTimeout(tick, wait);
    }
    tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [runId, attempt, load]);

  const ticket = live?.field.tickets.find((t) => t.key === issueKey) ?? (live?.field.tickets.length === 1 ? live.field.tickets[0] : undefined);
  const repoUrl = typed || stored.run?.repo_url || stored.repo_url;
  const same = live && stored.run?.id === live.run_id ? stored.run : undefined;
  const ref = live?.events.find((e) => e.type === 'run.started');
  const sha = live ? same?.head_sha ?? (ref?.type === 'run.started' ? ref.data.ref : undefined) : stored.run?.head_sha;
  /** @type {Result | undefined} */
  let result;
  if (live && ticket?.verdict) {
    result = { verdict: ticket.verdict, title: ticket.title, quotes: ticket.quotes ?? [], struck: ticket.struck.length, struckQuotes: ticket.struck };
    if (ticket.headline) result.headline = ticket.headline;
    if (ticket.confidence) result.confidence = ticket.confidence;
    if (same?.finished_at) result.at = same.finished_at;
  } else if (stored.item?.verdict) {
    const i = stored.item;
    result = { verdict: /** @type {string} */ (i.verdict), title: i.title, quotes: i.quotes ?? [], struck: i.struck ?? 0, struckQuotes: [] };
    if (i.headline) result.headline = i.headline;
    if (i.confidence) result.confidence = i.confidence;
    if (i.applied) result.applied = i.applied;
    const at = stored.run?.finished_at ?? stored.run?.started_at;
    if (at) result.at = at;
  }
  if (result && repoUrl) result.repo_url = repoUrl;
  if (result && sha) result.sha = sha;

  const underWay = Boolean(starting || (live && !live.over && !ticket?.verdict));
  const ended = live?.over && !ticket?.verdict ? live.error ?? 'The check ended without a verdict for this ticket.' : '';
  const before = !live && !result && stored.run?.status === 'failed' ? stored.run.error?.message ?? '' : '';
  /** @type {Phase} */
  const phase = underWay ? 'running' : stored.status === 'loading' ? 'loading' : result ? 'done' : ended ? 'failed'
    : stored.status === 'error' ? 'error' : repoUrl ? 'unchecked' : 'norepo';
  return {
    phase, result, live, repoUrl, title: ticket?.title ?? stored.item?.title, error: stored.error, runId: live?.run_id ?? stored.run?.id,
    /** why the newest attempt gave no verdict, in one sentence */
    problem: problem || ended || before,
    start, reload: () => { load(); }, reconnect: () => { setLive((l) => (l ? { ...l, lost: false } : l)); setAttempt((n) => n + 1); },
  };
}

/**
 * The finished map of a stored run, rebuilt from its events; undefined until it is here, and for good when it cannot be
 * read (the surfaces then show the verdict without the map).
 * @param {string | undefined} runId
 */
export function useRunField(runId) {
  const [field, setField] = useState(/** @type {FieldState | undefined} */ (undefined));
  useEffect(() => {
    let stopped = false;
    setField(undefined);
    if (!runId) return undefined;
    (async () => {
      let state = emptyField();
      let after = 0;
      for (let page = 0; page < 40; page++) {
        const r = await call('audit.events', { run_id: runId, after });
        if (stopped) return;
        if (!r.events.length) break;
        state = r.events.reduce(applyEvent, state);
        after = r.next;
        if (state.status === 'done' || state.status === 'failed') break;
      }
      if (state.files.length) setField(state);
    })().catch(() => {});
    return () => { stopped = true; };
  }, [runId]);
  return field;
}

/**
 * What the ticket asks, read from Jira as the person looking at it. `missing` when Jira does not answer.
 * @param {string | undefined} issueKey
 */
export function useTicketText(issueKey) {
  const [t, setT] = useState(/** @type {{status: 'loading' | 'ready' | 'missing', title?: string, blocks: ReturnType<typeof adfBlocks>}} */ ({ status: 'loading', blocks: [] }));
  useEffect(() => {
    let stopped = false;
    // read off the namespace: the local stand-in for the bridge has no product fetch
    const ask = /** @type {any} */ (bridge).requestJira;
    if (!issueKey || typeof ask !== 'function') { setT({ status: 'missing', blocks: [] }); return undefined; }
    (async () => {
      const res = await ask(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=summary,description`, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { fields } = await res.json();
      if (!stopped) setT({ status: 'ready', title: fields?.summary, blocks: adfBlocks(fields?.description) });
    })().catch(() => { if (!stopped) setT({ status: 'missing', blocks: [] }); });
    return () => { stopped = true; };
  }, [issueKey]);
  return t;
}
