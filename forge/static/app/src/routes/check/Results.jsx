// @ts-check
// After: the number, the four answers in one bar, every ticket beside its proof, one confirmed step into Jira, and what
// no ticket asked for.
import React, { createContext, useEffect, useMemo, useState } from 'react';
import { router } from '@forge/bridge';
import { call } from '../../api.js';
import { Button } from '../../components/ui.jsx';
import { inboxUrl } from '../../components/deeplink.js';
import { safeHref } from '../../safeHref.js';
import FieldMap, { VerdictMark } from '../../field/FieldMap.jsx';
import { isExample } from '../../replay/example.js';
import { Prose } from './Prose.jsx';
import { ApplyDialog, CommentPreview } from './ApplyDialog.jsx';
import { MEANS, ORDER, WORD, codeUrl, count, countOf, easiestFirst, headline, linesOf, listText, proofText, quotesSaid, sameLine, TEST, sentence, span, ticketsOf, when } from './model.js';

/** The Jira site's address, for links to issues made here. */
const Site = createContext('');

/** @typedef {import('./model.js').Ticket} Ticket @typedef {import('./model.js').Verdict} Verdict */

/**
 * A link that leaves the frame: Forge opens it, and a plain new tab is the fallback.
 * @param {{href: string | undefined, children: React.ReactNode, className?: string, label?: string}} props
 */
export function Out({ href, children, className, label }) {
  const safe = safeHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return <a className={className} href={safe} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={(e) => { e.preventDefault(); router.open(safe).catch(() => window.open(safe, '_blank', 'noopener')); }}>{children}</a>;
}

/**
 * @param {{context: any, field: import('../../field/state.js').FieldState, run?: any, items?: any[], gaps?: any[], backlog?: {open: number, checked: number}, perCheck?: number, onNext?: (runId: string) => void, unsaved?: string, onRetry?: () => void,
 *   canClose: boolean, projects: {key: string, name: string}[], recorded: boolean, headRef: React.RefObject<HTMLHeadingElement | null>, onAgain: () => void, mapHeight: number}} props
 */
