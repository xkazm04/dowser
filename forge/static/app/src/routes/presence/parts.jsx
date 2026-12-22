// The pieces the three Jira surfaces share: the verdict, a quote as code, the live stage, the repository form and the
// two quiet states (waiting, not answering).
import React, { useId, useState } from 'react';
import { router } from '@forge/bridge';
import { Button } from '../../components/ui.jsx';
import { formatDate, plural, relativeTime } from '../../components/labels.js';
import { VERDICT, codeUrl, quoteLines, repoName, verdictOf } from './verdicts.js';
import '../../field/field.css';
import './presence.css';

/** @typedef {import('./useCheck.js').Result} Result */
/** @typedef {import('./useCheck.js').Live} Live */
/** @typedef {import('./useCheck.js').Quote} Quote */

/** @param {{verdict: string, size?: number}} p */
export function Glyph({ verdict, size = 24 }) {
  const v = verdictOf(verdict);
  return (
    <svg className="pz-glyph" data-verdict={v} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="8" />
      <path d={VERDICT[v].glyph} />
    </svg>
  );
}

/** A path that may break after each slash, never in the middle of a name when it can help it. @param {{path: string}} p */
export function Path({ path }) {
  const parts = path.split('/');
  return <>{parts.map((p, i) => <React.Fragment key={i}>{i > 0 && <>/<wbr /></>}{i === parts.length - 1 ? <b>{p}</b> : p}</React.Fragment>)}</>;
}

/** A link out of Jira's frame. @param {{href?: string, children: React.ReactNode, className?: string, label?: string}} p */
export function Out({ href, children, className, label }) {
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer noopener" aria-label={label}
      onClick={(e) => { e.preventDefault(); router.open(href).catch(() => window.open(href, '_blank', 'noopener')); }}>{children}</a>
  );
}

/** The verdict in one glance: shape, word, one line. @param {{result: Result, as?: 'h1' | 'h2', live?: boolean}} p */
export function VerdictHead({ result, as: H = 'h2', live = false }) {
  const v = verdictOf(result.verdict);
  return (
    <div className={`pz-verdict${live ? ' pz-verdict--new' : ''}`} data-verdict={v} role="status">
      <Glyph verdict={v} size={28} />
      <div className="pz-verdict__text">
        <H className="pz-verdict__word">{VERDICT[v].word}</H>
        {result.headline && <p className="pz-verdict__line">{result.headline}</p>}
      </div>
    </div>
  );
}

/** Lines of the file, as they stand in it. @param {{quote: Quote, repoUrl?: string, sha?: string}} p */
export function CodeQuote({ quote, repoUrl, sha }) {
  const href = codeUrl(repoUrl, sha, quote);
  return (
    <figure className="pz-code">
      <figcaption className="pz-code__at">
        <Out href={href} label={href ? `${quote.path}, line ${quote.line}, on GitHub` : undefined}><Path path={quote.path} />:{quote.line}</Out>
      </figcaption>
      <pre className="pz-code__lines">
        {quoteLines(quote).map((l) => <span className="pz-code__row" key={l.n}><span className="pz-code__n" aria-hidden="true">{l.n}</span><code>{l.text || ' '}</code></span>)}
      </pre>
    </figure>
  );
}

/** Quotes a program looked for and did not find. @param {{quotes: Quote[]}} p */
export function StruckQuotes({ quotes }) {
  if (!quotes.length) return null;
  return (
    <ul className="pz-struck" aria-label="Struck quotes">
      {quotes.map((q, i) => (
        <li key={i}>
          <s>{q.text.trim().split('\n')[0]}</s>
          <span>Struck: not found in {q.path}</span>
        </li>
      ))}
    </ul>
  );
}

/** What was proven, in one line under the quotes. @param {{result: Result}} p */
export function ProofLine({ result }) {
  const kept = result.quotes.length;
  const bits = [];
  if (kept) bits.push(kept === 1 ? 'A program found this quote in the file.' : kept === 2 ? 'A program found both quotes in the code.' : `A program found all ${kept} quotes in the code.`);
  if (result.struck) bits.push(`${plural(result.struck, kept ? 'more quote' : 'quote')} ${result.struck === 1 ? 'was' : 'were'} struck: not in the file.`);
  if (!kept && !result.struck) bits.push('No line of code settles this ticket.');
  if (kept && result.confidence === 'low') bits.push('The evidence is thin, so read it before you act.');
  return <p className="pz-note">{bits.join(' ')}</p>;
}

const APPLIED = { close: 'Closed with this proof', comment: 'Proof added as a comment', create: 'Issue created' };
/** When and where it was checked. @param {{result: Result, children?: React.ReactNode}} p */
export function Checked({ result, children }) {
  const repo = repoName(result.repo_url);
  const a = result.applied;
  return (
    <div className="pz-foot">
      <p className="pz-note">
        {a && <><strong>{APPLIED[a.as]} {relativeTime(a.at)}.</strong>{' '}</>}
        Checked <span title={result.at ? formatDate(result.at) : undefined}>{result.at ? relativeTime(result.at) : 'just now'}</span>
        {repo && <> in <Out href={/^https:/.test(result.repo_url ?? '') ? result.repo_url : undefined}>{repo}</Out></>}
        {result.sha && /^[0-9a-f]{7,}$/i.test(result.sha) && <> at <code>{result.sha.slice(0, 7)}</code></>}
      </p>
      {children}
    </div>
  );
}

