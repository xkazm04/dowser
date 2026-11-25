// Settings: one row per inbox (project_key from the skill's repo origin) with its default Accept target,
// a Jira project + issue type. Accept uses it unless the person overrides it in the Accept dialog.
// Below it, Lens direction: per inbox, one disclosure per lens with what the lens should focus on, leave out,
// the team's notes and (Doc drift only) the Confluence spaces to search. The scan reads it when it starts
// (`dowser_direction_get`); `direction.get` / `direction.set` here.
// The inbox list and the Jira project list load apart: when Jira will not list projects, the inboxes and Lens
// direction still show, the target selectors say they are unavailable, and a Retry sits beside them.
// Between them, Delegated triage: per inbox (never the sample), until a day and two daily limits for Temper's
// `dowser_verdicts_record` (forge/src/core/delegate.mjs). `settings.set` here is its only writer.
import React, { useState } from 'react';
import { call } from '../../api.js';
import { Button, ErrorState, SectionMessage, SkeletonList, useAsync } from '../../components/ui.jsx';
import { LENSES, LENS_LABELS, formatDay, plural } from '../../components/labels.js';
import { LensDot } from '../inbox/parts.jsx';
import { ITEMS_MAX, LINE_MAX, SPACES_MAX, labelled, listProblem } from './direction.js';
import './settings.css';
import { safeHref } from '../../safeHref.js';
import { router } from '@forge/bridge';
import { pageUrl } from '../../components/deeplink.js';
import { SetupChecklist } from '../../components/SetupChecklist.jsx';
import { SAMPLE_NAME, SampleChip } from '../../components/SampleStrip.jsx';

export default function Settings({ context }) {
  const data = useAsync(async () => ({ inboxes: (await call('settings.get')).inboxes ?? [] }), []);
  const jira = useAsync(async () => (await call('jira.projects')).projects ?? [], []);
  const inboxPage = pageUrl(context?.extension?.location, 'inbox');

  return (
    <main className="dwr-page dwr-page--narrow">
      <header className="dwr-page__bar">
        <h1 className="dwr-page__h1">Settings</h1>
      </header>
      <p className="dwr-page__intro">
        Each inbox receives the proposals of one repository. Accept creates the Jira issue in the project and issue type
        set here; the Accept dialog can override it for one proposal.
      </p>
      {data.status === 'loading' && <SkeletonList count={2} label="Loading settings" />}
      {data.status === 'error' && <ErrorState what="Settings" error={data.error} onRetry={data.reload} />}
      {data.status === 'ready' && data.data.inboxes.length === 0 && (
        <SectionMessage title="No inbox yet." role="status">
          <p>
            An inbox appears when a scan first pushes proposals. To look around first, load the sample on the{' '}
            {inboxPage
              ? <a href={inboxPage} onClick={(e) => { e.preventDefault(); router.navigate(inboxPage).catch(() => {}); }}>Inbox page</a>
              : 'Inbox page'}
            : a real Dowser scan of its own public repository.
          </p>
        </SectionMessage>
      )}
      {data.status === 'ready' && data.data.inboxes.length > 0 && (
        <section className="dwr-secs" aria-labelledby="dw-set-h">
        <div className="dwr-sec">
        <h2 className="dwr-sec__h" id="dw-set-h">Accept target per inbox</h2>
        {jira.status === 'error' && (
          <SectionMessage appearance="warning" title="Jira projects could not load.">
            <p>
              {String(jira.error?.message ?? 'Jira did not list projects.')} The saved targets below still apply to Accept; choosing a
              new one waits until Jira lists projects. <Button compact onClick={jira.reload}>Retry</Button>
            </p>
          </SectionMessage>
        )}
        <div className="dw-scroll">
        <table className="dw-table dwr-settings">
          <thead>
            <tr><th scope="col">Inbox</th><th scope="col">Jira project</th><th scope="col">Issue type</th><th scope="col"><span className="dw-visually-hidden">Save</span></th></tr>
          </thead>
          <tbody>
            {data.data.inboxes.map((inbox) => (
              <InboxRow key={inbox.project_key} inbox={inbox} projects={jira.status === 'ready' ? jira.data : undefined} loading={jira.status === 'loading'} />
            ))}
          </tbody>
        </table>
        </div>
        </div>
        <div className="dwr-sec">
          <h2 className="dwr-sec__h" id="dw-del-h">Delegated triage</h2>
          <p className="dwr-sec__hint">
            Let Temper, Dowser&rsquo;s daily improvement loop, accept and reject in an inbox until a day you choose, within daily
            limits. Its decisions show as &ldquo;Decided by Temper (delegate)&rdquo;, the Jira issues it creates carry the
            label dowser-delegate, and they never count toward trust. Only this page can switch it on or off.
          </p>
          {data.data.inboxes.some((i) => !i.sample)
            ? data.data.inboxes.filter((i) => !i.sample).map((inbox) => <DelegationInbox key={inbox.project_key} inbox={inbox} />)
            : <p className="dwr-muted" role="status">No inbox to delegate yet. The sample inbox takes no delegation; a scan&rsquo;s first push creates one.</p>}
        </div>
        <div className="dwr-sec">
          <h2 className="dwr-sec__h" id="dw-blind-h">Blind verdicts</h2>
          <p className="dwr-sec__hint">
            Seal Dowser&rsquo;s predicted verdict on open cards until you show it (the p key) or decide. Each decision then
            records whether it was made sealed, and Learning scores blind and seen agreement apart, so the score measures
            Dowser&rsquo;s calibration rather than how often you followed it. Off by default.
          </p>
          {data.data.inboxes.map((inbox) => <BlindInbox key={inbox.project_key} inbox={inbox} />)}
        </div>
        <div className="dwr-sec">
          <h2 className="dwr-sec__h" id="dw-dir-h">Lens direction</h2>
          <p className="dwr-sec__hint">
            Steer what each lens looks at. The next scan reads this when it starts; a runner&rsquo;s own focus applies on
            top for that one run.
          </p>
          {data.data.inboxes.map((inbox) => <DirectionInbox key={inbox.project_key} inbox={inbox} />)}
        </div>
        </section>
      )}
      <section className="dwr-secs" aria-labelledby="dw-agent-h">
        <div className="dwr-sec">
          <h2 className="dwr-sec__h" id="dw-agent-h">Connect a coding agent</h2>
          <p className="dwr-sec__hint">A scan in Claude Code or Codex pushes its proposals to Dowser through the Dowser MCP tools.</p>
          <SetupChecklist headingLevel={3} />
        </div>
      </section>
    </main>
  );
}