export function Results({ context, field, run, items, gaps, backlog, perCheck, onNext, unsaved, onRetry, canClose, projects, recorded, headRef, onAgain, mapHeight }) {
  const base = useMemo(() => ticketsOf(items, field), [items, field]);
  const [applied, setApplied] = useState(/** @type {Record<string, any>} */ ({}));
  // a recording's tickets live on another site: their keys are text here, never links
  const tickets = useMemo(() => base.map((t) => ({ ...t, ...(recorded ? { url: undefined } : {}), ...(applied[t.key] ? { applied: applied[t.key] } : {}) })), [base, applied, recorded]);
  const checked = tickets.filter((t) => t.verdict).length;
  const counts = countOf(tickets);
  const h = headline(tickets.length, checked, counts);
  const failed = (run?.status ?? field.status) === 'failed';
  const jira = run?.source === 'jira';
  const built = easiestFirst(tickets.filter((t) => t.verdict === 'built'));
  const example = !recorded && isExample(run, tickets);
  const pickable = jira && !recorded && !unsaved ? built.filter((t) => !t.applied) : [];
  const action = canClose ? 'close' : 'comment';

  const [picked, setPicked] = useState(() => new Set(canClose ? built.filter((t) => !t.applied).map((t) => t.key) : []));
  const [open, setOpen] = useState(() => { const t = built[0] ?? tickets.find((x) => x.quotes.length); return new Set(t ? [t.key] : []); });
  const [asking, setAsking] = useState(/** @type {{action: 'close' | 'comment', tickets: Ticket[]} | undefined} */ (undefined));
  const [reading, setReading] = useState(false);
  // a run over a Jira project files new issues there; a GitHub backlog has no project of its own
  const [target, setTarget] = useState(() => run?.jira_project ?? projects[0]?.key ?? '');
  const create = useCreate(run, target);
  const may = !recorded && !example && !unsaved && Boolean(target);
  const chosen = pickable.filter((t) => picked.has(t.key));
  const toggle = (/** @type {Set<string>} */ s, /** @type {string} */ k) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; };
  const show = (/** @type {string} */ key) => {
    setOpen((s) => new Set(s).add(key));
    requestAnimationFrame(() => { const el = document.getElementById(`dck-t-${key}`); el?.scrollIntoView({ block: 'center' }); el?.querySelector('button')?.focus({ preventScroll: true }); });
  };
  const held = tickets.reduce((n, t) => n + t.quotes.length, 0);
  const struck = tickets.reduce((n, t) => n + t.struckCount, 0);
  const said = quotesSaid(held, struck);
  const usage = run?.usage ?? field.usage;
  const ms = run?.ms ?? field.ms;
  const found = gaps ?? field.gaps;

  return (
    <Site.Provider value={context?.siteUrl ?? ''}>
      <section className="dck-stage dck-stage--after" aria-labelledby="dck-head">
        <div className="dck-after">
          <div className="dck-after__copy">
            <p className="dck-facts"><span>{run?.repo ?? field.repo}</span>{jira && <span>against {run.jira_project}</span>}{run?.source === 'github' && <span>{example ? 'against its own backlog, the example' : 'against its GitHub issues'}</span>}{run?.started_at && <span>{when(run.started_at)}</span>}</p>
            <h1 id="dck-head" className={`dck-head${h.tone ? ` dck-v--${h.tone}` : ''}`} tabIndex={-1} ref={headRef}>
              <span className="dck-head__lead">{h.lead} </span>
              <span className="dck-head__main">{h.number && <><strong>{h.number}</strong> </>}{h.rest}</span>
            </h1>
            <p className="dck-after__rest">
              {h.note && <>{h.note} </>}
              {held > 0 && <>{said[0]}{said[1] > 0 && <em>{said[1]}</em>}{said[2]}</>}
            </p>
            <p className="dck-after__proof">
              {typeof ms === 'number' && <>The check took {span(ms)}{typeof usage?.cost_usd === 'number' ? ` and cost $${usage.cost_usd.toFixed(2)}` : ''}.</>}
            </p>
          </div>
          <div className="dck-after__map"><FieldMap state={field} height={mapHeight} legend={false} fade={0.12} onSelectTicket={show} /></div>
        </div>
        <Bar counts={counts} unchecked={tickets.length - checked} />
        {backlog && run && perCheck && onNext && !recorded && <Progress backlog={backlog} run={run} perCheck={perCheck} onNext={onNext} />}
      </section>

      {unsaved && <div className="dck-note dck-note--warn" role="alert"><p>The saved result could not load: {unsaved} This page shows what the check reported while it ran.</p><Button onClick={onRetry}>Retry</Button></div>}
      {(checked < tickets.length || run?.error) && !unsaved && (
        <div className="dck-note dck-note--warn" role="status">
          <p>{run?.error?.message ? sentence(run.error.message) : `${failed ? 'The check stopped early. ' : ''}${count(tickets.length - checked, 'ticket')} ${tickets.length - checked === 1 ? 'was' : 'were'} not checked.`} {checked < tickets.length && 'The answers below stand.'}</p>
          {!recorded && <Button onClick={onAgain}>Check again</Button>}
        </div>
      )}

      {pickable.length > 0 && (
        <div className="dck-act" role="group" aria-label="Tickets that are already done">
          <label className="dck-act__all">
            <input type="checkbox" className="dw-checkbox" checked={chosen.length === pickable.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < pickable.length; }}
              onChange={() => setPicked(chosen.length === pickable.length ? new Set() : new Set(pickable.map((t) => t.key)))} />
            Select the {pickable.length} already done
          </label>
          <span className="dck-act__n" aria-live="polite">{chosen.length > 0 && `${chosen.length} selected`}</span>
          <span className="dck-spacer" />
          {!canClose && <span className="dck-act__why" id="dck-why"><Why /></span>}
          <Button appearance="primary" className="dck-act__go" disabled={canClose && !chosen.length} aria-describedby={canClose ? undefined : 'dck-why'} onClick={() => setAsking({ action, tickets: chosen.length ? chosen : pickable })}>
            {canClose ? (chosen.length ? `Close ${chosen.length} with proof` : 'Close with proof') : `Comment the proof on ${chosen.length || (pickable.length > 1 ? `all ${pickable.length}` : pickable.length)}`}
          </Button>
        </div>
      )}
      {recorded && built.length > 0 && <div className="dck-act dck-act--off"><p>This is a recording, so nothing here changes Jira. <Why /></p></div>}
      {example && (
        <div className="dck-act dck-act--off">
          <p>These are Dowser's own tickets, so there is nothing to change in your Jira. On a project of yours, Dowser puts the proof on the ticket, and you decide.</p>
          <span className="dck-spacer" />
          {built.length > 0 && !unsaved && <Button onClick={() => setReading(true)}>See the comment Dowser would post</Button>}
          <Button onClick={onAgain}>Check your own backlog</Button>
        </div>
      )}
      {run?.source === 'github' && !recorded && !example && (
        <div className="dck-act dck-act--off">
          <p>These are GitHub issues, and Dowser does not write to GitHub.{built.length > 0 && ' Open one to copy its proof, and paste it there.'}</p>
          <span className="dck-spacer" />
          {projects.length > 0 && !unsaved && (
            <label className="dck-act__to">New Jira issues go to{' '}
              <select className="dw-select" value={target} onChange={(e) => setTarget(e.target.value)}>{projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}</select>
            </label>
          )}
        </div>
      )}

      <div className="dck-groups">
        {ORDER.filter((v) => counts[v] > 0).map((v) => (
          <section key={v} className={`dck-group dck-v--${v}`} aria-labelledby={`dck-g-${v}`}>
            <header className="dck-group__head">
              <h2 id={`dck-g-${v}`} tabIndex={-1}><VerdictMark verdict={v} />{WORD[v]} <span className="dck-group__n">{counts[v]}</span></h2>
              <p>{MEANS[v]}</p>
              {v === 'real' && counts.real > 1 && <span className="dck-group__do"><Copy label="Copy as a list" text={listText(tickets.filter((t) => t.verdict === v), run)} /></span>}
            </header>
            <ul className="dck-list">
              {(v === 'built' ? built : tickets.filter((t) => t.verdict === v)).map((t) => (
                <Row key={t.key} t={t} run={run} open={open.has(t.key)} onToggle={() => setOpen((s) => toggle(s, t.key))}
                  pick={pickable.some((p) => p.key === t.key) ? { on: picked.has(t.key), set: () => setPicked((s) => toggle(s, t.key)) } : undefined}
                  onComment={jira && !recorded && !unsaved && (v === 'contradicted' || v === 'real') && t.quotes.length > 0 && !t.applied ? () => setAsking({ action: 'comment', tickets: [t] }) : undefined}
                  copy={run?.source === 'github' && !example} make={may && run?.source === 'github' && v !== 'built' ? create : undefined} />
              ))}
            </ul>
          </section>
        ))}
        {checked < tickets.length && (
          <section className="dck-group" aria-labelledby="dck-g-none">
            <header className="dck-group__head"><h2 id="dck-g-none" tabIndex={-1}>Not checked <span className="dck-group__n">{tickets.length - checked}</span></h2><p>The check ended before it reached these.</p></header>
            <ul className="dck-list dck-list--plain">{tickets.filter((t) => !t.verdict).map((t) => <li key={t.key}><Out className="dck-key" href={t.url}>{t.key}</Out> {t.title}</li>)}</ul>
          </section>
        )}
      </div>

      {found.length > 0 && <Gaps gaps={found} tickets={tickets} run={run} recorded={recorded} make={may ? create : undefined} context={context} />}

      {reading && run && built.length > 0 && <CommentPreview runId={run.id} ticket={built[0]} onClose={() => setReading(false)} />}
      {asking && run && (
        <ApplyDialog runId={run.id} action={asking.action} tickets={asking.tickets}
          onApplied={(list) => setApplied((m) => ({ ...m, ...Object.fromEntries(list.map((r) => [r.key, { as: asking.action, at: new Date().toISOString() }])) }))}
          onClose={() => setAsking(undefined)} />
      )}
    </Site.Provider>
  );
}

