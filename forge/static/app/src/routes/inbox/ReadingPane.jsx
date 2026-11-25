// The reading pane (wide layout) and the decision bar it shares with the narrow layout's inline accordion.
import React from 'react';
import { Button, SectionMessage } from '../../components/ui.jsx';
import { SnoozeStep } from './dialogs.jsx';
import { Detail } from './Detail.jsx';
import { Kbd } from './parts.jsx';
import { safeHref } from '../../safeHref.js';

/**
 * "Possibly already in Jira": up to three issues of the inbox's Jira project that look like the same work (numbered: in
 * the Merge dialog `1`-`3` merges into one), and the tickets the card itself cites. Nothing while loading; one quiet line
 * when the search failed or found none.
 * @param {{related: import('./useRelated.js').Related | 'loading' | 'error' | undefined, onRetry: () => void}} props
 */
export function RelatedIssues({ related, onRetry }) {
  if (!related || related === 'loading') return null;
  if (related === 'error') {
    return <p className="dwr-muted dwr-related">Jira could not be searched for look-alikes. <Button compact onClick={onRetry}>Retry</Button></p>;
  }
  const { issues, cited } = related;
  if (!issues.length && !cited.length) return null;
  const link = (/** @type {{key: string, url?: string}} */ i) => (safeHref(i.url) ? <a href={safeHref(i.url)} target="_blank" rel="noreferrer noopener">{i.key}</a> : <span>{i.key}</span>);
  return (
    <section className="dwr-section dwr-related" aria-label="Possibly already in Jira">
      {issues.length > 0 && (
        <>
          <h3 className="dwr-h3">Possibly already in Jira</h3>
          <ol className="dwr-related__list">
            {issues.map((i) => (
              <li key={i.key}>
                {link(i)} {i.title}
                <span className="dwr-muted"> · shares {i.shared.join(', ')}</span>
              </li>
            ))}
          </ol>
          <p className="dwr-muted">Same work? Press <Kbd>m</Kbd> then the number to merge into that issue.</p>
        </>
      )}
      {cited.length > 0 && <p className="dwr-muted">Cited by this proposal: {cited.map((c, n) => <React.Fragment key={c.key}>{n > 0 && ', '}{link(c)}</React.Fragment>)}</p>}
    </section>
  );
}

export function ReadingPane({ current, currentChange, history, onHistoryRetry, paneScroll, snoozeFor, errors, actions, pageCleared = false, related, onRelatedRetry = () => {}, sealed = false, onReveal = () => {} }) {
  return (
    <section className="dwr-pane" aria-label="Selected proposal">
      {current ? (
        <>
          <div className="dwr-pane__scroll" ref={paneScroll}>
            <div className="dwr-pane__in">
              <RelatedIssues related={related} onRetry={onRelatedRetry} />
              <Detail card={current} change={currentChange} history={history} onHistoryRetry={onHistoryRetry} titleId={`dwr-t-${current.ref}`} sealed={sealed} onReveal={onReveal} />
            </div>
          </div>
          <Decide card={current} snoozing={snoozeFor === current.ref} error={errors[current.ref]} actions={actions} />
        </>
      ) : <p className="dwr-pane__none">{pageCleared ? 'Every listed proposal is decided. Load more for the next ones.' : 'Select a proposal to read it.'}</p>}
    </section>
  );
}

export function Decide({ card, snoozing, error, actions, sticky = false }) {
  const isOpen = card.status === 'open';
  return (
    <div className={`dwr-decide${sticky ? ' dwr-decide--sticky' : ''}`}>
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
      {isOpen && !snoozing && (
        <div className="dwr-decide__row" role="group" aria-label={`Decide ${card.ref}`}>
          <Button appearance="primary" onClick={() => actions.accept(card)} aria-keyshortcuts="a">Accept <Kbd>a</Kbd></Button>
          <Button onClick={() => actions.merge(card)} aria-keyshortcuts="m">Merge <Kbd>m</Kbd></Button>
          <Button onClick={() => actions.reject(card)} aria-keyshortcuts="r">Reject <Kbd>r</Kbd></Button>
          <Button onClick={() => actions.snooze(card)} aria-keyshortcuts="s">Snooze <Kbd>s</Kbd></Button>
          {actions.ask && <Button appearance="subtle" onClick={() => actions.ask(card)} aria-keyshortcuts="q">Ask for proof <Kbd>q</Kbd></Button>}
          <span className="dwr-spacer" />
          <span className="dwr-decide__hint"><Kbd>j</Kbd><Kbd>k</Kbd> move <Kbd>x</Kbd> check</span>
        </div>
      )}
      {isOpen && snoozing && (
        <SnoozeStep cardRef={card.ref} onSubmit={(note, until) => actions.snoozeSubmit(card, note, until)} onCancel={actions.snoozeCancel} />
      )}
      {!isOpen && <p className="dwr-decide__done">Already decided.</p>}
    </div>
  );
}
