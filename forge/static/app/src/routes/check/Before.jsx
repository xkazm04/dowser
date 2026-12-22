// @ts-check
// Before: one question, two inputs, one button. An empty Jira is never a dead end: a repository's own GitHub issues are a
// backlog too, and the recorded check plays without either.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../../api.js';
import { Button, ErrorState } from '../../components/ui.jsx';
import FieldMap, { VerdictMark } from '../../field/FieldMap.jsx';
import { fieldState } from '../../field/state.js';
import { EXAMPLE_TICKETS, EXAMPLE_URL, isExample } from '../../replay/example.js';
import { GithubError, openIssues, ticketsPerCheck } from './github.js';
import { MEANS, ORDER, WORD, clock, day, headline, repoName, sentence, when } from './model.js';

const KEEP = 'dowser.check.last';
/** @returns {{source?: string, repo_url?: string}} */
function remembered() { try { return JSON.parse(localStorage.getItem(KEEP) ?? '{}') ?? {}; } catch { return {}; } }
/** @param {{source: string, repo_url: string}} v */
function remember(v) { try { localStorage.setItem(KEEP, JSON.stringify(v)); } catch { /* storage is off: the server remembers the last run */ } }

const GITHUB = 'github';
const EXAMPLE = 'example';
const PROMISE = 'It only reads: nothing changes in Jira until you confirm it.';

/**
 * Why the live check is not offered now, in words. @param {any} live @param {boolean} recorded
 * @returns {string | undefined}
 */
function closedBecause(live, recorded) {
  if (!live || live.available) return undefined;
  const back = live.resets_at ? `; it is back at ${clock(live.resets_at)}` : '';
  const instead = recorded ? ' Here is a recorded one.' : '';
  if (live.reason === 'quota') return `The live check has used this hour's budget${back}.${instead}`;
  if (live.reason === 'site-limit') return `This site has run its checks for this hour${back}.${instead}`;
  if (live.reason === 'busy') return live.running ? 'A check is running on this site now. One runs at a time, and you can watch it.' : 'A check is running on this site now. One runs at a time.';
  return `The live check is not available right now.${instead}`;
}

/**
 * @param {{options: any, recording: import('../../replay/index.js').Recording | undefined, onOpen: (runId: string, watching?: boolean) => void,
 *   onReplay: () => void, headRef: React.RefObject<HTMLHeadingElement | null>, stopped?: any}} props
 *   `stopped` = the last check, when it stopped early
 */
export function Before({ options, recording, onOpen, onReplay, headRef, stopped }) {
  const o = options.status === 'ready' ? options.data : undefined;
  const closed = closedBecause(o?.live, Boolean(recording));
  const watch = recording && (
    <Button appearance={closed || options.status === 'error' ? 'primary' : 'subtle'} className="dck-watch" onClick={onReplay}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.2 L10.5 6 L2.5 10.8 Z" fill="currentColor" /></svg>
      Watch a recorded check
    </Button>
  );
  return (
    <>
      <section className="dck-hero" aria-labelledby="dck-q">
        <div className="dck-hero__copy">
          <h1 id="dck-q" className="dck-q" tabIndex={-1} ref={headRef}>How much of your backlog is still true?</h1>
          <p className="dck-hero__sub">Claude reads the code for each ticket. A program checks every quote. Dowser puts the proof on the ticket, and you decide.</p>
        </div>
        <Poster recording={recording} />
      </section>

      <div className="dck-ask">
        {options.status === 'error' && <ErrorState what="The backlog check" error={options.error} onRetry={options.reload} />}
        {options.status === 'loading' && (
          <div className="dck-form" role="status" aria-label="Loading your projects">
            <div className="dck-form__fields"><span className="dw-skel dck-skel-field" /><span className="dw-skel dck-skel-field" /><span className="dw-skel dck-skel-btn" /></div>
          </div>
        )}
        {o ? <Form o={o} closed={closed} onOpen={onOpen} reload={options.reload} stopped={stopped} watch={watch} /> : <div className="dck-ask__second"><p className="dck-hint">{PROMISE}</p>{watch}</div>}
      </div>

      <section className="dck-means" aria-label="What each answer means">
        {ORDER.map((v) => (
          <div key={v} className={`dck-mean dck-v--${v}`}>
            <h2 className="dck-mean__h"><VerdictMark verdict={v} />{WORD[v]}</h2>
            <p>{MEANS[v]}</p>
          </div>
        ))}
      </section>
    </>
  );
}