/**
 * How far the checks have come through the whole backlog, and the next step. @param {{backlog: {open: number, checked: number}, run: any,
 *   perCheck: number, onNext: (runId: string) => void}} props
 */
function Progress({ backlog, run, perCheck, onNext }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const left = backlog.open - backlog.checked;
  const n = Math.min(perCheck, left);
  async function next() {
    setBusy(true); setProblem('');
    try { onNext((await call('audit.start', { source: 'jira', jira_project: run.jira_project, repo_url: run.repo_url })).run_id); } catch (e) {
      setBusy(false); setProblem(sentence(/** @type {any} */ (e)?.message ?? 'The check could not start'));
    }
  }
  return (
    <div className="dck-far">
      <p><strong>{backlog.checked.toLocaleString('en-GB')}</strong> of {count(backlog.open, 'open ticket')} checked so far</p>
      {problem && <p className="dck-far__problem" role="alert">{problem}</p>}
      {left > 0 && <Button appearance="primary" busy={busy} onClick={next}>{n === 1 ? 'Check the last one' : `Check the next ${n}`}</Button>}
    </div>
  );
}

/** One bar, four colours, each answer named with its count: colour never carries it alone. @param {{counts: any, unchecked: number}} props */
function Bar({ counts, unchecked }) {
  const jump = (/** @type {string} */ v) => { const el = document.getElementById(`dck-g-${v}`); el?.scrollIntoView({ block: 'start' }); el?.focus({ preventScroll: true }); };
  return (
    <div className="dck-bar">
      <div className="dck-bar__track" aria-hidden="true">
        {ORDER.filter((v) => counts[v]).map((v) => <span key={v} className={`dck-v--${v}`} style={{ flexGrow: counts[v] }} />)}
        {unchecked > 0 && <span className="dck-bar__rest" style={{ flexGrow: unchecked }} />}
      </div>
      <ul className="dck-bar__key">
        {ORDER.filter((v) => counts[v]).map((v) => (
          <li key={v} className={`dck-v--${v}`}>
            <button type="button" onClick={() => jump(v)} aria-label={`${counts[v]} ${WORD[v]}, go to the list`}><VerdictMark verdict={v} /><strong>{counts[v]}</strong><span>{WORD[v]}</span></button>
          </li>
        ))}
        {unchecked > 0 && <li><button type="button" onClick={() => jump('none')} aria-label={`${unchecked} not checked, go to the list`}><strong>{unchecked}</strong><span>Not checked</span></button></li>}
      </ul>
    </div>
  );
}

