// Learning: a digest first. Top: a few plain sentences written from the data. Then "Needs you": the rule
// offers and the accepted items waiting for a rating, as an action queue with inline controls. Then the charts and
// tables as supporting detail. Then "Rules in force": the accepted rules, the ones people keep overruling first, each
// with a Retire button a person confirms. Data: `reflect.data`; writes: `rule.decide`, `outcome.record`.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../../api.js';
import { Button, ErrorState, Lozenge, SectionMessage, useAsync } from '../../components/ui.jsx';
import { PageBar } from '../../components/PageBar.jsx';
import { EmptyArt } from '../../components/Brand.jsx';
import {
  LENS_LABELS, RATINGS, RATING_APPEARANCE, RATING_LABELS, REASON_LABELS, STATUS_APPEARANCE, STATUS_LABELS, VERDICT_LABELS,
  deciderName, formatDate, formatDay, plural,
} from '../../components/labels.js';
import { BarTrend, HBars, StackedBar } from './charts.jsx';
import { predictionLine, readDupRate, readyToRate, trustChangeReason, withOutcome, withRule } from './readouts.js';
import './reflect.css';
import './learn.css';
import { LensDot } from '../inbox/parts.jsx';
import { safeHref } from '../../safeHref.js';
import { SampleStrip, defaultInbox, inboxOption, sampleShown } from '../../components/SampleStrip.jsx';
import { ToastRegion } from '../../components/Toast.jsx';
import { Portfolio } from './Portfolio.jsx';
import { useCommitWindow } from '../../components/useCommitWindow.js';

function useReflect(projectKey) {
  const [state, setState] = useState(/** @type {{status: 'loading'|'ready'|'error', data?: any, error?: any}} */ ({ status: 'loading' }));
  const seq = useRef(0);
  const fetchData = useCallback((silent) => {
    const mine = ++seq.current;
    if (!silent) setState({ status: 'loading' });
    return call('reflect.data', { project_key: projectKey }).then(
      (data) => { if (mine === seq.current) setState({ status: 'ready', data }); },
      (error) => { if (mine === seq.current) setState((prev) => (silent && prev.status === 'ready' ? prev : { status: 'error', error })); },
    );
  }, [projectKey]);
  useEffect(() => { fetchData(false); }, [fetchData]);
  /** Applies a write's own answer to the data shown (no refetch); a fetch still in flight is superseded. */
  const patch = useCallback((/** @type {(data: any) => any} */ fn) => {
    ++seq.current;
    setState((prev) => (prev.status === 'ready' ? { status: 'ready', data: fn(prev.data) } : prev));
  }, []);
  return { ...state, reload: () => fetchData(false), refresh: () => fetchData(true), patch };
}

/** The select value of the portfolio view (every inbox); no project key can be "*". */
const ALL = '*';

export default function Reflect({ context }) {
  const inboxes = useAsync(() => call('settings.get').then((r) => r.inboxes ?? []), []);
  const [projectKey, setProjectKey] = useState('');
  useEffect(() => {
    if (inboxes.status !== 'ready' || projectKey) return;
    const list = inboxes.data;
    if (list.length > 0) setProjectKey(defaultInbox(list));
  }, [inboxes.status, inboxes.data, projectKey]);
  const cw = useCommitWindow();
  const sample = inboxes.status === 'ready' && projectKey !== ALL ? sampleShown(inboxes.data, projectKey) : undefined;
  // the selected inbox's "Did Dowser call it?" figure, as Body read it: the sample strip says it in one line
  const [prediction, setPrediction] = useState(/** @type {any} */ (undefined));
  // bumped after the sample's next scan replays, so the whole tab reads again
  const [nonce, setNonce] = useState(0);
  useEffect(() => { setPrediction(undefined); }, [projectKey]);

  return (
    <main className="dwr-page">
      <PageBar title="Learning" heading={false}>
        <span className="dwr-spacer" />
        {inboxes.status === 'ready' && inboxes.data.length > 0 && (
          <label className="dwr-field">
            <span className="dwr-visually-hidden">Inbox</span>
            <select className="dwr-select" value={projectKey} onChange={(e) => setProjectKey(e.target.value)}>
              {inboxes.data.length > 1 && <option value={ALL}>All projects ({inboxes.data.length})</option>}
              {inboxes.data.map((i) => <option key={i.project_key} value={i.project_key}>{inboxOption(i, i.open ?? 0)}</option>)}
            </select>
          </label>
        )}
      </PageBar>
      {sample && <SampleStrip inbox={sample} context={context} notify={cw.notify} prediction={prediction} onRemoved={() => { setProjectKey(''); inboxes.reload(); }} onNext={() => { inboxes.reload(); setNonce((n) => n + 1); }} />}
      <h1 className="dwr-page__h1">What Dowser learned</h1>
      {inboxes.status === 'loading' && <div className="dw-skel dw-skel-card" role="status" aria-label="Loading the inboxes" />}
      {inboxes.status === 'error' && <ErrorState what="The inbox list" error={inboxes.error} onRetry={inboxes.reload} />}
      {inboxes.status === 'ready' && inboxes.data.length === 0 && (
        <section className="dwr-empty" role="status">
          <EmptyArt />
          <h2 className="dwr-empty__h">Nothing to learn from yet.</h2>
          <p>An inbox appears when a scan first pushes proposals. Run <code>/dowser</code> in Claude Code or Codex, in the repository.</p>
        </section>
      )}
      {projectKey === ALL && inboxes.status === 'ready' && <Portfolio inboxes={inboxes.data} onOpen={setProjectKey} />}
      {projectKey && projectKey !== ALL && <Body key={`${projectKey}:${nonce}`} projectKey={projectKey} onPrediction={setPrediction} />}
      <ToastRegion cw={cw} />
    </main>
  );
}

// ---- the digest ----------------------------------------------------------------------------------------------