/** The rod over still water: the stage when there is no map to show. @param {{className: string}} props */
export function RodArt({ className }) {
  return (
    <div className={className} aria-hidden="true">
      <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid meet">
        {[190, 146, 104, 66, 32].map((r, i) => <ellipse key={r} cx="200" cy="220" rx={r} ry={r * 0.3} className="dck-ring" style={{ opacity: 0.2 + i * 0.15 }} />)}
        <path d="M200 212 V124 M200 124 L152 46 M200 124 L248 46" className="dck-rod" />
      </svg>
    </div>
  );
}

/** The finished map of the recorded check beside the question: a real result, named as one. */
function Poster({ recording }) {
  const field = useMemo(() => (recording ? { ...fieldState(recording.events), recent: [] } : undefined), [recording]);
  if (!recording || !field) return <RodArt className="dck-poster dck-poster--rest" />;
  const c = field.counts;
  const h = headline(field.tickets.length, field.tickets.length, c);
  return (
    <figure className="dck-poster">
      <div className="dck-poster__map" aria-hidden="true" inert><FieldMap state={field} height={416} legend={false} fade={0.22} /></div>
      <figcaption>{recording.repo}, recorded {day(recording.recorded_at)}: {h.lead.replace(/\.$/, '')}, {[h.number, h.rest].filter(Boolean).join(' ')}</figcaption>
    </figure>
  );
}