/** Quoted code with its line numbers. @param {{q: import('./model.js').Quote, struck?: boolean}} props */
function Lines({ q, struck = false }) {
  return (
    <div className="dck-lines">
      {linesOf(q).map((l) => <pre key={l.n}><span className="dck-ln" aria-hidden="true">{l.n}</span><code>{struck ? <s>{l.text}</s> : l.text}</code></pre>)}
    </div>
  );
}

/** The quotes of one file together, in line order. @param {import('./model.js').Quote[]} quotes @returns {[string, import('./model.js').Quote[]][]} */
function byFile(quotes) {
  /** @type {Map<string, import('./model.js').Quote[]>} */
  const m = new Map();
  for (const q of quotes) m.set(q.path, [...(m.get(q.path) ?? []), q].sort((a, b) => a.line - b.line));
  return [...m];
}

const DONE_AS = { close: 'Closed with proof', comment: 'Proof added', create: 'Issue created' };

/** @param {{t: Ticket, run: any, open: boolean, onToggle: () => void, pick?: {on: boolean, set: () => void}, onComment?: () => void, copy: boolean, make?: ReturnType<typeof useCreate>}} props */
function Row({ t, run, open, onToggle, pick, onComment, copy, make }) {
  const body = `dck-b-${t.key}`;
  return (
    <li className={`dck-row${open ? ' dck-row--open' : ''}`} id={`dck-t-${t.key}`}>
      <div className="dck-row__head">
        {pick ? <input type="checkbox" className="dw-checkbox dck-row__pick" checked={pick.on} onChange={pick.set} aria-label={`Select ${t.key}, ${t.title}`} /> : <span className="dck-row__pick" />}
        <button type="button" className="dck-row__btn" aria-expanded={open} aria-controls={body} onClick={onToggle}>
          <span className="dck-key">{t.key}</span>
          <span className="dck-row__text"><span className="dck-row__title">{t.title}</span><span className="dck-row__line">{t.headline}</span></span>
          <span className="dck-row__meta">
            {t.applied && <span className="dck-did">{DONE_AS[t.applied.as] ?? 'Done'}</span>}
            {t.struckCount > 0 && <span className="dck-struckn">{t.struckCount} struck</span>}
            {t.quotes.length > 0 && <span>{count(t.quotes.length, 'quote')}</span>}
          </span>
          <svg className="dck-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6 L8 10 L12 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      {open && (
        <div className="dck-proof" id={body}>
          <div className="dck-proof__ask">
            <h3>The ticket asks</h3>
            <p className="dck-proof__title">{t.title}</p>
            {t.body && <Prose text={t.body} />}
            <p className="dck-proof__links">
              {t.url && <Out href={t.url}>Open {t.key}</Out>}
              {copy && t.quotes.length > 0 && <Copy label="Copy the proof" text={proofText(t, run)} />}
              {onComment && <Button compact onClick={onComment}>{t.verdict === 'real' ? 'Comment what is missing' : 'Comment the proof'}</Button>}
              {make && <Make id={t.key} make={make} done={t.applied?.issue_key} />}
            </p>
          </div>
          <div className="dck-proof__code">
            <h3>The code says</h3>
            {t.quotes.length === 0 && <p className="dck-proof__none">No line of the code settles this ticket.</p>}
            {byFile(t.quotes).map(([path, quotes]) => (
              <figure key={path} className="dck-quote">
                <figcaption><Out href={codeUrl(run, path, quotes[0].line)} label={`${path}, line ${quotes[0].line}, on GitHub`}>{path}<b>:{quotes.map((q) => q.line).join(', ')}</b></Out><span>Found in the file</span></figcaption>
                {quotes.map((q) => <Lines key={`${q.line}${q.text}`} q={q} />)}
              </figure>
            ))}
            {t.struck.map((q, i) => (
              <figure key={`s${i}`} className="dck-quote dck-quote--struck">
                <figcaption><span>{q.path}:{q.line}</span><em>Struck: not found in the file</em></figcaption>
                <Lines q={q} struck />
              </figure>
            ))}
            {t.struckCount > t.struck.length && <p className="dck-proof__none">{count(t.struckCount - t.struck.length, 'more quote')} not found in the file.</p>}
          </div>
        </div>
      )}
    </li>
  );
}

