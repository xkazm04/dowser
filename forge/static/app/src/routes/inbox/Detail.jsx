// The reading content of one proposal: header (with the MVP, reserve and machine pre-triage markers, and for a
// reopened or grown card the line saying what is new and what was decided before), rationale, a
// table of the four signals in words with their reasons, what the scan checked and what would
// change its verdict (the producer's words), the predicted verdict with the precedent it quotes (sealed when the inbox asks for blind verdicts), the evidence
// EXPANDED (this is where people decide; an item the delta counts is marked New), the supporting views when the card has
// any, the docs to update, then the full scoring and the write-up behind disclosures and the triage history. Used by the reading pane, the narrow accordion and the 360px issue panel.
// Every fact is printed, "not measured" included: the pane is the expanded view.
import React from 'react';
import { Button, Lozenge } from '../../components/ui.jsx';
import { Markdown } from '../../components/Markdown.jsx';
import { SampleChip } from '../../components/SampleStrip.jsx';
import { TriageHistory } from '../../components/ProposalCard.jsx';
import { Artifacts } from '../../components/Artifact.jsx';
import {
  CHANGE_LABELS, EVIDENCE_LABELS, LENS_LABELS, LEVEL_LABELS, MACHINE_DECIDER, STATUS_APPEARANCE, STATUS_LABELS, VERDICT_LABELS, comesBack,
  deltaLine, evaluationLines, evidenceStrength, plural, scoreBreakdown,
} from '../../components/labels.js';
import { EFFORT_WORDS, Kbd, LENS_SHORT, LensDot, Meter, Pips, Tile, codeLine, codeWhere, effortDays, impactWord } from './parts.jsx';
import { safeHref } from '../../safeHref.js';

/** A doc a card names: a path as is, a Confluence page id in words. @param {string} d */
const docName = (d) => (/^[0-9]+$/.test(d) ? 'Confluence page' : d);

function Risk({ risk }) {
  if (!risk) return <span className="dwr-muted">Not measured</span>;
  return (
    <span>
      Blast radius {(LEVEL_LABELS[risk.blast] ?? risk.blast).toLowerCase()}
      <span className="dwr-muted"> · </span>
      {risk.bus_factor !== undefined
        ? <>bus factor {risk.bus_factor}{risk.bus_factor <= 1 && <> <Lozenge appearance="removed">one person knows this code</Lozenge></>}</>
        : <span className="dwr-muted">bus factor not measured</span>}
    </span>
  );
}