/** The two inputs and the one button. */
function Form({ o, closed, onOpen, reload, stopped, watch }) {
  const last = o.last_run;
  const first = useMemo(() => {
    const kept = remembered();
    const known = (/** @type {string | undefined} */ s) => s === GITHUB || o.projects.some((/** @type {any} */ p) => `jira:${p.key}` === s);
    const own = last && !isExample(last) ? last : undefined;
    const fromRun = own && (own.source === 'jira' ? `jira:${own.jira_project}` : GITHUB);
    // a first check starts on the example: a Jira project would still need a repository, the example needs one click
    return { source: /** @type {string} */ ([kept.source, fromRun].find(known) ?? EXAMPLE), repo: /** @type {string | undefined} */ (kept.repo_url ?? own?.repo_url) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [source, setSource] = useState(first.source);
  const [typed, setRepo] = useState(first.repo);
  const [busy, setBusy] = useState(/** @type {'' | 'issues' | 'start'} */ (''));
  const [problem, setProblem] = useState(/** @type {{at: 'repo' | 'form', text: string, none?: boolean} | undefined} */ (undefined));
  const repoRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const project = source.startsWith('jira:') ? source.slice(5) : undefined;
  const example = source === EXAMPLE;
  // the suggested repository belongs to one kind of backlog: a stranger's code would answer nothing about a Jira project
  const repo = example ? EXAMPLE_URL : typed ?? (o.demo.source === (project ? 'jira' : 'github') ? o.demo.repo_url : '');
  const n = example ? Math.min(ticketsPerCheck(o), EXAMPLE_TICKETS.length) : ticketsPerCheck(o);
  const earlier = useEarlier(project);

  async function start(/** @type {React.FormEvent} */ e) {
    e.preventDefault();
    if (busy || closed) return;
    const name = repoName(repo);
    if (!name) { setProblem({ at: 'repo', text: 'Give a public GitHub repository, like https://github.com/owner/name.' }); repoRef.current?.focus(); return; }
    setProblem(undefined);
    const repo_url = `https://github.com/${name}`;
    try {
      let tickets;
      if (example) tickets = EXAMPLE_TICKETS.slice(0, n);
      else if (!project) { setBusy('issues'); tickets = await openIssues(name, n); }
      setBusy('start');
      const r = await call('audit.start', project ? { source: 'jira', jira_project: project, repo_url } : { source: 'github', repo_url, tickets, ...(example ? { example: true } : {}) });
      if (!example) remember({ source, repo_url }); // the next check is meant for a backlog of their own
      onOpen(r.run_id);
    } catch (err) {
      setBusy('');
      if (/** @type {any} */ (err)?.code === 'busy') reload(); // the page then offers to watch the run that won
      setProblem({ at: err instanceof GithubError ? 'repo' : 'form', text: sentence(/** @type {any} */ (err)?.message ?? 'The check could not start'), none: /** @type {any} */ (err)?.code === 'no-tickets' });
    }
  }
  return (
    <form className="dck-form" onSubmit={start} noValidate aria-label="Check a backlog">
      {closed && (
        <div className="dck-closed" role="status">
          <p>{closed}</p>
          {o.live.reason === 'busy' && o.live.running && <Button appearance="primary" onClick={() => onOpen(o.live.running, true)}>Watch it</Button>}
          {o.live.reason === 'busy' && <Button onClick={reload}>Look again</Button>}
        </div>
      )}
      <div className="dck-form__fields">
        <div className="dck-field">
          <label htmlFor="dck-source">Backlog</label>
          <select id="dck-source" className="dw-select dck-input" value={source} onChange={(e) => { setSource(e.target.value); setProblem(undefined); }}>
            {o.projects.length > 0 && (
              <optgroup label="Jira projects">{o.projects.map((/** @type {any} */ p) => <option key={p.key} value={`jira:${p.key}`}>{p.name} ({p.key})</option>)}</optgroup>
            )}
            <optgroup label="Example"><option value={EXAMPLE}>Dowser's own backlog (example)</option></optgroup>
            <optgroup label="GitHub"><option value={GITHUB}>This repository's GitHub issues</option></optgroup>
          </select>
        </div>
        <span className="dck-against" aria-hidden="true">against</span>
        <div className="dck-field dck-field--repo">
          <label htmlFor="dck-repo">Public repository</label>
          <input id="dck-repo" ref={repoRef} className="dw-input dck-input" type="url" inputMode="url" autoComplete="url" spellCheck={false} placeholder="https://github.com/owner/name" value={repo} readOnly={example}
            aria-invalid={problem?.at === 'repo' || undefined} aria-describedby={problem ? 'dck-problem' : 'dck-hint'} onChange={(e) => { setRepo(e.target.value); setProblem(undefined); }} />
        </div>
        <Button appearance="primary" type="submit" className="dck-go" busy={Boolean(busy)} disabled={Boolean(closed)} aria-describedby="dck-hint">
          {busy === 'issues' ? 'Reading the issues' : busy === 'start' ? 'Starting' : 'Check the backlog'}
        </Button>
      </div>
      {problem && <p id="dck-problem" className="dck-problem" role="alert">{problem.text}{problem.none && <> <button type="button" className="dck-inline" onClick={() => { setSource(EXAMPLE); setProblem(undefined); }}>Try Dowser's own backlog</button></>}</p>}
      <div className="dck-ask__second">
      <p id="dck-hint" className="dck-hint">
        {example && `Try it on Dowser's own backlog: ${n} real tickets, some already finished, against its code of 21 December 2026. Nothing changes in your Jira.`}
        {project && `Checks up to ${n} open tickets, the longest untouched first. The next check takes the next ones. ${PROMISE}`}
        {source === GITHUB && `Checks up to ${n} open issues, the most recently active first. ${PROMISE}`}
        {earlier.run && <> Last checked {when(earlier.run.started_at)}. <button type="button" className="dck-inline" onClick={() => onOpen(/** @type {any} */ (earlier).run.id)}>Open that result</button></>}
        {earlier.error && <> The last check of this project could not load: {earlier.error}</>}
      </p>
      {watch}
      </div>
      {stopped && !problem && <p className="dck-hint" role="status">The last check, {when(stopped.started_at)}, stopped early. {sentence(stopped.error?.message)} <button type="button" className="dck-inline" onClick={() => onOpen(stopped.id)}>See what it found</button></p>}
    </form>
  );
}

/** The last finished check of the picked Jira project. @param {string | undefined} project @returns {{run?: any, error?: string}} */
function useEarlier(project) {
  const [found, setFound] = useState(/** @type {{run?: any, error?: string}} */ ({}));
  useEffect(() => {
    let live = true;
    setFound({});
    if (project) {
      call('audit.latest', { jira_project: project }).then(
        (r) => { if (live && r.run?.status === 'done') setFound({ run: r.run }); },
        (e) => { if (live) setFound({ error: sentence(e?.message ?? 'no answer') }); },
      );
    }
    return () => { live = false; };
  }, [project]);
  return found;
}