/** Plain sentences generated from the data; every number comes from reflect.data. */
export function digestLines(d) {
  const lines = [];
  const latest = (d.pushes ?? [])[0];
  if (latest) {
    if (latest.created + latest.updated === 0) {
      lines.push(<>The last push, on {formatDay(latest.at)}, carried no proposals.</>);
    } else {
      const known = latest.updated === 0
        ? 'none of them repeats'
        : latest.dup_rate !== undefined ? `${latest.updated} you already had (${Math.round(latest.dup_rate * 100)}% repeat)` : `${latest.updated} you already had`;
      lines.push(<>The last push, on {formatDay(latest.at)}, brought <strong>{plural(latest.created, 'new item')}</strong>; {known}.</>);
    }
  }
  const proposed = (d.lens_yield ?? []).reduce((n, y) => n + y.proposed, 0);
  const accepted = (d.lens_yield ?? []).reduce((n, y) => n + y.accepted, 0);
  if (proposed > 0) {
    const best = [...(d.lens_yield ?? [])].filter((y) => y.proposed >= 2 && y.accepted > 0).sort((a, b) => b.accepted / b.proposed - a.accepted / a.proposed)[0];
    lines.push(<><strong>{accepted} of {proposed}</strong> proposals accepted so far{best ? <>; <strong>{LENS_LABELS[best.lens]}</strong> converts best ({best.accepted} of {best.proposed}).</> : '.'}</>);
  }
  // a delegate's verdicts apart from people's (delegated triage); trust is earned by people's only
  const del = d.verdicts_by?.delegate;
  const sumOf = (o) => (o ? Object.values(o).reduce((n, x) => n + x, 0) : 0);
  if (sumOf(del) > 0) {
    const parts = ['accepted', 'rejected', 'snoozed', 'merged'].filter((s) => del[s] > 0).map((s) => `${del[s]} ${s}`).join(', ');
    lines.push(<><strong>Temper (delegate)</strong> recorded <strong>{plural(sumOf(del), 'verdict')}</strong> ({parts}); people recorded {plural(sumOf(d.verdicts_by.human), 'verdict')}. Trust counts only people&rsquo;s.</>);
  }
  const rejects = d.rejects ?? [];
  const totalRej = rejects.reduce((n, x) => n + x.count, 0);
  if (totalRej > 0) {
    const byReason = new Map();
    for (const x of rejects) byReason.set(x.reason, (byReason.get(x.reason) ?? 0) + x.count);
    const [reason, n] = [...byReason.entries()].sort((a, b) => b[1] - a[1])[0];
    lines.push(<>The most common reason to say no is <strong>{(REASON_LABELS[reason] ?? reason).toLowerCase()}</strong> ({n} of {plural(totalRej, 'reject')}).</>);
  }
  const offered = (d.rules ?? []).filter((x) => x.state === 'offered').length;
  const toRate = (d.candidates ?? []).filter(readyToRate).length;
  lines.push(offered + toRate > 0
    ? <><strong>{[offered > 0 && plural(offered, 'rule offer'), toRate > 0 && `${plural(toRate, 'accepted item')} to rate`].filter(Boolean).join(' and ')}</strong> {offered + toRate === 1 ? 'is' : 'are'} waiting for you.</>
    : <>Nothing is waiting for you.</>);
  return lines;
}

/**
 * The headline numbers above the digest: what was accepted, how much of the last push repeated, the rules Dowser has
 * learned from the decisions, and the top reason to say no. Each tile states its number in words too.
 * @param {{d: any}} p
 */
function Kpis({ d }) {
  const proposed = (d.lens_yield ?? []).reduce((n, y) => n + y.proposed, 0);
  const accepted = (d.lens_yield ?? []).reduce((n, y) => n + y.accepted, 0);
  const latest = (d.pushes ?? [])[0];
  const rules = d.rules ?? [];
  const learned = rules.filter((x) => x.state === 'accepted').length;
  const offered = rules.filter((x) => x.state === 'offered').length;
  const rejects = d.rejects ?? [];
  const byReason = new Map();
  for (const x of rejects) byReason.set(x.reason, (byReason.get(x.reason) ?? 0) + x.count);
  const top = [...byReason.entries()].sort((a, b) => b[1] - a[1])[0];
  if (proposed === 0 && !latest && rules.length === 0) return null;
  return (
    <div className="dwr-kpis" aria-hidden="true">
      <div className="dwr-kpi">
        <span className="dwr-kpi__label">Accepted</span>
        <span className="dwr-kpi__value">{proposed > 0 ? `${Math.round((accepted / proposed) * 100)}%` : '-'}</span>
        <span className="dwr-kpi__note">{accepted} of {proposed} proposals</span>
      </div>
      <div className="dwr-kpi">
        <span className="dwr-kpi__label">Repeats in the last scan</span>
        <span className="dwr-kpi__value">{latest?.dup_rate !== undefined ? `${Math.round(latest.dup_rate * 100)}%` : latest ? '0%' : '-'}</span>
        <span className="dwr-kpi__note">{latest ? `${latest.created} new, ${latest.updated} already known` : 'No scan yet'}</span>
      </div>
      <div className="dwr-kpi">
        <span className="dwr-kpi__label">Rules learned</span>
        <span className="dwr-kpi__value">{learned}</span>
        <span className="dwr-kpi__note">{offered > 0 ? `${offered} more suggested from your decisions` : 'from repeated decisions'}</span>
      </div>
      <div className="dwr-kpi">
        <span className="dwr-kpi__label">Top reason to say no</span>
        <span className="dwr-kpi__value dwr-kpi__value--text">{top ? (REASON_LABELS[top[0]] ?? top[0]) : 'None yet'}</span>
        <span className="dwr-kpi__note">{top ? `${top[1]} of ${rejects.reduce((n, x) => n + x.count, 0)} rejects` : 'Reject with a reason to teach the scan'}</span>
      </div>
    </div>
  );
}

