// The queue list: the bulk bar over the checked rows, the rows grouped by push (with the narrow layout's inline
// accordion under the selected row), each group in the server's order - MVPs pinned first (marked), ranked by the
// stored score, unscored after, then the reserve collapsed as "N in reserve" - and "Load more".
import React, { useState } from 'react';
import { Button, Lozenge, SectionMessage } from '../../components/ui.jsx';
import { CHANGE_LABELS, MACHINE_DECIDER, STATUS_APPEARANCE, STATUS_LABELS, changeOf, plural } from '../../components/labels.js';
import { SnoozeStep } from './dialogs.jsx';
import { Detail } from './Detail.jsx';
import { CodeMark, Kbd, LENS_SHORT, LensDot, RowSignals } from './parts.jsx';
import { Decide } from './ReadingPane.jsx';
import { shortWhen } from './Toolbar.jsx';
import { SampleChip } from '../../components/SampleStrip.jsx';

const CHANGE_SHORT = { new: 'New', grew: 'Grew', reopened: 'Reopened' };

export function InboxList({
  visible, leaving, checked, checkedVisible, byRef, focusRef, wide, expanded, history, onHistoryRetry, errors, step, dispatch,
  actions, open, deferSnooze, select, rowEls, next, moreState, loadMore,
}) {
  const snoozing = step?.kind === 'card' ? step.ref : '';
  return (
    <section className="dwr-list" aria-label="Proposals">
      {checkedVisible.length > 0 && (
        <BulkBar checkedVisible={checkedVisible} byRef={byRef} bulkStep={step?.kind === 'bulk'} dispatch={dispatch} open={open} deferSnooze={deferSnooze}
          onCancelled={() => requestAnimationFrame(() => rowEls.current[focusRef]?.focus())} />
      )}
      {visible.map((g) => {
        const row = (card) => (
          <Row
            key={card.ref} card={card} group={g} leaving={leaving.has(card.ref)} current={card.ref === focusRef}
            checked={checked.has(card.ref)} onToggle={() => dispatch({ type: 'toggle', card })} onSelect={() => select(card.ref)}
            rowRef={(el) => { rowEls.current[card.ref] = el; }}
          >
            {!wide && card.ref === focusRef && expanded && !leaving.has(card.ref) && (
              <div className="dwr-inline">
                <Detail card={card} change={changeOf(card, g)} history={history} onHistoryRetry={onHistoryRetry} titleId={`dwr-t-${card.ref}`} />
                <Decide card={card} snoozing={snoozing === card.ref} error={errors[card.ref]} actions={actions} sticky />
              </div>
            )}
          </Row>
        );
        // the server orders the group: each lens's MVP first, ranked by the stored score, unscored, then reserve
        const ranked = g.items.filter((c) => c.band !== 'reserve');
        const reserve = g.items.filter((c) => c.band === 'reserve');
        return (
          <section key={g.run_id} className="dwr-group" aria-labelledby={`dwr-g-${g.run_id}`}>
            <GroupHead group={g} leaving={leaving} />
            <ul className="dwr-rows">{ranked.map(row)}</ul>
            {reserve.length > 0 && <Reserve cards={reserve} focusRef={focusRef}>{reserve.map(row)}</Reserve>}
          </section>
        );
      })}
      {next && (
        <div className="dwr-more-rows">
          <Button onClick={loadMore} busy={moreState === 'loading'}>Load more</Button>
          {moreState !== 'idle' && moreState !== 'loading' && (
            <SectionMessage appearance="error"><p>{moreState} <Button compact onClick={loadMore}>Retry</Button></p></SectionMessage>
          )}
        </div>
      )}
    </section>
  );
}

function BulkBar({ checkedVisible, byRef, bulkStep, dispatch, open, deferSnooze, onCancelled }) {
  return (
    <div className="dwr-bulk" role="region" aria-label="Bulk actions">
      <strong>{checkedVisible.length} checked</strong>
      <Button appearance="danger" compact onClick={() => open('reject', checkedVisible)}>Reject <Kbd>r</Kbd></Button>
      <Button compact onClick={() => dispatch({ type: 'openSnooze', bulk: true })}>Snooze <Kbd>s</Kbd></Button>
      <span className="dwr-spacer" />
      <Button appearance="subtle" compact onClick={() => dispatch({ type: 'clearChecked' })}>Clear</Button>
      {bulkStep && (
        <SnoozeStep
          cardRef="bulk" label={plural(checkedVisible.length, 'proposal')} withNote={false}
          onSubmit={(_, until) => deferSnooze(checkedVisible.map((r) => byRef.get(r)), '', until)} onCancel={() => { dispatch({ type: 'closeSnooze' }); onCancelled(); }}
        />
      )}
    </div>
  );
}