/**
 * What the check did for this ticket, step by step, in words.
 * @param {Live | undefined} live @param {string | undefined} key
 * @returns {{id: number, verb: string, what?: string, path?: string, tail?: string, struck?: boolean, agent?: number}[]}
 */
export function stepsOf(live, key) {
  /** @type {ReturnType<typeof stepsOf>} */
  const out = [];
  for (const e of live?.events ?? []) {
    if (e.type === 'run.started') out.push({ id: e.seq, verb: 'Fetching', what: `the code of ${e.data.repo}` });
    else if (e.type === 'repo.mapped') out.push({ id: e.seq, verb: 'Mapped', what: `${e.data.total_files.toLocaleString('en-GB')} files` });
    else if (!('key' in e.data) || (key && e.data.key !== key)) continue;
    else if (e.type === 'ticket.assigned') out.push({ id: e.seq, agent: e.data.agent, verb: 'Reading', what: 'the ticket' });
    else if (e.type === 'code.searched') out.push({ id: e.seq, agent: e.data.agent, verb: 'Searching', what: `“${e.data.query}”`, tail: e.data.hits ? plural(e.data.hits, 'hit') : 'no hits' });
    else if (e.type === 'code.read') out.push({ id: e.seq, agent: e.data.agent, verb: 'Reading', path: e.data.path, tail: `lines ${e.data.from} to ${e.data.to}` });
    else if (e.type === 'quote.checked') out.push({ id: e.seq, agent: e.data.agent, verb: e.data.held ? 'Quote found' : 'Quote struck', path: e.data.path, tail: e.data.held ? `line ${e.data.line}` : 'not in the file', struck: !e.data.held });
  }
  return out;
}

/** The step the check is on. @param {{step?: ReturnType<typeof stepsOf>[number], quiet?: boolean}} p */
export function NowLine({ step, quiet = false }) {
  return (
    <div className="pz-now">
      <span className="pz-orb" aria-hidden="true">{step?.agent ?? ''}</span>
      <div className="pz-now__text">
        <span className="pz-now__verb">{step?.agent ? `Agent ${step.agent}` : 'Dowser'}<span> · {step ? step.verb.toLowerCase() : 'starting the check'}</span></span>
        <span className="pz-now__what">{step?.path ? <Path path={step.path} /> : step?.what ?? 'Waiting for an agent'}</span>
        <span className="pz-now__tail">{quiet ? 'No news for a while. Still waiting for the check.' : step?.tail ?? ' '}</span>
      </div>
    </div>
  );
}

/** The steps before this one, newest first. @param {{steps: ReturnType<typeof stepsOf>, max: number}} p */
export function Trail({ steps, max }) {
  return (
    <ol className="pz-trail" style={{ minHeight: max * 20 }}>
      {steps.slice(0, -1).slice(-max).reverse().map((s) => (
        <li key={s.id} data-struck={s.struck || undefined}><span>{s.verb}</span><span className="pz-trail__what">{s.path ? s.path.split('/').pop() : s.what}{s.tail ? `, ${s.tail}` : ''}</span></li>
      ))}
    </ol>
  );
}

/** The check at work, small enough for the issue's right column. @param {{live?: Live, issueKey?: string, onReconnect: () => void}} p */
export function LiveStage({ live, issueKey, onReconnect }) {
  const steps = stepsOf(live, issueKey);
  const struck = live?.field.tickets.find((t) => t.key === issueKey)?.struck ?? [];
  return (
    <section className="pz-stage" aria-label="Check in progress">
      <p className="dw-visually-hidden" role="status">Checking this ticket against the code.</p>
      <NowLine step={steps[steps.length - 1]} quiet={live?.quiet} />
      <Trail steps={steps} max={3} />
      <StruckQuotes quotes={struck.slice(-2)} />
      {live?.lost && <Lost onReconnect={onReconnect} />}
    </section>
  );
}

/** The page cannot reach a check that may well be running. @param {{onReconnect: () => void}} p */
export function Lost({ onReconnect }) {
  return (
    <div className="pz-lost" role="alert">
      <p>Dowser cannot reach the check right now. It may still be running.</p>
      <Button compact onClick={onReconnect}>Try again</Button>
    </div>
  );
}

/** @param {{onCheck: (url: string) => void, problem?: string, initial?: string, onCancel?: () => void}} p */
export function RepoForm({ onCheck, problem, initial = '', onCancel }) {
  const [url, setUrl] = useState(initial);
  const id = useId();
  return (
    <form className="pz-form" onSubmit={(e) => { e.preventDefault(); if (url.trim()) onCheck(url.trim()); }}>
      <label htmlFor={id}>Public GitHub repository</label>
      <input id={id} className="dw-input" type="text" inputMode="url" autoComplete="url" spellCheck={false} required placeholder="https://github.com/owner/name"
        value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-p` : undefined} />
      {problem && <p className="pz-problem" id={`${id}-p`} role="alert">{problem}</p>}
      <div className="pz-actions">
        <Button type="submit" appearance="primary">Check this ticket</Button>
        {onCancel && <Button appearance="subtle" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** @param {{what: string, error: any, onRetry: () => void}} p */
export function NotLoaded({ what, error, onRetry }) {
  return (
    <div className="pz-failed" role="alert">
      <h2>{what} could not load</h2>
      <p>{String(error?.message ?? 'Dowser did not answer.')}</p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  );
}

/** The backlog check's own page. */
export const openCheckPage = () => { router.navigate({ target: 'module', moduleKey: 'dowser-inbox', path: '/check' }).catch(() => {}); };