/** @param {{evidence: any[], card?: any}} props  `card` gives where the code was read, for a quote marked gone */
export function Evidence({ evidence, card }) {
  if (evidence.length === 0) return <p className="dwr-muted">No evidence attached.</p>;
  return (
    <ul className="dwr-ev">
      {evidence.map((ev, i) => {
        const href = safeHref(ev.link) ?? safeHref(ev.url);
        const isCode = ev.type === 'code' || ev.type === 'doc';
        return (
          <li key={`${ev.type}:${ev.ref}:${i}`} className={`dwr-ev__item dwr-ev__item--${isCode ? 'code' : 'text'}`}>
            <div className="dwr-ev__head">
              <span className={`dwr-ev__type dwr-ev__type--${ev.type}`}>{EVIDENCE_LABELS[ev.type] ?? ev.type}</span>
              <span className="dwr-ev__ref">{href ? <a href={href} target="_blank" rel="noreferrer noopener">{ev.ref}</a> : ev.ref}</span>
              {ev.new && <Lozenge appearance="new">New</Lozenge>}
              {ev.gone && <Lozenge appearance="moved">Not in the code {codeWhere(card ?? {})}</Lozenge>}
            </div>
            {ev.quote && (isCode
              ? <pre className="dwr-code"><code>{ev.quote}</code></pre>
              : <blockquote className="dwr-quote">{ev.quote}</blockquote>)}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * @param {{
 *   card: any, change?: 'new'|'grew'|'reopened', history?: any[] | 'loading' | 'error', onHistoryRetry?: () => void, compact?: boolean,
 *   titleId?: string, sealed?: boolean, onReveal?: () => void,
 * }} props
 *   `sealed` (blind verdicts): the inbox seals Dowser's predicted verdict on this open card until the person shows it.
 */
export function Detail({ card, change, history, onHistoryRetry, compact = false, titleId, sealed = false, onReveal }) {
  const isOpen = card.status === 'open';
  const marker = isOpen ? (card.reopened ? 'reopened' : change) : undefined;
  const strength = evidenceStrength(card);
  const basis = card.effort?.basis ?? [];
  const days = card.effort ? effortDays(card.effort) : '';
  const hasHistory = Array.isArray(history) && history.length > 0;
  // Why an open card is back (server `delta`): how much evidence is new, and the decision it had. A decided card has none.
  const delta = isOpen ? deltaLine(card) : undefined;
  // the producer's own Method and Falsified-if lines, out of the collapsed write-up: what was checked, what would flip it
  const evaluation = evaluationLines(card.body);
  return (
    <article className={`dwr-detail${compact ? ' dwr-detail--compact' : ''}`} aria-labelledby={titleId}>
      <header className="dwr-detail__head">
        <span className="dwr-detail__meta">
          <span className="dwr-detail__lens"><LensDot lens={card.lens} />{LENS_LABELS[card.lens] ?? card.lens}</span>
          <span className="dwr-ref">{card.ref}</span>
          {card.sample && <SampleChip />}
          {marker && (marker === 'reopened'
            ? <Lozenge appearance="moved">Reopened</Lozenge>
            : <Lozenge>{CHANGE_LABELS[marker]}</Lozenge>)}
          {!isOpen && <Lozenge appearance={STATUS_APPEARANCE[card.status] ?? 'default'}>{STATUS_LABELS[card.status] ?? card.status}</Lozenge>}
          {card.mvp && <Lozenge>Top pick · {LENS_SHORT[card.lens] ?? card.lens}</Lozenge>}
          {card.band === 'reserve' && <Lozenge appearance="default">In reserve</Lozenge>}
          {card.pretriaged_by === MACHINE_DECIDER && <Lozenge>Agent pre-checked</Lozenge>}
          {card.issue_ref && (safeHref(card.issue_url)
            ? <a href={safeHref(card.issue_url)} target="_blank" rel="noreferrer noopener">{card.issue_ref}</a>
            : <span>{card.issue_ref}</span>)}
        </span>
        <div className="dwr-detail__titlerow">
          <h2 className="dwr-detail__title" id={titleId}>{card.title}</h2>
          {typeof card.score === 'number' && <span className="dwr-score" title="Score: impact x confidence / effort x risk">Score {card.score}</span>}
        </div>
        {card.status === 'snoozed' && card.snooze_until && <p className="dwr-muted">{comesBack(card.snooze_until)}.</p>}
        {card.status === 'snoozed' && card.ask && <p className="dwr-muted">Asked for proof: {card.ask} A coding agent connected to Dowser answers it; the answer reopens the card.</p>}
        {delta && <p className="dwr-delta"><strong>{/[.!?]$/.test(delta) ? delta : `${delta}.`}</strong></p>}
      </header>

      <p className="dwr-rationale">{card.rationale}</p>

      <dl className="dwr-tiles">
        <Tile label="Impact" note={card.impact_why}
          value={card.impact !== undefined ? <>{impactWord(card.impact)} <span className="dwr-tile__num">{card.impact}/10</span></> : <span className="dwr-muted">Not judged</span>} />
        <Tile label="Effort"
          value={card.effort ? <>{EFFORT_WORDS[card.effort.size] ?? card.effort.size} <span className="dwr-tile__num">{card.effort.size}{days && ` · ${days}`}</span></> : <span className="dwr-muted">Not estimated</span>}
          note={basis.length > 0 && <>Rests on {basis.map((b, i) => <span key={b}>{i > 0 && ', '}<span className="dwr-ref">{b}</span></span>)}</>} />
        <Tile label="Confidence" value={LEVEL_LABELS[card.confidence] ?? card.confidence ?? 'Not stated'} note={card.confidence_why} />
        <Tile label="Evidence" value={strength.label} note={strength.count === 0 ? 'None attached' : `${plural(strength.count, 'item')} of ${plural(strength.kinds, 'kind')}`} />
      </dl>

      {(evaluation.method || evaluation.falsified) && (
        <dl className="dwr-facts dwr-facts--check">
          {evaluation.method && <><dt>What the scan checked</dt><dd className="dwr-eval">{evaluation.method}</dd></>}
          {evaluation.falsified && <><dt>What would change this verdict</dt><dd className="dwr-eval">{evaluation.falsified}</dd></>}
        </dl>
      )}

      {card.predicted_verdict && sealed && (
        <p className="dwr-predict">
          Dowser has a call on this card. {onReveal && <Button compact onClick={onReveal} aria-keyshortcuts="p">Show <Kbd>p</Kbd></Button>}
          <span className="dwr-predict__why">Sealed until you show it or decide, so your call is scored apart from Dowser&rsquo;s (Settings, Blind verdicts).</span>
        </p>
      )}
      {card.predicted_verdict && !sealed && (
        <p className={`dwr-predict dwr-predict--${card.predicted_verdict}`}>
          Dowser predicts: <strong className="dwr-predict__verdict">{VERDICT_LABELS[card.predicted_verdict] ?? card.predicted_verdict}</strong>
          {card.predicted_why && <span className="dwr-predict__why">{card.predicted_why.replace(/\s*\([0-9a-f]{16}\)/g, '')}</span>}
        </p>
      )}

      <section className="dwr-section dwr-section--evidence" aria-label="Evidence">
        <h3 className="dwr-h3">Evidence <span className="dwr-count">{card.evidence?.length ?? 0}</span></h3>
        {codeLine(card) && <p className="dwr-muted">{codeLine(card)}.</p>}
        <Evidence evidence={card.evidence ?? []} card={card} />
      </section>

      <Artifacts artifacts={card.artifacts} compact={compact} />

      {card.doc_impact && card.doc_impact.length > 0 && (
        <div className="dwr-docs">
          <span className="dwr-docs__label">Docs to update</span>
          {card.doc_impact.map((d) => <span key={d} className="dwr-docs__chip">{docName(d)}</span>)}
        </div>
      )}

      <details className="dwr-more dwr-more--facts">
        <summary>How this was scored</summary>
        <dl className="dwr-facts">
          <dt>Score</dt>
          <dd>
            {typeof card.score === 'number'
              ? <><strong>{card.score}</strong>{card.score_parts && <div className="dwr-why">= {scoreBreakdown(card.score_parts)} <span className="dwr-muted">({card.score_parts.formula})</span></div>}</>
              : <span className="dwr-muted">Unscored: the scan judged no impact, so it ranks after every scored proposal</span>}
          </dd>
          <dt>Predicted</dt>
          <dd>
            {sealed && card.predicted_verdict
              ? <span className="dwr-muted">Sealed until you show it or decide</span>
              : card.predicted_verdict
              ? <><strong>{VERDICT_LABELS[card.predicted_verdict] ?? card.predicted_verdict}</strong>{card.predicted_by && <span className="dwr-muted"> · by {card.predicted_by}</span>}</>
              : <span className="dwr-muted">No prediction recorded</span>}
          </dd>
          <dt>Effort</dt>
          <dd>
            {card.effort
              ? <><strong>{card.effort.size}</strong>{card.effort.score !== undefined && <span className="dwr-muted"> · {card.effort.score}/10</span>}{days && <span className="dwr-muted"> · {days}</span>}</>
              : <span className="dwr-muted">Not estimated</span>}
          </dd>
          <dt>Confidence</dt>
          <dd><Pips level={card.confidence} /> <strong>{LEVEL_LABELS[card.confidence] ?? card.confidence}</strong></dd>
          <dt>Evidence</dt>
          <dd><Meter strength={strength} /> <strong>{strength.label}</strong></dd>
          <dt>Delivery risk</dt>
          <dd>{card.risk !== undefined && <><strong>{card.risk}/10</strong><span className="dwr-muted"> · </span></>}<Risk risk={card.delivery_risk} /></dd>
          <dt>Doc impact</dt>
          <dd>
            {card.doc_impact && card.doc_impact.length > 0
              ? card.doc_impact.map((d, i) => <span key={d}>{i > 0 && ', '}<span className="dwr-ref">{docName(d)}</span></span>)
              : <span className="dwr-muted">None named</span>}
          </dd>
        </dl>
      </details>

      {card.body && (
        <details className="dwr-more">
          <summary>Full write-up</summary>
          <Markdown source={card.body} />
        </details>
      )}

      {(history === 'loading' || history === 'error' || hasHistory || (!isOpen && Array.isArray(history))) && (
        <section className="dwr-section" aria-label="Triage history">
          <h3 className="dwr-h3">Triage history</h3>
          {history === 'loading' ? <p className="dwr-muted">Loading...</p> : history === 'error' ? (
            <p className="dwr-muted" role="alert">
              The history could not load.{onHistoryRetry && <> <Button compact onClick={onHistoryRetry}>Retry</Button></>}
            </p>
          ) : <TriageHistory history={history} />}
        </section>
      )}
    </article>
  );
}
