// @ts-check
// The backlog check (global page tab "Backlog check"), Dowser's front door: one screen, three moments. Before: one
// question, two inputs, one button. During: the map, while Claude reads the code for each ticket. After: the number, the
// proof, and one confirmed step into Jira. The page opens on what is true now: a running check is picked up again, a
// finished one shows its result.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../../api.js';
import { Button, useAsync } from '../../components/ui.jsx';
import { Mark } from '../../components/Brand.jsx';
import { isExample } from '../../replay/example.js';
import { loadRecording } from '../../replay/index.js';
import '../../field/field.css';
import './check.css';
import { ticketsPerCheck } from './github.js';
import { Before, RodArt } from './Before.jsx';
import { During } from './Stage.jsx';
import { Results } from './Results.jsx';
import { WORD, countOf, day, headline, sentence, ticketsOf } from './model.js';
import { reducedMotion, useLiveRun, useNow, useReplay } from './useRun.js';

/** The finished map stays a moment before the number takes over. */
const HOLD = 1800;
const SPEEDS = [1, 4];

/** @typedef {{at: 'before'} | {at: 'run', id: string, watched?: boolean} | {at: 'replay'}} Place */

/** @param {{context: any}} props */
export default function Check({ context }) {
  const options = useAsync(() => call('audit.options'), []);
  const recording = useAsync(loadRecording, []).data;
  const [place, setPlace] = useState(/** @type {Place | undefined} */ (undefined));
  const [working, setWorking] = useState(false);
  const headRef = useRef(/** @type {HTMLHeadingElement | null} */ (null));
  const last = options.status === 'ready' ? options.data.last_run : undefined;
  // a check that stopped early is no result to land on: the page starts over, says so, and links to what it found
  const stopped = last?.status === 'failed' ? last : undefined;
  const here = place ?? (last && !stopped ? { at: /** @type {const} */ ('run'), id: last.id } : { at: /** @type {const} */ ('before') });
  const go = useCallback((/** @type {Place} */ p) => { setPlace(p); window.scrollTo(0, 0); }, []);

  // A quota ends at a known time: the page offers the live check again by itself.
  const resets = options.status === 'ready' && !options.data.live.available ? Date.parse(options.data.live.resets_at ?? '') : NaN;
  const { reload } = options;
  useEffect(() => {
    if (!Number.isFinite(resets)) return undefined;
    const t = window.setTimeout(reload, Math.min(3_600_000, Math.max(30_000, resets - Date.now() + 2000)));
    return () => window.clearTimeout(t);
  }, [resets, reload]);

  // A new moment takes the focus to its heading, so a keyboard or screen reader user lands where the page now is.
  const moved = useRef(false);
  const focusHead = useCallback(() => { headRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (moved.current) focusHead(); moved.current = true; }, [place, focusHead]);

  const before = () => { go({ at: 'before' }); options.reload(); };
  return (
    <main className="dck">
      <header className="dck-bar0">
        <Mark size={24} /><span className="dwr-wordmark">Dowser</span><span className="dck-bar0__t">Backlog check</span>
        <span className="dck-spacer" />
        {here.at !== 'before' && !(here.at === 'run' && working) && <Button onClick={before}>{here.at === 'replay' ? 'Leave the recording' : 'New check'}</Button>}
      </header>
      {here.at === 'before' && <Before options={options} recording={recording} headRef={headRef} stopped={stopped} onReplay={() => go({ at: 'replay' })} onOpen={(id, watched) => go({ at: 'run', id, watched })} />}
      {here.at === 'run' && <LiveRun key={here.id} id={here.id} context={context} canClose={Boolean(options.data?.can_close)} projects={options.data?.projects ?? []} perCheck={ticketsPerCheck(options.data)} onNext={(/** @type {string} */ next) => go({ at: 'run', id: next, watched: true })} hint={last?.id === here.id ? last : undefined} headRef={headRef} focusHead={focusHead} onAgain={before} recorded={Boolean(recording)} onReplay={() => go({ at: 'replay' })} onWorking={setWorking} />}
      {here.at === 'replay' && recording && <Replay recording={recording} context={context} headRef={headRef} focusHead={focusHead} onAgain={before} />}
    </main>
  );
}