/** Copies text; a frame that forbids the clipboard API still allows a selected field. @param {{text: string, label: string}} props */
function Copy({ text, label }) {
  const [said, setSaid] = useState('');
  useEffect(() => { if (!said) return undefined; const t = setTimeout(() => setSaid(''), 3000); return () => clearTimeout(t); }, [said]);
  async function copy(/** @type {React.MouseEvent<HTMLButtonElement>} */ e) {
    const button = e.currentTarget;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const area = document.createElement('textarea');
      area.value = text; area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.append(area); area.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      area.remove(); button.focus();
    }
    setSaid(ok ? 'Copied' : 'The browser did not allow copying');
  }
  return <><Button compact onClick={copy}>{label}</Button><span role="status">{said}</span></>;
}

/**
 * Makes Jira issues of gaps and GitHub tickets, one at a time. @param {any} run @param {string} target the project they go to
 */
function useCreate(run, target) {
  const [state, setState] = useState(/** @type {Record<string, {busy?: boolean, key?: string, error?: string}>} */ ({}));
  const id = run?.id;
  async function create(/** @type {string} */ key) {
    const put = (/** @type {{busy?: boolean, key?: string, error?: string}} */ v) => setState((s) => ({ ...s, [key]: v }));
    put({ busy: true });
    try {
      const { results } = await call('audit.apply', { run_id: id, keys: [key], action: 'create', jira_project: target });
      const r = results.find((/** @type {any} */ x) => x.key === key);
      put(r?.ok ? { key: r.issue_key ?? '' } : { error: sentence(r?.message ?? 'Jira did not create the issue') });
    } catch (e) { put({ error: sentence(/** @type {any} */ (e)?.message ?? 'Jira did not create the issue') }); }
  }
  return { state, create, target };
}