/**
 * The push's reserve: verified and scored, but over the run's cap. Collapsed as "N in reserve"; it opens by click, and
 * by itself while the keyboard selection is on one of its rows (j/k walks every row, reserve included).
 */
function Reserve({ cards, focusRef, children }) {
  const [open, setOpen] = useState(false);
  const holdsFocus = cards.some((c) => c.ref === focusRef);
  return (
    <details className="dwr-reserve" open={open || holdsFocus} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="dwr-reserve__sum">
        {cards.length} in reserve <span className="dwr-muted">· found and verified, over this scan's budget</span>
      </summary>
      <ul className="dwr-rows">{children}</ul>
    </details>
  );
}

function GroupHead({ group, leaving }) {
  const counts = { new: 0, grew: 0, reopened: 0 };
  for (const c of group.items) if (c.status === 'open' && !leaving.has(c.ref)) counts[changeOf(c, group)] += 1;
  const bits = Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${CHANGE_LABELS[k].toLowerCase()}`);
  return (
    <h2 className="dwr-group__head" id={`dwr-g-${group.run_id}`} title={group.linked ? 'The proposal the link points to. It moves into its push when Load more reaches that page.' : group.head_sha ? `Scanned at ${group.head_sha.slice(0, 7)}, run ${group.run_id}` : `Run ${group.run_id}`}>
      <span>{group.linked ? 'Linked proposal, from a later page' : `Push of ${shortWhen(group.at)}`}</span>
      {bits.length > 0 && <span className="dwr-group__counts">{bits.join(' · ')}</span>}
    </h2>
  );
}

function Row({ card, group, leaving, current, checked, onToggle, onSelect, rowRef, children }) {
  const isOpen = card.status === 'open';
  const change = isOpen ? (card.reopened ? 'reopened' : changeOf(card, group)) : undefined;
  return (
    <li className={`dwr-item${leaving ? ' dwr-item--leaving' : ''}`} aria-hidden={leaving || undefined}>
      <div className="dwr-item__inner">
        <div className={`dwr-row dwr-row--${card.lens}${current ? ' dwr-row--current' : ''}${checked ? ' dwr-row--checked' : ''}`}>
          <span className="dwr-row__check">
            {isOpen && (
              <input type="checkbox" className="dwr-checkbox" checked={checked} onChange={onToggle} aria-label={`Check ${card.ref}`} />
            )}
          </span>
          <button type="button" className="dwr-row__main" ref={rowRef} onClick={onSelect} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1}>
            <span className="dwr-row__title">{card.title}</span>
            <span className="dwr-row__meta">
              <span className="dwr-row__id">
                <LensDot lens={card.lens} />
                <span className="dwr-ref">{card.ref}</span>
                <span className="dwr-row__lens">{LENS_SHORT[card.lens] ?? card.lens}</span>
                {card.sample && <SampleChip />}
                {card.mvp && <span className="dwr-mark dwr-mark--mvp" title={`The top proposal of the ${LENS_SHORT[card.lens] ?? card.lens} lens in this scan`}>Top pick</span>}
                {change && <span className={`dwr-mark dwr-mark--${change}`}>{CHANGE_SHORT[change]}</span>}
                <CodeMark card={card} />
                {card.pretriaged_by === MACHINE_DECIDER && <span className="dwr-mark dwr-mark--machine" title="Agent pre-checked: the scan's trust in this kind of proposal let it skip the pre-triage. Accepting stays your call.">Pre-checked</span>}
                {!isOpen && <Lozenge appearance={STATUS_APPEARANCE[card.status] ?? 'default'}>{STATUS_LABELS[card.status] ?? card.status}</Lozenge>}
                {card.issue_ref && <span className="dwr-ref">{card.issue_ref}</span>}
              </span>
              <RowSignals card={card} />
            </span>
          </button>
        </div>
        {children}
      </div>
    </li>
  );
}