/** The map's height: a stage that leaves room for the tickets below it. @param {number} share @param {number} min @param {number} max */
function useHeight(share, min, max) {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => { const on = () => setH(window.innerHeight); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return Math.round(Math.min(max, Math.max(min, h * share)));
}

/** True once `over` held for a moment; at once when the page opened on a finished run. @param {boolean} over @param {boolean} watched */
function useSettled(over, watched) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!over) { setSettled(false); return undefined; }
    const t = window.setTimeout(() => setSettled(true), watched && !reducedMotion() ? HOLD : 0);
    return () => window.clearTimeout(t);
  }, [over, watched]);
  return over && settled;
}

function LiveRun({ id, context, canClose, projects, perCheck, onNext, hint, headRef, focusHead, onAgain, recorded, onReplay, onWorking }) {
  const s = useLiveRun(id);
  const seenRunning = useRef(false);
  if (s.status === 'running' || s.status === 'queued') seenRunning.current = true;
  const over = s.status === 'done' || s.status === 'failed';
  const after = useSettled(over, seenRunning.current);
  const now = useNow(!over);
  const height = useHeight(0.4, 280, 560);
  const run = s.run ?? hint;
  const working = !over && !s.missing;
  useEffect(() => { onWorking(working); return () => onWorking(false); }, [working, onWorking]);
  const answers = s.field.tickets.some((t) => t.verdict) || (s.items ?? []).some((i) => i.verdict);
  useEffect(() => { if (after && seenRunning.current) focusHead(); }, [after, focusHead]);

  if (s.missing) return <Dead headRef={headRef} title="This check cannot be shown." text={s.missing} onAgain={onAgain} recorded={recorded} onReplay={onReplay} />;
  if (over && s.status === 'failed' && !answers) {
    const e = run?.error ?? s.field.error;
    return <Dead headRef={headRef} title={FAILED[e?.code] ?? 'The check stopped before it found anything.'} text={sentence(e?.message ?? s.unsaved ?? 'The server gave no reason')} onAgain={onAgain} recorded={recorded} onReplay={onReplay} />;
  }
  if (after && !answers && s.status === 'done') {
    return <Dead calm headRef={headRef} title={run?.source === 'github' ? 'This repository has no open issues.' : `${run?.jira_project ?? 'This project'} has no open tickets.`} text="There is nothing to check, which is a fine place to be. Pick another project, or check a repository against its own GitHub issues." onAgain={onAgain} recorded={recorded} onReplay={onReplay} />;
  }
  const started = Date.parse(run?.started_at ?? '');
  return (
    <>
      <Announcer field={s.field} on={!after} done={after} />
      {after
        ? <Results context={context} field={s.field} run={run} items={s.items} gaps={s.gaps} backlog={s.backlog} perCheck={perCheck} onNext={onNext} unsaved={s.unsaved} onRetry={s.retry} canClose={canClose} projects={projects} recorded={false} headRef={headRef} onAgain={onAgain} mapHeight={300} />
        : <During live field={s.field} repo={s.field.repo ?? run?.repo ?? ''} of={run?.jira_project ? `against ${run.jira_project}` : run?.source === 'github' ? (isExample(run, s.field.tickets) ? 'against its own backlog, the example' : 'against its GitHub issues') : ''} height={height} headRef={headRef} now={now}
            elapsed={Number.isFinite(started) && !over ? now - started : undefined} quiet={s.lastAt && !over ? now - s.lastAt : 0} trouble={s.trouble} onRetry={s.retry} opening={s.status === 'opening'} queued={s.status === 'queued'} />}
    </>
  );
}

/** @type {Record<string, string>} */
const FAILED = {
  'too-large': 'This repository is too large to check.', 'not-found': 'The repository was not found.',
  quota: "The live check has used this hour's budget.", stalled: 'The check stopped answering.',
};

