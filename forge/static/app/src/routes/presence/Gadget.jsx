// The dashboard gadget (jira:dashboardGadget, 400 to 800 px wide, about 260 high): how much of the backlog is still true,
// from the newest check the person may see. While a check runs it follows the count; it never starts one itself.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../../api.js';
import { Button } from '../../components/ui.jsx';
import { formatDate, relativeTime } from '../../components/labels.js';
import FieldMap from '../../field/FieldMap.jsx';
import { useRunField } from './useCheck.js';
import { VERDICT, VERDICT_ORDER, headline } from './verdicts.js';
import { Glyph, NotLoaded, openCheckPage } from './parts.jsx';

/** @typedef {{run?: import('./useCheck.js').Run, items: import('./useCheck.js').Item[], backlog?: {open: number, checked: number}}} Latest */

const FOLLOW_MS = 4000;

/** @param {{context: any}} _props */
export default function Gadget(_props) {
  const { status, data, error, reload } = useLatest();
  const run = data?.run;
  const going = run?.status === 'running' || run?.status === 'queued';
  const field = useRunField(run?.status === 'done' ? run.id : undefined);
  if (status === 'loading') return <main className="pz pz-gadget"><GadgetSkeleton /></main>;
  if (status === 'error') return <main className="pz pz-gadget"><NotLoaded what="The backlog check" error={error} onRetry={reload} /></main>;
  const items = data?.items ?? [];
  const counts = { built: 0, contradicted: 0, real: 0, unclear: 0 };
  for (const i of items) if (i.verdict) counts[i.verdict] += 1;
  const checked = VERDICT_ORDER.reduce((n, v) => n + counts[v], 0);
  // a single ticket checked from its issue is not a backlog check: "1 of 1" would say nothing about the backlog
  if (!run || run.tickets < 2 || (!checked && !going)) return <main className="pz pz-gadget"><Invite failed={run?.status === 'failed' ? run : undefined} /></main>;
  const h = headline(counts, going ? run.tickets : checked);
  const closed = items.filter((i) => i.applied?.as === 'close').length;
  return (
    <main className={`pz pz-gadget${field ? ' pz-gadget--map' : ''}`}>
      <section className="pz-gadget__say">
        {going
          ? <h2 className="pz-big"><b>{checked}</b>{' '}<span>of {run.tickets} tickets checked so far</span></h2>
          : <h2 className="pz-big">{h.n !== undefined && <b data-verdict={h.tone}>{h.n}</b>}{' '}<span>{h.of}</span></h2>}
        <Bar counts={counts} total={going ? run.tickets : checked} />
        <ul className="pz-legend">
          {VERDICT_ORDER.filter((v) => counts[v]).map((v) => <li key={v}><Glyph verdict={v} size={16} /><b>{counts[v]}</b> {VERDICT[v].count}</li>)}
        </ul>
        <div className="pz-foot">
          <p className="pz-note">
            {going ? 'Claude is reading' : <>Checked <span title={formatDate(run.finished_at ?? run.started_at)}>{relativeTime(run.finished_at ?? run.started_at)}</span> in</>} {run.repo}.
            {!going && checked < run.tickets && ` ${run.tickets - checked} of ${run.tickets} tickets were not reached.`}
            {!going && data?.backlog && ` ${data.backlog.checked.toLocaleString('en-GB')} of ${data.backlog.open.toLocaleString('en-GB')} open tickets checked so far.`}
            {closed > 0 && ` ${closed} closed with the proof.`}
          </p>
          <Button compact onClick={openCheckPage}>{going ? 'Watch it' : 'Open the full check'}</Button>
        </div>
      </section>
      {field && <div className="pz-gadget__field"><FieldMap state={field} height={228} /></div>}
    </main>
  );
}

/** The newest check, followed while it runs. A failed follow-up keeps what is on screen. */
function useLatest() {
  const [s, setS] = useState(/** @type {{status: 'loading' | 'ready' | 'error', data?: Latest, error?: any}} */ ({ status: 'loading' }));
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    call('audit.latest').then(
      (data) => { if (mine === asked.current) setS({ status: 'ready', data }); },
      (error) => { if (mine === asked.current) setS((was) => (was.data ? { ...was } : { status: 'error', error })); },
    );
  }, []);
  useEffect(() => { load(); return () => { asked.current += 1; }; }, [load]);
  useEffect(() => {
    if (s.data?.run?.status !== 'running' && s.data?.run?.status !== 'queued') return undefined;
    const t = setTimeout(load, FOLLOW_MS);
    return () => clearTimeout(t);
  }, [s, load]);
  return { ...s, reload: () => { setS({ status: 'loading' }); load(); } };
}

/** The four verdicts as one bar; the part not checked yet stays empty. @param {{counts: Record<string, number>, total: number}} p */
function Bar({ counts, total }) {
  const parts = VERDICT_ORDER.filter((v) => counts[v]);
  return (
    <div className="pz-bar" role="img" aria-label={parts.map((v) => `${counts[v]} ${VERDICT[v].count}`).join(', ') || 'Nothing checked yet'}>
      {parts.map((v) => <span key={v} data-verdict={v} style={{ width: `${(100 * counts[v]) / total}%` }} />)}
    </div>
  );
}

/** @param {{failed?: import('./useCheck.js').Run}} p */
function Invite({ failed }) {
  return (
    <div className="pz-invite">
      <h2>How much of your backlog is already done?</h2>
      <p>{failed
        ? `The last check did not finish. ${failed.error?.message ?? ''}`.trim()
        : 'Claude reads the code for every ticket and names the ones you can close, each with the line that proves it.'}</p>
      <Button appearance="primary" onClick={openCheckPage}>Check the backlog</Button>
    </div>
  );
}

function GadgetSkeleton() {
  return (
    <div role="status" aria-label="Loading the backlog check" aria-busy="true" className="pz-skel">
      <div className="dw-skel pz-skel__big" />
      <div className="dw-skel pz-skel__bar" />
      <div className="dw-skel pz-skel__line" />
      <div className="dw-skel pz-skel__line" />
    </div>
  );
}