function Body({ projectKey, onPrediction }) {
  const r = useReflect(projectKey);
  const d = r.data;
  useEffect(() => { if (r.status === 'ready') onPrediction?.(d?.prediction); }, [r.status, d, onPrediction]);
  // one call feeds the whole page, so one failure reads as one failure, in place of everything it feeds
  if (r.status === 'error') return <ErrorState what="The Learning data" error={r.error} onRetry={r.reload} />;
  return (
    <>
      {r.status === 'ready' && <Kpis d={d} />}
      <section className="dwr-digest" aria-label="Summary">
        {r.status === 'loading' && (
          <div role="status" aria-label="Loading the summary" aria-busy="true">
            {[90, 70, 80].map((w) => <div key={w} className="dw-skel dwr-skel-line" style={{ width: `${w}%` }} />)}
          </div>
        )}
        {r.status === 'ready' && (digestLines(d).length > 0 && (d.pushes ?? []).length + (d.lens_yield ?? []).length + (d.rules ?? []).length + (d.candidates ?? []).length > 0
          ? <ul className="dwr-digest__list">{digestLines(d).map((l, i) => <li key={i}>{l}</li>)}</ul>
          : <p className="dwr-muted">No push has reached this inbox yet. The digest appears after the first scan.</p>)}
      </section>

      {r.status === 'ready' && <NeedsYou d={d} projectKey={projectKey} onPatch={r.patch} />}
      {r.status === 'ready' && <RulesInForce rules={d.rules ?? []} projectKey={projectKey} onPatch={r.patch} onReload={r.refresh} />}

      <h2 className="dwr-page__sub">Supporting detail</h2>
      <div className="dwr-learn__grid">
        <Section id="yield" wide title="Lens yield" hint="Proposed vs accepted, per lens." r={r} empty={!d || (d.lens_yield ?? []).length === 0} emptyText="No proposals yet, so no lens has a yield.">
          {d && <YieldRows rows={d.lens_yield ?? []} />}
        </Section>
        <Section id="no" wide title="Why we say no" hint="Reject reasons by lens, and the latest notes." r={r} empty={!d || ((d.rejects ?? []).length === 0 && (d.notes ?? []).length === 0)} emptyText="Nothing rejected and no decision notes yet. When you reject or snooze with a reason, it shows up here.">
          {d && <WhyNo rejects={d.rejects ?? []} notes={d.notes ?? []} />}
        </Section>
        <Section id="retro" wide title="Scan retro" hint="How the latest push landed, and how pushes compare." r={r} empty={!d || (d.pushes ?? []).length === 0} emptyText="No push has reached this inbox yet. The retro appears after the first scan.">
          {d && <Retro pushes={d.pushes ?? []} />}
        </Section>
        <Section id="decided" wide title="Decided rules and recorded outcomes" hint="What you already answered." r={r} empty={!d || ((d.rules ?? []).filter(endedRule).length === 0 && (d.outcomes ?? []).length === 0)} emptyText="No rule has been declined or retired and no outcome recorded yet.">
          {d && <Decided rules={(d.rules ?? []).filter(endedRule)} outcomes={d.outcomes ?? []} />}
        </Section>
        <Section id="calls" wide title="Did Dowser call it?" hint="Each accept, reject and snooze a person made, scored against the verdict the scan predicted for that card at that moment. Merges and a delegate's verdicts are left out, and the prediction is never part of the decision bar." r={r} empty={!d || !d.prediction} emptyText="Nothing scored yet. A figure appears after you decide a card that carries the scan's predicted verdict.">
          {d?.prediction && <Calls prediction={d.prediction} />}
        </Section>
        <Section id="trust" wide title="Trust" hint="How often the scan's predicted verdict matched yours, per kind of proposal. A technical slice starts at level 1 and a product slice at level 0. At level 1 a slice's top proposals skip the pre-triage in the scan and arrive marked machine pre-triaged; accepting one stays your click. A reject or snooze of a pre-triaged proposal drops the slice a level." r={r} empty={!d || !d.trust || (d.trust.slices.length === 0 && d.trust.events.length === 0)} emptyText="No trust yet. It grows from your accept, reject and snooze decisions once the scan sends it.">
          {d?.trust && <Trust trust={d.trust} />}
        </Section>
      </div>
    </>
  );
}

function Section({ id, title, hint, r, empty, emptyText, wide = false, children }) {
  return (
    <section className={`dwr-sec${wide ? ' dwr-sec--wide' : ''}`} aria-labelledby={`dwr-rf-${id}`}>
      <h3 className="dwr-sec__h" id={`dwr-rf-${id}`}>{title}</h3>
      <p className="dwr-sec__hint">{hint}</p>
      {r.status === 'loading' && (
        <div role="status" aria-label={`Loading ${title}`} aria-busy="true">
          <div className="dw-skel" style={{ height: 14, width: '40%', marginBottom: 8 }} />
          <div className="dw-skel" style={{ height: 72 }} />
        </div>
      )}
      {r.status === 'ready' && (empty ? <p className="dwr-muted" role="status">{emptyText}</p> : children)}
    </section>
  );
}

// ---- needs you -----------------------------------------------------------------------------------------------