/** Lines of a textarea as a list: trimmed, empty lines dropped. */
const linesOf = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const textOf = (list) => (list ?? []).join('\n');

/** One line of what a lens has set, for the closed disclosure. */
function summaryOf(d) {
  if (!d) return 'Not set';
  const parts = [];
  if (d.focus) parts.push(`Focus: ${d.focus.join(', ')}`);
  if (d.exclude) parts.push(`Leave out: ${d.exclude.join(', ')}`);
  if (d.spaces) parts.push(`Spaces: ${d.spaces.join(', ')}`);
  if (d.notes) parts.push('Notes');
  return parts.join(' · ');
}

function DirectionInbox({ inbox }) {
  const data = useAsync(() => call('direction.get', { project_key: inbox.project_key }), [inbox.project_key]);
  const hid = `dw-dir-${inbox.project_key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return (
    <section className="dw-dir" aria-labelledby={hid}>
      <h3 className="dw-dir__inbox" id={hid}>{inbox.sample ? <>{SAMPLE_NAME} <SampleChip /></> : inbox.project_key}</h3>
      {data.status === 'loading' && <div className="dw-skel" style={{ height: 160 }} role="status" aria-label={`Loading direction for ${inbox.project_key}`} />}
      {data.status === 'error' && <ErrorState what="Lens direction" error={data.error} onRetry={data.reload} />}
      {data.status === 'ready' && (
        <div className="dw-dir__list">
          {LENSES.map((lens) => <LensEditor key={lens} inbox={inbox.project_key} lens={lens} initial={data.data.lenses?.[lens]} idBase={`${hid}-${lens}`} />)}
        </div>
      )}
    </section>
  );
}

function LensEditor({ inbox, lens, initial, idBase }) {
  const [saved, setSaved] = useState(initial);
  const [focus, setFocus] = useState(textOf(initial?.focus));
  const [exclude, setExclude] = useState(textOf(initial?.exclude));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [spaces, setSpaces] = useState(textOf(initial?.spaces));
  const [state, setState] = useState(/** @type {'idle'|'saving'|'clearing'|'saved'|'cleared'|string} */ ('idle'));
  const withSpaces = lens === 'doc-drift';
  const draft = { focus: linesOf(focus), exclude: linesOf(exclude), notes: notes.trim(), spaces: withSpaces ? linesOf(spaces) : [] };
  const dirty = textOf(draft.focus) !== textOf(saved?.focus) || textOf(draft.exclude) !== textOf(saved?.exclude)
    || draft.notes !== (saved?.notes ?? '') || textOf(draft.spaces) !== textOf(saved?.spaces);
  const over = { focus: listProblem(draft.focus, 'topic'), exclude: listProblem(draft.exclude, 'topic'), spaces: withSpaces ? listProblem(draft.spaces, 'space', SPACES_MAX) : '' };
  const anyOver = Boolean(over.focus || over.exclude || over.spaces);
  const edit = (set) => (e) => { set(e.target.value); if (state !== 'saving' && state !== 'clearing') setState('idle'); };

  /** @param {boolean} clear */
  async function send(clear) {
    setState(clear ? 'clearing' : 'saving');
    try {
      const payload = clear ? {} : { focus: draft.focus, exclude: draft.exclude, notes: draft.notes, ...(withSpaces ? { spaces: draft.spaces } : {}) };
      const res = await call('direction.set', { project_key: inbox, lens, ...payload });
      const d = res.direction;
      setSaved(d);
      setFocus(textOf(d?.focus)); setExclude(textOf(d?.exclude)); setNotes(d?.notes ?? ''); setSpaces(textOf(d?.spaces));
      setState(d ? 'saved' : 'cleared');
    } catch (e) {
      setState(labelled(String(e?.message ?? 'The direction could not be saved.')));
    }
  }

  const busy = state === 'saving' || state === 'clearing';
  const failed = !busy && !['idle', 'saved', 'cleared'].includes(state);
  return (
    <details className="dw-dir__lens">
      <summary className="dw-dir__sum">
        <LensDot lens={lens} />
        <span className="dw-dir__name">{LENS_LABELS[lens]}</span>
        <span className={`dw-dir__set${saved ? '' : ' dw-dir__set--none'}`}>{summaryOf(saved)}</span>
      </summary>
      <div className="dw-dir__body">
        <div className="dw-dir__grid">
          <div className="dw-field">
            <label htmlFor={`${idBase}-f`}>Focus on</label>
            <textarea id={`${idBase}-f`} className="dw-textarea" rows={3} value={focus} onChange={edit(setFocus)} aria-describedby={`${idBase}-lh ${idBase}-fo`} aria-invalid={over.focus ? true : undefined} />
            <span id={`${idBase}-fo`} className="dw-dir__hint" role="status" style={over.focus ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>{over.focus}</span>
          </div>
          <div className="dw-field">
            <label htmlFor={`${idBase}-x`}>Leave out</label>
            <textarea id={`${idBase}-x`} className="dw-textarea" rows={3} value={exclude} onChange={edit(setExclude)} aria-describedby={`${idBase}-lh ${idBase}-xo`} aria-invalid={over.exclude ? true : undefined} />
            <span id={`${idBase}-xo`} className="dw-dir__hint" role="status" style={over.exclude ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>{over.exclude}</span>
          </div>
        </div>
        <p className="dw-dir__hint" id={`${idBase}-lh`}>One topic per line, up to {ITEMS_MAX}, each up to {LINE_MAX} characters.</p>
        <div className="dw-field">
          <label htmlFor={`${idBase}-n`}>Notes for the scan</label>
          <textarea id={`${idBase}-n`} className="dw-textarea" rows={2} maxLength={2000} value={notes} onChange={edit(setNotes)}
            placeholder="What the team is after with this lens, in a sentence or two" />
        </div>
        {withSpaces && (
          <div className="dw-field">
            <label htmlFor={`${idBase}-s`}>Confluence spaces to search</label>
            <textarea id={`${idBase}-s`} className="dw-textarea dw-dir__spaces" rows={2} value={spaces} onChange={edit(setSpaces)} aria-describedby={`${idBase}-sh ${idBase}-so`} aria-invalid={over.spaces ? true : undefined} />
            <span id={`${idBase}-so`} className="dw-dir__hint" role="status" style={over.spaces ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>{over.spaces}</span>
            <span className="dw-dir__hint" id={`${idBase}-sh`}>One space key per line, up to {SPACES_MAX}. Leave empty to search every space.</span>
          </div>
        )}
        <div className="dw-dir__act">
          <Button appearance="primary" onClick={() => send(false)} disabled={!dirty || busy || anyOver} busy={state === 'saving'}>Save</Button>
          {saved && <Button appearance="subtle" onClick={() => send(true)} disabled={busy} busy={state === 'clearing'}>Clear</Button>}
          <span aria-live="polite" className="dw-subtlest">
            {state === 'saved' && 'Saved.'}
            {state === 'cleared' && 'Cleared.'}
            {failed && <span role="alert" style={{ color: 'var(--ds-text-danger, #AE2E24)' }}>{state}</span>}
          </span>
        </div>
      </div>
    </details>
  );
}

/** Highest daily limit the server takes (forge/src/core/types.mjs DELEGATE_CAP_MAX). */
const CAP_MAX = 200;
/** The person's own today, YYYY-MM-DD (the server allows any day not yet past on Earth). */
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** A daily limit as typed: a whole number 0..CAP_MAX, else undefined. @param {string} v */
const capOf = (v) => (/^\d{1,3}$/.test(v.trim()) && Number(v) <= CAP_MAX ? Number(v) : undefined);

/**
 * What the inbox's delegation says now: off, on until a day (with its limits), or ended. `utcToday` decides "ended",
 * as the server does (a delegation holds through its last UTC day).
 * @param {{delegate_until?: string, delegate_accepts_per_day?: number, delegate_rejects_per_day?: number}} d
 */
export function delegationLine(d, utcToday = new Date().toISOString().slice(0, 10)) {
  if (!d.delegate_until) return { state: 'off', text: 'Off. Temper records nothing in this inbox.' };
  const day = formatDay(`${d.delegate_until}T00:00`);
  if (d.delegate_until < utcToday) return { state: 'ended', text: `Ended on ${day}. Temper records nothing here until you set a new date.` };
  return {
    state: 'on',
    text: `Temper may accept and reject in this inbox until ${day}: at most ${plural(d.delegate_accepts_per_day ?? 0, 'accept')} and ${plural(d.delegate_rejects_per_day ?? 0, 'reject, snooze or merge', 'rejects, snoozes or merges')} a day (UTC).`,
  };
}

function DelegationInbox({ inbox }) {
  const [saved, setSaved] = useState(inbox);
  const [until, setUntil] = useState(inbox.delegate_until ?? '');
  const [accepts, setAccepts] = useState(String(inbox.delegate_accepts_per_day ?? 3));
  const [rejects, setRejects] = useState(String(inbox.delegate_rejects_per_day ?? 10));
  const [state, setState] = useState(/** @type {'idle'|'saving'|'stopping'|'saved'|'stopped'|string} */ ('idle'));
  const id = `dw-del-${inbox.project_key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const line = delegationLine(saved);
  const a = capOf(accepts);
  const r = capOf(rejects);
  const today = localToday();
  const badDate = Boolean(until) && until < today;
  const valid = Boolean(until) && !badDate && a !== undefined && r !== undefined;
  const dirty = until !== (saved.delegate_until ?? '') || a !== saved.delegate_accepts_per_day || r !== saved.delegate_rejects_per_day;
  const edit = (set) => (e) => { set(e.target.value); if (state !== 'saving' && state !== 'stopping') setState('idle'); };

  /** @param {boolean} off */
  async function send(off) {
    setState(off ? 'stopping' : 'saving');
    try {
      const payload = off ? { delegate_until: '' } : { delegate_until: until, delegate_accepts_per_day: a, delegate_rejects_per_day: r };
      const res = await call('settings.set', { project_key: inbox.project_key, ...payload });
      const next = res.inbox ?? saved;
      setSaved(next);
      if (off) setUntil('');
      setState(off ? 'stopped' : 'saved');
    } catch (e) {
      setState(String(e?.message ?? 'The delegation could not be saved.'));
    }
  }

  const busy = state === 'saving' || state === 'stopping';
  const failed = !busy && !['idle', 'saved', 'stopped'].includes(state);
  return (
    <section className="dw-del" aria-labelledby={`${id}-h`}>
      <h3 className="dw-dir__inbox" id={`${id}-h`}>{inbox.project_key}</h3>
      <p className={`dw-del__now dw-del__now--${line.state}`} id={`${id}-now`} role="status">{line.text}</p>
      <div className="dw-del__grid">
        <div className="dw-field">
          <label htmlFor={`${id}-u`}>Until (the last day)</label>
          <input id={`${id}-u`} type="date" className="dw-input" min={today} value={until} onChange={edit(setUntil)}
            aria-invalid={badDate ? true : undefined} aria-describedby={`${id}-uo`} />
          <span id={`${id}-uo`} className="dw-dir__hint" style={badDate ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>
            {badDate ? 'Choose today or a later day.' : 'Through the end of that day, UTC.'}
          </span>
        </div>
        <div className="dw-field">
          <label htmlFor={`${id}-a`}>Accepts a day, at most</label>
          <input id={`${id}-a`} type="number" inputMode="numeric" min={0} max={CAP_MAX} step={1} className="dw-input dw-del__num" value={accepts} onChange={edit(setAccepts)}
            aria-invalid={a === undefined ? true : undefined} aria-describedby={`${id}-ao`} />
          <span id={`${id}-ao`} className="dw-dir__hint" style={a === undefined ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>
            {a === undefined ? `A whole number from 0 to ${CAP_MAX}.` : 'Each creates a Jira issue.'}
          </span>
        </div>
        <div className="dw-field">
          <label htmlFor={`${id}-r`}>Rejects, snoozes and merges a day, at most</label>
          <input id={`${id}-r`} type="number" inputMode="numeric" min={0} max={CAP_MAX} step={1} className="dw-input dw-del__num" value={rejects} onChange={edit(setRejects)}
            aria-invalid={r === undefined ? true : undefined} aria-describedby={`${id}-ro`} />
          <span id={`${id}-ro`} className="dw-dir__hint" style={r === undefined ? { color: 'var(--ds-text-danger, #AE2E24)' } : undefined}>
            {r === undefined ? `A whole number from 0 to ${CAP_MAX}.` : '0 lets it accept only.'}
          </span>
        </div>
      </div>
      <div className="dw-dir__act">
        <Button appearance="primary" onClick={() => send(false)} disabled={!valid || !dirty || busy} busy={state === 'saving'}>
          {line.state === 'off' ? 'Switch on' : 'Save'}
        </Button>
        {line.state !== 'off' && <Button appearance="subtle" onClick={() => send(true)} disabled={busy} busy={state === 'stopping'}>Switch off</Button>}
        <span aria-live="polite" className="dw-subtlest">
          {state === 'saved' && 'Saved.'}
          {state === 'stopped' && 'Switched off.'}
          {failed && <span role="alert" style={{ color: 'var(--ds-text-danger, #AE2E24)' }}>{state}</span>}
        </span>
      </div>
    </section>
  );
}

/** @param {{inbox: any, projects: any[] | undefined, loading: boolean}} props  `projects` undefined: not listed (yet). */
function InboxRow({ inbox, projects, loading }) {
  const [saved, setSaved] = useState(inbox);
  const [project, setProject] = useState(inbox.jira_project_key ?? '');
  const [issueType, setIssueType] = useState(inbox.issue_type_id ?? '');
  const [state, setState] = useState(/** @type {'idle'|'saving'|'saved'|string} */ ('idle'));
  const types = projects?.find((p) => p.key === project)?.issue_types ?? [];
  const listed = Boolean(projects);
  // a saved target the project list no longer carries (archived, renamed, or not visible to this person) is shown
  // as itself with a warning, not as the empty placeholder, so a configured-but-broken default is visible here
  const gone = listed && saved.jira_project_key && !(projects ?? []).some((p) => p.key === saved.jira_project_key) ? String(saved.jira_project_key) : '';
  const dirty = project !== (saved.jira_project_key ?? '') || issueType !== (saved.issue_type_id ?? '');
  const id = `dw-set-${inbox.project_key.replace(/[^A-Za-z0-9_-]/g, '_')}`;

  async function save() {
    setState('saving');
    try {
      const res = await call('settings.set', { project_key: inbox.project_key, jira_project_key: project, issue_type_id: issueType });
      setSaved(res.inbox ?? { ...saved, jira_project_key: project, issue_type_id: issueType });
      setState('saved');
    } catch (e) {
      setState(String(e?.message ?? 'The settings could not be saved.'));
    }
  }

  const failed = state !== 'idle' && state !== 'saving' && state !== 'saved';
  return (
    <tr>
      <td>
        {inbox.sample ? <><strong>{SAMPLE_NAME}</strong> <SampleChip /></> : <strong>{inbox.project_key}</strong>}
        {saved.repo_url && <div className="dw-subtlest">{safeHref(saved.repo_url) ? <a href={safeHref(saved.repo_url)} target="_blank" rel="noreferrer noopener">{saved.repo_url}</a> : saved.repo_url}</div>}
        <div className="dw-subtlest">{plural(inbox.open ?? 0, 'open proposal')}</div>
      </td>
      <td>
        <label className="dw-visually-hidden" htmlFor={`${id}-p`}>Jira project for {inbox.project_key}</label>
        <select id={`${id}-p`} className="dw-select" value={project} disabled={!listed} onChange={(e) => { setProject(e.target.value); setIssueType(''); setState('idle'); }}>
          <option value="">{listed ? 'Choose a project' : loading ? 'Loading projects…' : (saved.jira_project_key ?? 'Projects unavailable')}</option>
          {gone && <option value={gone}>{gone} (not available to you, or archived)</option>}
          {(projects ?? []).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
        </select>
        {gone && project === gone && (
          <div className="dw-subtlest" id={`${id}-gone`} style={{ color: 'var(--ds-text-warning, #A54800)' }}>
            {gone} is not in the projects you can see. Accept will fail until you choose another project.
          </div>
        )}
      </td>
      <td>
        <label className="dw-visually-hidden" htmlFor={`${id}-t`}>Issue type for {inbox.project_key}</label>
        <select id={`${id}-t`} className="dw-select" value={issueType} onChange={(e) => { setIssueType(e.target.value); setState('idle'); }} disabled={!project || !listed}>
          <option value="">{listed ? 'Choose an issue type' : (saved.issue_type_id ? `Saved type ${saved.issue_type_id}` : 'Unavailable')}</option>
          {gone && project === gone && saved.issue_type_id && <option value={saved.issue_type_id}>Saved type {saved.issue_type_id}</option>}
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </td>
      <td>
        <Button appearance="primary" onClick={save} disabled={!listed || !dirty || !project || !issueType} busy={state === 'saving'}>Save</Button>
        <div aria-live="polite" className="dw-subtlest">
          {state === 'saved' && 'Saved.'}
          {failed && <span role="alert" style={{ color: 'var(--ds-text-danger, #AE2E24)' }}>{state}</span>}
        </div>
      </td>
    </tr>
  );
}

/** One inbox's Blind verdicts switch (`settings.set` blind_verdicts): saved on change, the answer is what shows. */
function BlindInbox({ inbox }) {
  const [on, setOn] = useState(Boolean(inbox.blind_verdicts));
  const [state, setState] = useState(/** @type {'' | 'saving' | 'saved' | string} */ (''));
  const id = `dw-blind-${inbox.project_key}`;
  async function flip(next) {
    setOn(next); // the box follows the click; a refused save puts it back
    setState('saving');
    try {
      const res = await call('settings.set', { project_key: inbox.project_key, blind_verdicts: next });
      setOn(Boolean(res.inbox?.blind_verdicts));
      setState('saved');
    } catch (e) {
      setOn(!next);
      setState(String(e?.message ?? 'The setting could not be saved.'));
    }
  }
  return (
    <div className="dw-field">
      <label htmlFor={id} className="dw-radio">
        <input id={id} type="checkbox" checked={on} disabled={state === 'saving'} onChange={(e) => flip(e.target.checked)} />
        <span>Seal the prediction in {inbox.sample ? 'the sample inbox' : inbox.project_key}</span>
      </label>
      {state === 'saved' && <span className="dw-subtlest" role="status">{on ? 'On: predictions are sealed until shown.' : 'Off: predictions show as before.'}</span>}
      {state && state !== 'saving' && state !== 'saved' && <span role="alert" className="dw-subtle">{state}</span>}
    </div>
  );
}
