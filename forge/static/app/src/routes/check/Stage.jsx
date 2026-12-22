// @ts-check
// During: the map at full width, the counts growing above it, one live line, and every ticket settling into its colour.
import React from 'react';
import { Button } from '../../components/ui.jsx';
import FieldMap, { VerdictMark } from '../../field/FieldMap.jsx';
import { ORDER, WORD, doing, liveLine, span, ticks } from './model.js';

/** Silence that needs a word. The server ends a run that shows no sign of life, so one it calls running is only waiting. */
const QUIET = 15_000;
const WAITING = "Waiting for the model. A pause like this is usually Atlassian's per-minute limit, and the check goes on by itself.";
/** A skipped wait of the recording that is long enough to name. */
const NAMED = 10_000;

/**
 * @param {{field: import('../../field/state.js').FieldState, repo: string, of: string, height: number, headRef: React.RefObject<HTMLHeadingElement | null>,
 *   elapsed?: number, quiet?: number, skipping?: number, trouble?: {message: string, next: number}, onRetry?: () => void, opening?: boolean, queued?: boolean, now: number, live: boolean}} props
 */
export function During({ field, repo, of, height, headRef, elapsed, quiet = 0, skipping = 0, trouble, onRetry, opening, queued, now, live }) {
  const total = field.tickets.length;
  const checked = field.tickets.filter((t) => t.verdict).length;
  const struck = quiet <= QUIET && skipping <= NAMED && field.last?.type === 'quote.checked' && !field.last.data.held;
  const waiting = live && !trouble && !opening && !queued && quiet > QUIET;
  const line = waiting ? WAITING : skipping > NAMED ? `Skipping a wait of ${span(skipping)} for the model.` : opening && !field.last ? `Opening the check of ${repo || 'the repository'}.` : queued && !field.last ? 'In line. The check starts in a few seconds.' : liveLine(field, repo);
  return (
    <>
      <section className="dck-stage" aria-labelledby="dck-now">
        <div className="dck-top">
          <div className="dck-top__now">
            <h1 id="dck-now" className="dck-now" tabIndex={-1} ref={headRef}>
              {total ? <><strong>{checked}</strong> of {total} tickets checked</> : <>Reading {repo || 'the repository'}</>}
            </h1>
            <p className="dck-facts">
              <span>{repo}</span>{of && <span>{of}</span>}{field.totalFiles > 0 && <span>{field.totalFiles.toLocaleString('en-GB')} files</span>}
              {elapsed !== undefined && <span className="dck-time">{ticks(elapsed)}</span>}
            </p>
          </div>
          <dl className="dck-counts" aria-label="Answers so far">
            {ORDER.map((v) => (
              <div key={v} className={`dck-count dck-v--${v}${field.counts[v] ? '' : ' dck-count--none'}`}>
                <dt><VerdictMark verdict={v} />{WORD[v]}</dt>
                <dd key={field.counts[v]}>{field.counts[v]}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="dck-map"><FieldMap state={field} height={height} legend={false} /></div>
        <p className={`dck-line${struck ? ' dck-line--struck' : ''}`}><span className="dck-line__pulse" aria-hidden="true" />{line}</p>
        <span className="dck-progress" aria-hidden="true"><span style={{ transform: `scaleX(${total ? checked / total : 0})` }} /></span>
      </section>

      {trouble && (
        <div className="dck-note dck-note--warn" role="status">
          <p>Dowser cannot reach the check right now: {trouble.message} The check itself goes on. Trying again{trouble.next > now ? ` in ${Math.ceil((trouble.next - now) / 1000)} s` : ''}.</p>
          <Button onClick={onRetry}>Try now</Button>
        </div>
      )}
      <p className="dw-visually-hidden" role="status">{waiting ? WAITING : ''}</p>
      <Rail field={field} />
      {live && !trouble && <p className="dck-leave">You can leave this page. The check goes on, and it is here when you come back.</p>}
    </>
  );
}

/** Every ticket: waiting, then who reads what, then its answer. @param {{field: import('../../field/state.js').FieldState}} props */
function Rail({ field }) {
  if (!field.tickets.length) {
    return <div className="dck-rail" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i} className="dw-skel dck-tile dck-tile--skel" />)}</div>;
  }
  return (
    <ol className="dck-rail" aria-label="Tickets">
      {field.tickets.map((t) => {
        const at = t.verdict ? undefined : doing(field, t.key);
        return (
          <li key={t.key} className={`dck-tile${t.verdict ? ` dck-tile--done dck-v--${t.verdict}` : at ? ' dck-tile--on' : ''}`}>
            <span className="dck-tile__top"><span className="dck-key">{t.key}</span>
              {t.verdict && <span className="dck-tile__word">{WORD[t.verdict]}<VerdictMark verdict={t.verdict} /></span>}
              {at && <span className="dck-agent"><i aria-hidden="true">{at.agent}</i><span>{at.text}</span></span>}
              {!t.verdict && !at && <span className="dck-tile__wait">Waiting</span>}
            </span>
            <span className="dck-tile__title" title={t.title}>{t.title}</span>
          </li>
        );
      })}
    </ol>
  );
}