function NeedsYou({ d, projectKey, onPatch }) {
  const offers = (d.rules ?? []).filter((x) => x.state === 'offered');
  const cands = (d.candidates ?? []).filter(readyToRate);
  // nothing to judge yet: shown apart and not counted, and still rateable, so an issue Jira cannot answer for is never hidden
  const notBuilt = (d.candidates ?? []).filter((c) => !readyToRate(c));
  const n = offers.length + cands.length;
  const listRef = useRef(/** @type {HTMLUListElement | null} */ (null));
  const headRef = useRef(/** @type {HTMLHeadingElement | null} */ (null));
  // after a decision the item leaves with the control that had focus: focus moves to the item now in its place
  // (or the last one, or the heading when none is left) and a polite status says what happened
  const [focusAt, setFocusAt] = useState(/** @type {number | null} */ (null));
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (focusAt === null) return;
    setFocusAt(null);
    const items = listRef.current ? [...listRef.current.children] : [];
    const li = items[Math.min(focusAt, items.length - 1)];
    const target = li?.querySelector('textarea, input, button, a[href]');
    if (target instanceof HTMLElement) target.focus(); else headRef.current?.focus();
  }, [focusAt]);
  /** @param {number} at @param {string} message @param {(data: any) => any} fn */
  const decided = (at, message, fn) => { setSaid(message); setFocusAt(at); onPatch(fn); };
  // A rating in Not built yet keeps the person there: the focus goes to the item now in its place (or the section's
  // summary when none is left), and the line says what happened, on screen, since the outcome is listed far below.
  const builtList = useRef(/** @type {HTMLUListElement | null} */ (null));
  const builtSummary = useRef(/** @type {HTMLElement | null} */ (null));
  const [builtAt, setBuiltAt] = useState(/** @type {number | null} */ (null));
  const [builtSaid, setBuiltSaid] = useState('');
  useEffect(() => {
    if (builtAt === null) return;
    setBuiltAt(null);
    const items = builtList.current ? [...builtList.current.children] : [];
    const target = items[Math.min(builtAt, items.length - 1)]?.querySelector('textarea, input, button, a[href]');
    if (target instanceof HTMLElement) target.focus(); else builtSummary.current?.focus();
  }, [builtAt]);
  return (
    <section className="dwr-needs" aria-labelledby="dwr-needs-h">
      <h2 className="dwr-page__sub" id="dwr-needs-h" ref={headRef} tabIndex={-1}>Needs you <span className="dwr-count">{n}</span></h2>
      <p className="dwr-visually-hidden" role="status">{said}</p>
      {n === 0
        ? <p className="dwr-muted" role="status">Nothing to decide. Dowser drafts a rule when the same kind of proposal keeps getting the same answer, and lists an accepted item here once its Jira issue is done or closed.</p>
        : (
          <ul className="dwr-needs__list" ref={listRef}>
            {offers.map((x, i) => <li key={x.id}><RuleOffer rule={x} projectKey={projectKey} onDecided={(res) => decided(i, `Rule ${res.rule.state}.`, (data) => withRule(data, res.rule))} /></li>)}
            {cands.map((c, i) => <li key={c.ref}><Candidate cand={c} onRecorded={(res) => decided(offers.length + i, `Recorded ${c.ref}.`, (data) => withOutcome(data, res))} /></li>)}
          </ul>
        )}
      {(notBuilt.length > 0 || builtSaid) && (
        <details className="dwr-more">
          <summary ref={builtSummary}>Not built yet ({notBuilt.length})</summary>
          <p className="dwr-muted">Accepted, and Jira does not say they are done. You can rate one now if you already know how it turned out.</p>
          <p role="status">{builtSaid}</p>
          <ul className="dwr-needs__list" ref={builtList}>
            {notBuilt.map((c, i) => <li key={c.ref}><Candidate cand={c} onRecorded={(res) => { setBuiltSaid(`Recorded ${c.ref}. It is listed under Recorded outcomes, further down.`); setBuiltAt(i); onPatch((data) => withOutcome(data, res)); }} /></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

function RuleOffer({ rule, projectKey, onDecided }) {
  const [text, setText] = useState(rule.text);
  const [busy, setBusy] = useState(/** @type {'' | 'accepted' | 'declined'} */ (''));
  const [error, setError] = useState('');
  const id = `dwr-rule-${rule.id}`;
  async function decide(state) {
    setBusy(state); setError('');
    /** @type {{project_key: string, id: string, state: string, text?: string}} */
    const payload = { project_key: projectKey, id: rule.id, state };
    if (state === 'accepted' && text.trim() && text.trim() !== rule.text) payload.text = text.trim();
    try {
      // the answer is the decided rule: patched in place, so the offer leaves without a reflect.data refetch
      const res = await call('rule.decide', payload);
      setBusy('');
      onDecided(res);
    } catch (e) {
      setError(String(e?.message ?? 'The rule could not be saved.'));
      setBusy('');
    }
  }
  return (
    <article className="dwr-need" aria-label={`Offered rule for ${LENS_LABELS[rule.lens] ?? rule.lens}`}>
      <div className="dwr-need__meta">
        <span className="dwr-need__kicker">Dowser suggests a rule</span>
        <LensDot lens={rule.lens} /><span>{LENS_LABELS[rule.lens] ?? rule.lens}</span>
        <span className="dwr-need__when">offered {formatDay(rule.offered_at)}</span>
      </div>
      <label className="dwr-visually-hidden" htmlFor={id}>Rule (edit before accepting)</label>
      <textarea id={id} className="dwr-need__text" rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
      {rule.titles && rule.titles.length > 0 && (
        <details className="dwr-more dwr-more--tight">
          <summary>Triggered by {plural(rule.titles.length, 'item')}</summary>
          <ul className="dwr-triggers">{rule.titles.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      )}
      <div className="dwr-need__act">
        <Button appearance="primary" onClick={() => decide('accepted')} busy={busy === 'accepted'} disabled={!text.trim() || Boolean(busy)}>Accept rule</Button>
        <Button onClick={() => decide('declined')} busy={busy === 'declined'} disabled={Boolean(busy)}>Decline</Button>
        <span className="dwr-muted dwr-need__hint">Accepted rules shape the next scan. Edit the wording first if needed.</span>
      </div>
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
    </article>
  );
}

/**
 * What the code says about an accepted item (the skill's re-check at its last scan, core/delivery.mjs), in one
 * sentence, or '' when nothing has arrived. The Done-but-still-present case leads: the issue closed, the problem did not.
 * @param {{done: boolean, code_state?: string, still_in_code?: boolean, recurred?: boolean}} cand
 */
function deliveryLine(cand) {
  if (cand.recurred) return 'Found again by a later scan after it was delivered: the problem came back.';
  if (cand.still_in_code) return 'Jira says Done, but the quoted problem is still in the code at the last scan.';
  if (cand.code_state === 'resolved') return 'The quoted problem is gone from the code at the last scan.';
  if (cand.code_state === 'partly') return 'Part of the quoted problem is gone from the code at the last scan.';
  if (cand.code_state === 'present') return 'The quoted problem is still in the code at the last scan.';
  return '';
}

function Candidate({ cand, onRecorded }) {
  const [rating, setRating] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = `dwr-rate-${cand.ref}`;
  async function record() {
    setBusy(true); setError('');
    /** @type {{ref: string, rating: string, note?: string}} */
    const payload = { ref: cand.ref, rating };
    if (note.trim()) payload.note = note.trim();
    try {
      // the answer carries the outcome and the new candidate list: patched in, no reflect.data refetch
      const res = await call('outcome.record', payload);
      setBusy(false);
      onRecorded(res);
    } catch (e) {
      setError(String(e?.message ?? 'The outcome could not be saved.'));
      setBusy(false);
    }
  }
  return (
    <article className="dwr-need" aria-label={`Rate ${cand.ref}`}>
      <div className="dwr-need__meta">
        <Lozenge appearance="inprogress">Rate outcome</Lozenge>
        <span className="dwr-ref">{cand.ref}</span>
        {safeHref(cand.issue_url) ? <a href={safeHref(cand.issue_url)} target="_blank" rel="noreferrer noopener">{cand.issue_ref}</a> : <span>{cand.issue_ref}</span>}
        <Lozenge appearance={cand.done ? 'success' : 'default'}>{cand.issue_status}</Lozenge>
        {cand.done && <span className="dwr-need__when">Jira says Done: ready to rate</span>}
        {cand.delivery === 'abandoned' && <span className="dwr-need__when">Closed without the work (or deleted) in Jira</span>}
      </div>
      {deliveryLine(cand) && <p className="dwr-need__code">{deliveryLine(cand)}</p>}
      <h3 className="dwr-need__title">{cand.title}</h3>
      <div className="dwr-need__act">
        <fieldset className="dwr-rate">
          <legend className="dwr-visually-hidden">How did {cand.ref} turn out?</legend>
          {RATINGS.map((r) => (
            <label key={r.code} className={`dwr-rate__opt dwr-rate__opt--${r.code}`}>
              <input type="radio" name={name} value={r.code} checked={rating === r.code} onChange={() => setRating(r.code)} />
              <span><span aria-hidden="true">{r.mark} </span>{r.label}</span>
            </label>
          ))}
        </fieldset>
        <label className="dwr-visually-hidden" htmlFor={`${name}-note`}>Note on {cand.ref} (optional)</label>
        <input id={`${name}-note`} className="dw-input dwr-need__note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened? (optional)" maxLength={500} autoComplete="off" />
        <Button appearance="primary" onClick={record} disabled={!rating} busy={busy}>Record</Button>
      </div>
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
    </article>
  );
}

// ---- rules in force ------------------------------------------------------------------------------------------

/** A rule that no longer binds: declined or retired (the accepted ones are listed under Rules in force). */
const endedRule = (x) => x.state === 'declined' || x.state === 'retired';

/**
 * The accepted rules: the ones flagged for retirement (overruled on RETIRE_OVERRULES or more cards, reflect.data
 * `retire`) first, most overruled first; then the rest, newest decision first (reflect.data's order).
 * @template {{id: string, lens: string, text: string, state: string, retire?: boolean, overrules?: number, decided_by_name?: string, decided_at?: string}} R
 * @param {R[]} rules
 * @returns {R[]}
 */
export function rulesInForce(rules) {
  const accepted = rules.filter((x) => x.state === 'accepted');
  return [...accepted.filter((x) => x.retire).sort((a, b) => (b.overrules ?? 0) - (a.overrules ?? 0)), ...accepted.filter((x) => !x.retire)];
}

function RulesInForce({ rules, projectKey, onPatch, onReload }) {
  const list = rulesInForce(rules);
  const headRef = useRef(/** @type {HTMLHeadingElement | null} */ (null));
  const [said, setSaid] = useState('');
  if (list.length === 0 && !said) return null;
  const flagged = list.filter((x) => x.retire).length;
  return (
    <section className="dwr-needs" aria-labelledby="dwr-force-h">
      <h2 className="dwr-page__sub" id="dwr-force-h" ref={headRef} tabIndex={-1}>Rules in force <span className="dwr-count">{list.length}</span></h2>
      <p className="dwr-muted">
        Accepted rules hold back matching proposals at the next scan.
        {flagged > 0 && <> {plural(flagged, 'rule')} people keep overruling {flagged === 1 ? 'is' : 'are'} listed first: retire one to stop it holding anything.</>}
      </p>
      <p className="dwr-visually-hidden" role="status">{said}</p>
      {list.length === 0
        ? <p className="dwr-muted">No rule is in force.</p>
        : (
          <ul className="dwr-needs__list">
            {list.map((x) => (
              <li key={x.id}>
                <ForceRule rule={x} projectKey={projectKey} onReload={onReload}
                  onRetired={(res) => { setSaid('Rule retired. It is listed under Decided rules, further down.'); headRef.current?.focus(); onPatch((data) => withRule(data, res.rule)); }} />
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

function ForceRule({ rule, projectKey, onRetired, onReload }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  // the confirm step takes the focus, so a keyboard user lands on the decision it asks for
  useEffect(() => { if (confirming) actRef.current?.querySelector('button')?.focus(); }, [confirming]);
  async function retire() {
    setBusy(true); setError('');
    try {
      // the answer is the retired rule (recorded with the acting user): patched in place, no reflect.data refetch
      const res = await call('rule.decide', { project_key: projectKey, id: rule.id, state: 'retired' });
      setBusy(false);
      onRetired(res);
    } catch (e) {
      // a stale page (someone retired it first, here or from a scan's sync) is refused by the server's compare-and-set
      setError(String(e?.message ?? 'The rule could not be retired.'));
      setBusy(false); setConfirming(false);
    }
  }
  return (
    <article className="dwr-need" aria-label={`Accepted rule for ${LENS_LABELS[rule.lens] ?? rule.lens}`}>
      <div className="dwr-need__meta">
        <Lozenge appearance="success">Accepted</Lozenge>
        {rule.retire && <Lozenge appearance="moved">Overruled {rule.overrules}x</Lozenge>}
        {!rule.retire && rule.overrules > 0 && <span className="dwr-need__when">overruled {rule.overrules}x</span>}
        <LensDot lens={rule.lens} /><span>{LENS_LABELS[rule.lens] ?? rule.lens}</span>
        <span className="dwr-need__when">{rule.decided_by_name ?? 'A Jira user'}{rule.decided_at && <> · {formatDay(rule.decided_at)}</>}</span>
      </div>
      <p className="dwr-need__title">{rule.text}</p>
      {rule.retire && <p className="dwr-need__code">People kept {rule.overrules} proposals this rule held back. It may no longer say what the team wants.</p>}
      <div className="dwr-need__act" ref={actRef}>
        {!confirming
          ? <Button onClick={() => { setError(''); setConfirming(true); }} disabled={busy}>Retire rule</Button>
          : (
            <>
              <span>Retire this rule? It stops holding proposals once the scan syncs, and cannot be accepted again.</span>
              <Button appearance="danger" onClick={retire} busy={busy}>Retire</Button>
              <Button onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
            </>
          )}
      </div>
      {error && (
        <SectionMessage appearance="error">
          <p>{error}</p>
          <Button compact onClick={onReload}>Reload</Button>
        </SectionMessage>
      )}
    </article>
  );
}

// ---- supporting detail ---------------------------------------------------------------------------------------

function YieldRows({ rows }) {
  return (
    <ul className="dwr-yield">
      {rows.map((y) => {
        const share = y.proposed > 0 ? y.accepted / y.proposed : 0;
        return (
          <li key={y.lens} className="dwr-yield__row">
            <span className="dwr-yield__name"><LensDot lens={y.lens} />{LENS_LABELS[y.lens] ?? y.lens}</span>
            <span className="dwr-yield__track" aria-hidden="true"><span className={`dwr-yield__fill dwr-yield__fill--${y.lens}`} style={{ width: `${Math.round(share * 100)}%` }} /></span>
            <span className="dwr-yield__n"><strong>{y.accepted}</strong> of {y.proposed}{y.proposed > 0 && <span className="dwr-muted"> · {Math.round(share * 100)}%</span>}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** The items a push's decisions count: those it found first. */
const firstFound = (p) => p.open + p.accepted + p.rejected + p.snoozed;

const acceptedShare = (p) => {
  const total = firstFound(p);
  return total > 0 ? p.accepted / total : undefined;
};

/**
 * Time to triage one push once every item is decided: "Decided in N min" (first decision to last, what G-1
 * reads), then a muted "(N min after the push)" when the push waited before the first decision; "Decided at once"
 * when every decision has one timestamp (no span to measure). "Still open"
 * while any item is open, else nothing. A push without `deciding_minutes` (an older backend) shows the old text.
 */
const triageText = (p) => {
  if (p.triage_minutes === undefined) return p.open > 0 ? 'Still open' : '';
  if (p.deciding_minutes === undefined) return `Triaged in ${p.triage_minutes} min`;
  // one decision moment (one item, or all decided at once) has no deciding span to report
  if (p.first_decided_at === p.decided_at) return `Decided at once, ${p.triage_minutes} min after the push`;
  return (
    <>
      Decided in {p.deciding_minutes} min
      {p.triage_minutes !== p.deciding_minutes && <span className="dwr-muted"> ({p.triage_minutes} min after the push)</span>}
    </>
  );
};

function Retro({ pushes }) {
  const [latest, ...older] = pushes;
  const chrono = [...pushes].reverse();
  const trendDup = chrono.map((p) => ({ label: formatDay(p.at).replace(/ \d{4}$/, ''), value: p.dup_rate }));
  const trendAcc = chrono.map((p) => ({ label: formatDay(p.at).replace(/ \d{4}$/, ''), value: acceptedShare(p) }));
  return (
    <div className="dwr-split">
      <div>
      <p className="dwr-retro__head">
        <strong>Latest push, {formatDate(latest.at)}</strong>
        {latest.head_sha && <span className="dwr-muted"> at <code>{latest.head_sha.slice(0, 7)}</code></span>}
        {triageText(latest) && <span className="dwr-muted"> · {triageText(latest)}</span>}
      </p>
      <dl className="dwr-bigstats">
        <div><dd>{latest.created}</dd><dt>created</dt></div>
        <div><dd>{latest.updated}</dd><dt>updated (already known)</dt></div>
        <div><dd>{latest.dup_rate === undefined ? 'n/a' : `${Math.round(latest.dup_rate * 100)}%`}</dd><dt>repeat rate</dt></div>
      </dl>
      <p className="dwr-reading">{readDupRate(latest)}</p>
      <h4 className="dwr-h4">Decisions so far on this push</h4>
      {firstFound(latest) === 0 && latest.updated > 0
        ? <p className="dw-subtle">All {latest.updated} were found by earlier pushes; their decisions count there.</p>
        : <StackedBar label="Decisions on the items of the latest push" values={latest} />}
      {firstFound(latest) > 0 && latest.updated > 0 && <p className="dw-subtle">Counts the {firstFound(latest)} items this push found first; the {latest.updated} it re-found count on their first push.</p>}
      </div>
      <div>
      <h4 className="dwr-h4">Trend{older.length > 0 ? ` over the last ${plural(pushes.length, 'push', 'pushes')}` : ''}</h4>
      {older.length === 0
        ? <p className="dwr-muted">The trend appears after a second push.</p>
        : (
          <>
            <div className="dw-trends">
              <BarTrend title="Repeat rate (lower means more that is new)" points={trendDup} variant="dup" idPrefix="dup" />
              <BarTrend title="Accepted share of the push's items" points={trendAcc} variant="accepted" idPrefix="acc" />
            </div>
            <details className="dwr-more">
              <summary>View the push data as a table</summary>
              <div className="dw-scroll">
                <table className="dw-table">
                  <thead><tr><th scope="col">Push</th><th scope="col">Created</th><th scope="col">Updated</th><th scope="col">Repeat rate</th><th scope="col">Accepted</th><th scope="col">Rejected</th><th scope="col">Snoozed</th><th scope="col">Open</th><th scope="col">Triage</th></tr></thead>
                  <tbody>
                    {pushes.map((p) => (
                      <tr key={p.run_id}>
                        <th scope="row">{formatDate(p.at)}</th><td>{p.created}</td><td>{p.updated}</td>
                        <td>{p.dup_rate === undefined ? 'n/a' : `${Math.round(p.dup_rate * 100)}%`}</td>
                        <td>{p.accepted}</td><td>{p.rejected}</td><td>{p.snoozed}</td><td>{p.open}</td><td>{triageText(p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

function WhyNo({ rejects, notes }) {
  const byLens = new Map();
  for (const x of rejects) {
    const e = byLens.get(x.lens) ?? { lens: x.lens, total: 0, rows: [] };
    e.total += x.count; e.rows.push({ label: REASON_LABELS[x.reason] ?? x.reason, count: x.count });
    byLens.set(x.lens, e);
  }
  const lenses = [...byLens.values()].sort((a, b) => b.total - a.total);
  for (const l of lenses) l.rows.sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...rejects.map((x) => x.count));
  return (
    <div className="dwr-split">
      <div>
      {lenses.length === 0
        ? <p className="dwr-muted">No rejects yet.</p>
        : (
          <>
            {lenses.map((l) => (
              <div key={l.lens} className="dwr-no">
                <div className="dwr-no__head"><LensDot lens={l.lens} /><strong>{LENS_LABELS[l.lens] ?? l.lens}</strong><span className="dwr-muted">{plural(l.total, 'reject')}</span></div>
                <HBars rows={l.rows} max={max} />
              </div>
            ))}
            <details className="dwr-more">
              <summary>View the rejects as a table</summary>
              <table className="dw-table">
                <thead><tr><th scope="col">Lens</th><th scope="col">Reason</th><th scope="col">Rejects</th></tr></thead>
                <tbody>{rejects.map((x) => <tr key={`${x.lens}:${x.reason}`}><td>{LENS_LABELS[x.lens] ?? x.lens}</td><td>{REASON_LABELS[x.reason] ?? x.reason}</td><td>{x.count}</td></tr>)}</tbody>
              </table>
            </details>
          </>
        )}
      </div>
      <div>
      <h4 className="dwr-h4">Latest decision notes</h4>
      {notes.length === 0
        ? <p className="dwr-muted">No decision has a note yet. Notes on accept, snooze and reject show here.</p>
        : (
          <ul className="dwr-notes">
            {notes.map((n) => (
              <li key={`${n.ref}:${n.decided_at}`}>
                <div className="dwr-notes__head">
                  <span className="dwr-ref">{n.ref}</span>
                  <Lozenge appearance={STATUS_APPEARANCE[n.status] ?? 'default'}>{STATUS_LABELS[n.status] ?? n.status}</Lozenge>
                  <strong>{n.title}</strong>
                </div>
                <div className="dw-note">{n.note}</div>
                <div className="dwr-need__when">{n.decided_by_name ?? 'A Jira user'} · {formatDate(n.decided_at)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** How the person decided, in the misses list: "Rejected as False positive". */
const decidedAs = (m) => `${STATUS_LABELS[m.status] ?? m.status}${m.status === 'rejected' && m.reason ? ` as ${REASON_LABELS[m.reason] ?? m.reason}` : ''}`;

/** One axis of the score: "2 of 3 called", with the rate from 5 decisions; "none yet" when absent. */
const axisText = (a) => (a ? `${a.agreed} of ${a.n} called${a.rate !== undefined ? ` (${Math.round(a.rate * 100)}%)` : ''}` : 'none yet');

/** "Did Dowser call it?": the headline, the per-lens table (a rate only from 5 decisions) and the newest misses. */
function Calls({ prediction: p }) {
  return (
    <div className="dwr-decided">
      <div>
        <p className="dwr-reading">{predictionLine(p)}</p>
        <table className="dw-table dwr-trust">
          <thead><tr><th scope="col">Lens</th><th scope="col">Decisions</th><th scope="col">Called</th><th scope="col">Rated higher</th><th scope="col">Rated lower</th><th scope="col">Rate</th></tr></thead>
          <tbody>
            {p.lenses.map((l) => (
              <tr key={l.lens}>
                <th scope="row"><span className="dwr-trust__slice"><LensDot lens={l.lens} />{LENS_LABELS[l.lens] ?? l.lens}</span></th>
                <td>{l.n}</td><td>{l.agreed}</td><td>{l.overrated}</td><td>{l.underrated}</td>
                <td>{l.rate !== undefined ? `${Math.round(l.rate * 100)}%` : <span className="dwr-muted">from 5 decisions</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(p.blind || p.seen) && (
          <p className="dwr-reading">
            Decided with the prediction sealed: {axisText(p.blind)}. Decided with it shown: {axisText(p.seen)}.
            <span className="dwr-muted"> Blind verdicts (Settings) separate calibration from following Dowser&rsquo;s call.</span>
          </p>
        )}
        {(p.methods ?? []).length > 0 && (
          <p className="dwr-muted">By how the scan checked: {p.methods.map((m) => `${m.method} ${axisText(m)}`).join('; ')}.</p>
        )}
      </div>
      <div>
        <h4 className="dwr-h4 dwr-h4--first">Newest misses</h4>
        {p.misses.length === 0
          ? <p className="dwr-muted">No miss yet: every scored decision matched the prediction.</p>
          : (
            <ul className="dwr-notes">
              {p.misses.map((m) => (
                <li key={`${m.ref}:${m.decided_at}`}>
                  <div className="dwr-notes__head">
                    <span className="dwr-ref">{m.ref}</span>
                    <Lozenge appearance={STATUS_APPEARANCE[m.status] ?? 'default'}>{decidedAs(m)}</Lozenge>
                    <strong>{m.title}</strong>
                  </div>
                  <p className="dwr-notes__text"><strong>Dowser said {VERDICT_LABELS[m.predicted] ?? m.predicted}</strong>{m.predicted_why ? `: ${m.predicted_why}` : ''}</p>
                  {m.note && <div className="dw-note">{m.note}</div>}
                  <div className="dwr-need__when"><LensDot lens={m.lens} /> {LENS_LABELS[m.lens] ?? m.lens} · {formatDate(m.decided_at)}</div>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}

/** `technical|doc-drift|-|S` -> its parts, named. */
export function sliceParts(slice) {
  const [category, lens, risk, size] = String(slice).split('|');
  return { category: category === '-' ? undefined : category, lens, risk: risk === '-' ? undefined : risk, size: size === '-' ? undefined : size };
}

/** The Learning tab's Trust section: each slice's level against its ceiling, its agreement over n, then the events. */
function Trust({ trust }) {
  const slices = [...trust.slices].sort((a, b) => b.level - a.level || b.n - a.n || a.slice.localeCompare(b.slice));
  const events = [...trust.events].reverse();
  return (
    <div className="dwr-decided">
      <div>
        <h4 className="dwr-h4 dwr-h4--first">Slices</h4>
        <table className="dw-table dwr-trust">
          <thead><tr><th scope="col">Slice</th><th scope="col">Level</th><th scope="col">Agreement</th><th scope="col">Decisions</th></tr></thead>
          <tbody>
            {slices.map((s) => {
              const p = sliceParts(s.slice);
              return (
                <tr key={s.slice}>
                  <th scope="row">
                    <span className="dwr-trust__slice"><LensDot lens={p.lens} />{LENS_LABELS[p.lens] ?? p.lens}</span>
                    <span className="dwr-need__when"> {[p.category, p.size && `size ${p.size}`, p.risk].filter(Boolean).join(' · ')}</span>
                  </th>
                  <td><Lozenge appearance={s.level > 0 ? 'success' : 'default'}>L{s.level}</Lozenge> <span className="dwr-muted">of {s.ceiling}</span></td>
                  <td>{s.agreement !== undefined ? `${Math.round(s.agreement * 100)}%` : <span className="dwr-muted">none yet</span>}</td>
                  <td>{s.n}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
        <h4 className="dwr-h4 dwr-h4--first">Changes</h4>
        {events.length === 0
          ? <p className="dwr-muted">No slice has changed level yet. A product slice earns level 1 after 20 decisions with at least 90% agreement.</p>
          : (
            <ul className="dwr-notes">
              {events.map((e, i) => {
                const p = sliceParts(e.slice);
                return (
                  <li key={`${e.at}:${i}`}>
                    <div className="dwr-notes__head">
                      <Lozenge appearance={e.to > e.from ? 'success' : 'removed'}>L{e.from} to L{e.to}</Lozenge>
                      <LensDot lens={p.lens} /><span>{LENS_LABELS[p.lens] ?? p.lens}{p.size && <span className="dwr-muted"> · size {p.size}</span>}</span>
                    </div>
                    <p className="dwr-notes__text">{trustChangeReason(e)}</p>
                    <div className="dwr-need__when">{formatDate(e.at)}{e.agreement !== undefined && <> · {Math.round(e.agreement * 100)}% of {e.n}</>}</div>
                  </li>
                );
              })}
            </ul>
          )}
      </div>
    </div>
  );
}

function Decided({ rules, outcomes }) {
  return (
    <div className="dwr-decided">
      {rules.length > 0 && (
        <div>
          <h4 className="dwr-h4 dwr-h4--first">Decided rules</h4>
          <ul className="dwr-notes">
            {rules.map((x) => (
              <li key={x.id}>
                <div className="dwr-notes__head">
                  <Lozenge appearance={x.state === 'accepted' ? 'success' : 'default'}>{x.state === 'accepted' ? 'Accepted' : x.state === 'retired' ? 'Retired' : 'Declined'}</Lozenge>
                  <LensDot lens={x.lens} /><span>{LENS_LABELS[x.lens] ?? x.lens}</span>
                </div>
                <p className="dwr-notes__text">{x.text}</p>
                <div className="dwr-need__when">{x.decided_by_name ?? 'A Jira user'}{x.decided_at && <> · {formatDate(x.decided_at)}</>}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {outcomes.length > 0 && (
        <div>
          <h4 className="dwr-h4 dwr-h4--first">Recorded outcomes</h4>
          <ul className="dwr-notes">
            {outcomes.map((o) => (
              <li key={o.ref}>
                <div className="dwr-notes__head">
                  <Lozenge appearance={RATING_APPEARANCE[o.rating] ?? 'default'}>{RATINGS.find((x) => x.code === o.rating)?.mark} {RATING_LABELS[o.rating] ?? o.rating}</Lozenge>
                  <span className="dwr-ref">{o.ref}</span>
                  <strong>{o.title}</strong>
                  <span className="dwr-need__when">{o.issue_ref}</span>
                </div>
                {o.note && <div className="dw-note">{o.note}</div>}
                <div className="dwr-need__when">{o.decided_by_name ?? 'A Jira user'} · {formatDate(o.recorded_at)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