/** A run with nothing to show: what happened, and the ways on. */
function Dead({ headRef, title, text, onAgain, recorded, onReplay, calm = false }) {
  useEffect(() => { headRef.current?.focus({ preventScroll: true }); }, [headRef]);
  return (
    <section className={`dck-dead${calm ? ' dck-dead--calm' : ''}`} role={calm ? undefined : 'alert'}>
      <h1 className="dck-dead__h" tabIndex={-1} ref={headRef}>{title}</h1>
      <p>{text}</p>
      <p className="dck-dead__do"><Button appearance="primary" onClick={onAgain}>Start another check</Button>{recorded && <Button onClick={onReplay}>Watch a recorded check</Button>}</p>
      <RodArt className="dck-dead__art" />
    </section>
  );
}

/** A recording, played through the same screens. It is labelled for as long as it is on screen. */
function Replay({ recording, context, headRef, focusHead, onAgain }) {
  const p = useReplay(recording);
  const after = useSettled(p.ended, true);
  const height = useHeight(0.4, 280, 560);
  useEffect(() => { if (after) focusHead(); }, [after, focusHead]);
  const run = recording.run;
  return (
    <>
      <div className="dck-tape" role="group" aria-label="Recorded run">
        <span className="dck-tape__label"><span className="dck-tape__dot" aria-hidden="true" />Recorded run, {day(recording.recorded_at)}{p.waits > 0 && '. Waits skipped.'}</span>
        <span className="dck-tape__track" aria-hidden="true"><span style={{ transform: `scaleX(${p.length ? p.at / p.length : 0})` }} /></span>
        {p.ended ? <Button compact onClick={p.restart}>Play again</Button> : (
          <>
            <Button compact onClick={() => p.setPaused((v) => !v)}>{p.paused ? 'Play' : 'Pause'}</Button>
            <span className="dck-speed" role="group" aria-label="Speed">{SPEEDS.map((x) => <button key={x} type="button" aria-pressed={p.speed === x} onClick={() => p.setSpeed(x)}>{x}x</button>)}</span>
            <Button compact onClick={p.skip}>Skip to the end</Button>
          </>
        )}
      </div>
      <Announcer field={p.field} on={!after} done={after} />
      {after
        ? <Results context={context} field={p.field} run={run} items={recording.items} gaps={recording.gaps} canClose={false} projects={[]} recorded headRef={headRef} onAgain={onAgain} mapHeight={300} />
        : <During live={false} field={p.field} repo={recording.repo} of={run.jira_project ? `against ${run.jira_project}` : 'against its GitHub issues'} height={height} headRef={headRef} now={0} elapsed={p.ranFor} skipping={p.waiting} />}
    </>
  );
}

/** Says each answer once, and the result at the end. The reads are not announced: they are many and say little. */
function Announcer({ field, on, done }) {
  const said = useRef(/** @type {Set<string>} */ (new Set()));
  const first = useRef(true);
  const [text, setText] = useState('');
  const fresh = useMemo(() => field.tickets.filter((t) => t.verdict), [field.tickets]);
  useEffect(() => {
    const next = fresh.filter((t) => !said.current.has(t.key));
    next.forEach((t) => said.current.add(t.key));
    if (first.current) { first.current = false; if (next.length > 2) return; } // picked up part-way: do not read the past aloud
    if (on && next.length) setText(next.map((t) => `${t.key}: ${WORD[/** @type {import('./model.js').Verdict} */ (t.verdict)]}.`).join(' '));
  }, [fresh, on]);
  useEffect(() => {
    if (!done) return;
    const t = ticketsOf(undefined, field);
    const h = headline(t.length, t.filter((x) => x.verdict).length, countOf(t));
    setText(`The check is finished. ${[h.lead, h.number, h.rest].filter(Boolean).join(' ')}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  return <p className="dw-visually-hidden" aria-live="polite">{text}</p>;
}