/** "Create the issue", then the issue it became, or why not. @param {{id: string, make: ReturnType<typeof useCreate>, done?: string}} props */
function Make({ id, make, done }) {
  const s = make.state[id] ?? (done ? { key: done } : {});
  const site = React.useContext(Site);
  return (
    <>
      {s.key === undefined && <Button compact busy={s.busy} onClick={() => make.create(id)}>Create the issue in {make.target}</Button>}
      {s.key !== undefined && <span role="status">Created {s.key ? <Out href={`${site}/browse/${s.key}`}>{s.key}</Out> : 'the issue'}</span>}
      {s.error && <span className="dck-problem" role="alert">{s.error}</span>}
    </>
  );
}

/** Who closes, and why: the measured rate of wrong "Already done" answers, with the measurement one click away. */
function Why() {
  return <>Dowser comments, you close. In our test it called {TEST.wrong} of {TEST.of} unfinished tickets done, so the last word is yours. <Out href={TEST.url}>See the test</Out></>;
}

/** What it saw beside the tickets. The model compares them with the titles only, so a gap on a line a ticket quotes says so and comes last. */
function Gaps({ gaps, tickets, run, recorded, make, context }) {
  // `i` stays the place in the stored list: it is the gap's key when an issue is made of it
  const sorted = gaps.map((/** @type {any} */ g, /** @type {number} */ i) => ({ g, i, near: sameLine(g, tickets) }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => Number(Boolean(a.near)) - Number(Boolean(b.near)));
  return (
    <section className="dck-gaps" aria-labelledby="dck-gaps-h">
      <header className="dck-gaps__head"><h2 id="dck-gaps-h">What the backlog may be missing</h2><p>Seen in the code while it read the tickets.</p></header>
      <ul>
        {sorted.map(({ g, i, near }) => {
          const to = g.ref ? inboxUrl(context?.extension?.location, g.ref) : undefined;
          return (
            <li key={g.title} className="dck-gap">
              <h3>{g.title}</h3>
              <p>{g.why}</p>
              <figure className="dck-quote"><figcaption><Out href={codeUrl(run, g.path, g.line)} label={`${g.path}, line ${g.line}, on GitHub`}>{g.path}<b>:{g.line}</b></Out></figcaption>
                <Lines q={{ path: g.path, line: g.line, text: g.quote }} /></figure>
              {near && <p className="dck-gap__near"><span className="dck-key">{near.key}</span> quotes this same line.</p>}
              {!recorded && (to || make) && (
                <div className="dck-gap__do">
                  {to ? <a href={to} onClick={(e) => { e.preventDefault(); router.navigate(to).catch(() => {}); }}>Open {g.ref} in the inbox</a> : <Make id={`gap:${i + 1}`} make={make} />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
