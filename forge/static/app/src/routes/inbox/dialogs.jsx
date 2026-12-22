// Verdict dialogs of the inbox: Accept, Merge, Reject (single or bulk), the inline Snooze step and keyboard
// help. Accept and Merge run their resolver call themselves and report through onDone / onFailed (a failure stays
// visible in the dialog so the person can correct the input). Reject and Snooze only COLLECT the decision: the
// inbox sends them after the undo window (useCommitWindow).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { call } from '../../api.js';
import { allPages } from './triage.js';
import { COMMIT_MS } from '../../components/useCommitWindow.js';
import { Button, Dialog, SectionMessage, Spinner } from '../../components/ui.jsx';
import { DW_REF_RE, JIRA_KEY_RE, REASONS, evaluationLines, issuePreview, plural } from '../../components/labels.js';
import { Markdown } from '../../components/Markdown.jsx';
import { Artifact } from '../../components/Artifact.jsx';
import { safeHref } from '../../safeHref.js';
import { relatedCache } from './useRelated.js';

/** Escape while a call runs: the call cannot be taken back, so the dialog stays until it answers. */
const ignoreClose = () => {};

/**
 * A line that takes the focus when it appears: the control that had it was just disabled or is gone, and a dialog with
 * the focus on the page body has lost its keyboard user.
 * @param {{role: 'status' | 'alert', children: React.ReactNode}} props
 */
function FocusedLine({ role, children }) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  useEffect(() => { ref.current?.focus(); }, []);
  return <div ref={ref} role={role} tabIndex={-1} style={{ outline: 'none', marginTop: 8 }}>{children}</div>;
}

/** The server's answer when a push revised the card after the preview opened (forge/src/core/verdicts.mjs accept). */
const REVISED = 'changed since you opened the preview';

/**
 * Accept: target Jira project + issue type, pre-filled with the inbox default; preview of the issue. The accept sends the
 * revision the preview was built from: when a push revised the card meanwhile, the server refuses it and names the
 * change, and the dialog reloads the card, shows what changed above the new preview and asks again, keeping the
 * project, issue type and note. An identical re-push keeps the revision, so it needs no second confirmation.
 * @param {{card: any, onClose: () => void, onDone: (card: any) => void, onFailed: (ref: string, message: string) => void, onBeforeSubmit?: () => void, blind?: boolean}} props
 */
export function AcceptDialog({ card: listed, onClose, onDone, onFailed, onBeforeSubmit, blind }) {
  const [card, setCard] = useState(listed);
  const [changed, setChanged] = useState('');
  const [meta, setMeta] = useState(/** @type {{inbox?: any, projects?: any[], error?: string, settingsFailed?: boolean} | null} */ (null));
  const [project, setProject] = useState('');
  const [issueType, setIssueType] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  // Retry (on the warning) loads both again; a fresh attempt shows the spinner.
  useEffect(() => {
    let live = true;
    setMeta(null);
    Promise.allSettled([call('settings.get'), call('jira.projects')]).then(([s, p]) => {
      if (!live) return;
      const inbox = s.status === 'fulfilled' ? (s.value.inboxes ?? []).find((i) => i.project_key === card.project_key) : undefined;
      const projects = p.status === 'fulfilled' ? (p.value.projects ?? []) : undefined;
      const failed = [s, p].find((r) => r.status === 'rejected');
      setMeta({ inbox, projects, settingsFailed: s.status === 'rejected', error: failed ? String(failed.reason?.message ?? 'Jira projects could not load.') : undefined });
      if (inbox?.jira_project_key) setProject(inbox.jira_project_key);
      if (inbox?.issue_type_id) setIssueType(inbox.issue_type_id);
    });
    return () => { live = false; };
  }, [card.project_key, attempt]);

  const types = meta?.projects?.find((p) => p.key === project)?.issue_types ?? [];
  const preview = issuePreview(card);
  // With no project list (jira.projects failed) the server default is the only safe target.
  const hasDefault = Boolean(meta?.inbox?.jira_project_key && meta?.inbox?.issue_type_id);
  const canSubmit = meta && !busy && (meta.projects ? Boolean(project && issueType) : hasDefault);
  // A failed settings read says nothing about the inbox's default: only that it is unknown right now.
  const whatToDo = meta?.settingsFailed
    ? (meta.projects ? "This inbox's default target could not load: choose the project and issue type for this issue, or retry." : "This inbox's default target could not load either: retry.")
    : (hasDefault ? 'Accepting uses the inbox default target.' : 'Set a default target in Settings, or retry.');

  async function submit() {
    setBusy(true); setError('');
    onBeforeSubmit?.();
    /** @type {{ref: string, jira_project_key?: string, issue_type_id?: string, note?: string, revision?: string, blind?: boolean}} */
    const payload = { ref: card.ref };
    if (card.revision) payload.revision = card.revision;
    if (blind !== undefined) payload.blind = blind;
    if (note.trim()) payload.note = note.trim();
    if (meta?.projects && project && issueType) { payload.jira_project_key = project; payload.issue_type_id = issueType; }
    try {
      const res = await call('verdict.accept', payload);
      onDone(res.card);
    } catch (e) {
      const msg = String(e?.message ?? 'The accept failed.');
      if (msg.includes(REVISED)) {
        // not a failure: the card moved under the preview. Show the new content and ask again; nothing was filed.
        try {
          const fresh = await call('proposal.get', { ref: card.ref });
          setCard(fresh.card); setChanged(msg); setBusy(false);
          return;
        } catch { /* the reload failed: report the refusal as it is */ }
      }
      setError(msg); onFailed(card.ref, msg); setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Accept ${card.ref}`}
      onClose={busy ? ignoreClose : onClose}
      footer={<>
        <Button appearance="subtle" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button appearance="primary" onClick={submit} disabled={!canSubmit} busy={busy}>{changed ? 'Create issue as shown now' : 'Create issue'}</Button>
      </>}
    >
      {changed && (
        <FocusedLine role="alert">
          <SectionMessage appearance="warning" title="This proposal changed while the preview was open">
            <p>{changed.replace(/ Nothing was created in Jira; check the new preview and confirm again$/, '')}</p>
            <p>Nothing was created in Jira. The preview below is the proposal as it is now; confirm again to create that issue.</p>
          </SectionMessage>
        </FocusedLine>
      )}
      {!meta && <p><Spinner label="Loading Jira projects" /> Loading Jira projects…</p>}
      {meta?.error && (
        <SectionMessage appearance="warning">
          <p>
            {meta.error} {whatToDo}
            {' '}<Button compact onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </p>
        </SectionMessage>
      )}
      {meta?.projects && (
        <>
          <div className="dw-field">
            <label htmlFor="dw-acc-project">Jira project</label>
            <select id="dw-acc-project" className="dw-select" value={project} disabled={busy} onChange={(e) => { setProject(e.target.value); setIssueType(''); }}>
              <option value="">Choose a project</option>
              {meta.projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
            </select>
            <span className="dw-subtlest">
              {meta.settingsFailed
                ? "This inbox's default could not be read, so nothing is filled in."
                : meta.inbox?.jira_project_key
                ? `Filled in from this inbox's default (${meta.inbox.jira_project_key}). Change it for this issue here; change the default in Settings.`
                : 'This inbox has no default project yet. Set one in Settings so every accept starts there.'}
            </span>
          </div>
          <div className="dw-field">
            <label htmlFor="dw-acc-type">Issue type</label>
            <select id="dw-acc-type" className="dw-select" value={issueType} onChange={(e) => setIssueType(e.target.value)} disabled={!project || busy}>
              <option value="">Choose an issue type</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
        </>
      )}
      <div className="dw-field">
        <label htmlFor="dw-acc-note">What made this worth doing? (optional)</label>
        <textarea id="dw-acc-note" className="dw-textarea" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} maxLength={1000} aria-describedby="dw-acc-note-help" />
        <span id="dw-acc-note-help" className="dw-subtlest">Kept in the triage history. Dowser reads these notes to learn what you value.</span>
      </div>
      <div className="dw-field">
        <span className="dw-label">Issue preview</span>
        <div className="dw-preview" tabIndex={0} role="region" aria-label="Preview of the Jira issue">
          <div className="dw-preview__head" aria-hidden="true">
            <span className="dw-preview__type">{types.find((t) => t.id === issueType)?.name ?? 'Issue'}</span>
            <span className="dw-preview__key">{project || meta?.inbox?.jira_project_key || 'PROJECT'}-new</span>
            <span className="dw-preview__label">dowser</span>
          </div>
          <div className="dw-preview__summary">{preview.summary}</div>
          {card.sample && <div className="dw-md"><p>Created from Dowser sample data: a scan of Dowser's own public repository. The issue is labelled <code>dowser-sample</code>.</p></div>}
          <div className="dw-md">
            <table className="dw-table dw-preview__facts" aria-label="Facts">
              <thead><tr><th scope="col">Fact</th><th scope="col">Value</th></tr></thead>
              <tbody>{preview.facts.map((f) => <tr key={f.label}><th scope="row">{f.label}</th><td>{f.value}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="dw-md"><p>{preview.rationale}</p></div>
          {preview.benefit && (
            <div className="dw-md">
              <h4>Expected benefit</h4>
              {preview.benefit.impact && <p><strong>Impact: </strong>{preview.benefit.impact}</p>}
            </div>
          )}
          {preview.benefit?.text && <Markdown source={preview.benefit.text} />}
          {(preview.where || preview.steps) && (
            <div className="dw-md">
              <h4>Where it is and how to reproduce</h4>
              {preview.where && (
                <ul>
                  {preview.where.map((w) => (
                    <li key={w.ref}>{w.link ? <a href={safeHref(w.link)} target="_blank" rel="noopener noreferrer">{w.ref}</a> : <code>{w.ref}</code>}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {preview.steps && <Markdown source={preview.steps} />}
          <Markdown source={preview.body} />
          {preview.artifacts && (
            <div className="dw-md dwr-arts--compact">
              <h4>Supporting views</h4>
              {preview.artifacts.map((a, i) => <Artifact key={i} artifact={a} />)}
            </div>
          )}
          <div className="dw-md">
            <h4>Evidence</h4>
            <ul>
              {preview.evidence.map((e, i) => (
                <li key={i}>{e.type}: <span className="dw-evidence__ref">{e.ref}</span>{e.quote && <> - &ldquo;{e.quote.replace(/\s+/g, ' ').trim().slice(0, 200)}&rdquo;</>}</li>
              ))}
            </ul>
            <p>Proposed by Dowser ({card.ref})</p>
          </div>
        </div>
      </div>
      {busy && <FocusedLine role="status"><Spinner label="Working" /> Creating the issue in {project || meta?.inbox?.jira_project_key || 'the default project'}. It cannot be cancelled now.</FocusedLine>}
      {error && <FocusedLine role="alert"><SectionMessage appearance="error"><p>{error}</p></SectionMessage></FocusedLine>}
    </Dialog>
  );
}

/**
 * Merge into another open/accepted item (by ref or title) or into a Jira issue key. Both lists follow every page of the
 * card's inbox, unfiltered; `openCards` (the rows on the page) stay listed while they load or when they fail, and `hidden`
 * holds what this page already decided, which the server may still list in its undo window.
 * @param {{card: any, openCards: any[], hidden: Set<string>, onClose: () => void, onDone: (card: any) => void, onFailed: (ref: string, message: string) => void, onBeforeSubmit?: () => void, blind?: boolean}} props
 */
export function MergeDialog({ card, openCards, hidden, onClose, onDone, onFailed, onBeforeSubmit, blind }) {
  // "Possibly already in Jira" (useRelated, already fetched for the selected card): numbered, `1`-`3` merges into one
  const lookAlikes = relatedCache.get(card.ref)?.issues ?? [];
  const [jiraPick, setJiraPick] = useState('');
  // null while loading; `failed` when a list could not load (then the list says it may be short)
  const [loaded, setLoaded] = useState(/** @type {{items: any[], failed: boolean} | null} */ (null));
  const [cutShort, setCutShort] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const [jiraKey, setJiraKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setLoaded(null);
    // every page, not the first 50, whatever the page is filtered to: the duplicate must be findable, or it gets accepted instead
    const list = (/** @type {string} */ status) => allPages((cursor) => call('inbox.list', { project_key: card.project_key, status, ...(cursor ? { cursor } : {}) }));
    Promise.allSettled([list('open'), list('accepted')]).then((res) => {
      if (!live) return;
      const ok = res.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      setLoaded({ items: ok.flatMap((r) => r.items), failed: ok.length < res.length });
      setCutShort(ok.some((r) => r.more));
    });
    return () => { live = false; };
  }, [card.project_key, attempt]);
  const fetched = loaded?.items ?? [];

  const candidates = useMemo(() => {
    const all = [...openCards.filter((c) => c.project_key === card.project_key), ...fetched]
      .filter((c, i, arr) => c.ref !== card.ref && !hidden.has(c.ref) && arr.findIndex((o) => o.ref === c.ref) === i);
    const q = query.trim().toLowerCase();
    return q ? all.filter((c) => c.ref.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)) : all;
  }, [openCards, loaded, hidden, query, card]);

  const key = jiraKey.trim().toUpperCase();
  // a pick the search has hidden is not on screen, so it is not what the person confirms: it counts again when it shows
  const pickHidden = Boolean(picked) && !candidates.some((c) => c.ref === picked);
  const into = key || jiraPick || (pickHidden ? '' : picked);
  const keyInvalid = Boolean(key) && !JIRA_KEY_RE.test(key) && !DW_REF_RE.test(key);

  /** @param {string} [jiraKeyOverride]  a look-alike's key (the `1`-`3` keys): an explicit Jira target */
  async function submit(jiraKeyOverride) {
    setBusy(true); setError('');
    onBeforeSubmit?.();
    const target = jiraKeyOverride ?? (!key && jiraPick ? jiraPick : undefined);
    try {
      const res = await call('verdict.merge', { ...(target ? { ref: card.ref, into: target, target: 'jira' } : { ref: card.ref, into }), ...(blind !== undefined ? { blind } : {}) });
      onDone(res.card);
    } catch (e) {
      const msg = String(e?.message ?? 'The merge failed.');
      setError(msg); onFailed(card.ref, msg); setBusy(false);
    }
  }

  // `1`-`3` merge into that look-alike (not while typing in a field: a DW number or Jira key can hold digits)
  useEffect(() => {
    if (!lookAlikes.length) return undefined;
    function onKey(e) {
      const t = e.target;
      if (busy || e.ctrlKey || e.metaKey || e.altKey || (t instanceof HTMLInputElement && t.type === 'text') || t instanceof HTMLTextAreaElement) return;
      const n = Number(e.key);
      if (!/^[1-9]$/.test(e.key) || n > lookAlikes.length) return;
      e.preventDefault();
      setJiraPick(lookAlikes[n - 1].key);
      submit(lookAlikes[n - 1].key);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return (
    <Dialog
      title={`Merge ${card.ref}`}
      onClose={busy ? ignoreClose : onClose}
      footer={<>
        <Button appearance="subtle" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button appearance="primary" onClick={() => submit()} disabled={!into || keyInvalid || busy} busy={busy}>Merge</Button>
      </>}
    >
      <p className="dw-subtle" style={{ marginTop: 0 }}>Merge only the same work: the same capability or defect in the same place.</p>
      {lookAlikes.length > 0 && (
        <fieldset className="dw-radio-list" aria-label="Possibly already in Jira" disabled={Boolean(key) || busy}>
          <span className="dw-label">Possibly already in Jira <span className="dw-subtlest">(press 1-{lookAlikes.length} to merge into one)</span></span>
          {lookAlikes.map((i, n) => (
            <label key={i.key} className="dw-radio">
              <input type="radio" name="dw-merge-jira" value={i.key} checked={jiraPick === i.key} onChange={() => { setJiraPick(i.key); setPicked(''); }} />
              <span><span className="dw-subtlest">{n + 1} · Jira issue {i.key}</span> {i.title}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="dw-field">
        <label htmlFor="dw-merge-q">Find an open or accepted proposal</label>
        <input id="dw-merge-q" className="dw-input" value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)} placeholder="DW-12 or words from the title" autoComplete="off" />
      </div>
      <fieldset className="dw-radio-list" aria-label="Merge into" style={{ maxHeight: 200, overflow: 'auto' }} disabled={Boolean(key) || busy}>
        {loaded === null && <span><Spinner label="Loading proposals" /> Loading…</span>}
        {pickHidden && !key && <span className="dw-subtlest">This search hides {picked}, so nothing is picked. Clear the search to merge into it.</span>}
        {loaded?.failed && (
          <span role="alert" className="dw-subtle">
            Some proposals could not load, so the list may be short.{' '}
            <Button compact onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </span>
        )}
        {loaded && !loaded.failed && candidates.length === 0 && (
          <span className="dw-subtle">{cutShort ? `No match among the first ${fetched.length} proposals. Type its DW number in the field below.` : 'No matching proposal.'}</span>
        )}
        {loaded && cutShort && candidates.length > 0 && (
          <span className="dw-subtlest">Showing the first {fetched.length} proposals; type a DW number below to merge into an older one.</span>
        )}
        {candidates.map((c) => (
          <label key={c.ref} className="dw-radio">
            <input type="radio" name="dw-merge-into" value={c.ref} checked={picked === c.ref} onChange={() => { setPicked(c.ref); setJiraPick(''); }} />
            <span><span className="dw-subtlest">{c.ref} · {c.status}</span> {c.title}</span>
          </label>
        ))}
      </fieldset>
      <div className="dw-field">
        <label htmlFor="dw-merge-key">Or merge into a Jira issue</label>
        <input id="dw-merge-key" className="dw-input" value={jiraKey} disabled={busy} onChange={(e) => setJiraKey(e.target.value)} placeholder="SHOP-123" autoComplete="off" aria-invalid={keyInvalid || undefined} aria-describedby="dw-merge-key-help" />
        <span id="dw-merge-key-help" className="dw-subtlest">{keyInvalid ? 'Type a Jira key such as SHOP-123, or a DW number.' : 'A Jira key or a DW number. A typed key wins over the picked proposal.'}</span>
      </div>
      {busy && <FocusedLine role="status"><Spinner label="Working" /> Merging {card.ref} into {into}. It cannot be cancelled now.</FocusedLine>}
      {error && <FocusedLine role="alert"><SectionMessage appearance="error"><p>{error}</p></SectionMessage></FocusedLine>}
    </Dialog>
  );
}

/**
 * Ask for proof (L1): snooze one card as a question a coding agent connected over MCP answers in the repository. The
 * question starts from the card's own "Falsified if" line, so the check is the one that would change the verdict. The
 * inbox sends it after the undo window, like a snooze.
 * @param {{card: any, onClose: () => void, onSubmit: (question: string) => void}} props
 */
export function AskDialog({ card, onClose, onSubmit }) {
  const falsifier = evaluationLines(card.body).falsified;
  const [question, setQuestion] = useState(falsifier ? `Check whether ${falsifier.replace(/[.\s]+$/, '')}.` : '');
  const q = question.trim();
  return (
    <Dialog
      title={`Ask for proof on ${card.ref}`}
      onClose={onClose}
      footer={<>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance="primary" onClick={() => onSubmit(q)} disabled={!q}>Ask and snooze</Button>
      </>}
    >
      <div className="dw-field">
        <label htmlFor="dw-ask-q">What should a coding agent check?</label>
        <textarea id="dw-ask-q" className="dw-textarea" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} autoFocus aria-describedby="dw-ask-help" />
        <span id="dw-ask-help" className="dw-subtlest">
          {falsifier ? 'Filled in from what the scan said would change this verdict. ' : ''}
          The card is snoozed until an agent answers with dowser_work_report; the answer reopens it here, marked as the agent&rsquo;s word unless it pushed evidence.
        </span>
      </div>
    </Dialog>
  );
}

/**
 * Reject one or many with one reason code; `other` needs a note.
 * The inbox sends the verdict after the undo window; this dialog only collects it.
 * @param {{cards: any[], onClose: () => void, onSubmit: (decision: {reason: string, note?: string}) => void}} props
 */
export function RejectDialog({ cards, onClose, onSubmit }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const noteMissing = reason === 'other' && !note.trim();

  function submit() {
    /** @type {{reason: string, note?: string}} */
    const decision = { reason };
    if (note.trim()) decision.note = note.trim();
    onSubmit(decision);
  }

  return (
    <Dialog
      title={cards.length === 1 ? `Reject ${cards[0].ref}` : `Reject ${plural(cards.length, 'proposal')}`}
      onClose={onClose}
      footer={<>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance="danger" onClick={submit} disabled={!reason || noteMissing}>Reject</Button>
      </>}
    >
      <fieldset className="dw-radio-list">
        <legend className="dw-label" style={{ marginBottom: 6, fontSize: 12, fontWeight: 653 }}>Reason</legend>
        {REASONS.map((r) => (
          <label key={r.code} className="dw-radio">
            <input type="radio" name="dw-reason" value={r.code} checked={reason === r.code} onChange={() => setReason(r.code)} />
            <span><strong>{r.label}</strong> <span className="dw-subtle">{r.help}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="dw-field">
        <label htmlFor="dw-reject-note">{reason === 'other' ? 'Note (required)' : 'Note (optional)'}</label>
        <textarea id="dw-reject-note" className="dw-textarea" value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={noteMissing || undefined} required={reason === 'other'} />
        {noteMissing && <span className="dw-subtlest">A note is required for Other.</span>}
      </div>
      <p className="dw-subtlest">The reason teaches the next scan what to leave out. You get {COMMIT_MS / 1000} seconds to undo, more while the notice is hovered or focused.</p>
    </Dialog>
  );
}

/**
 * A local calendar day as `YYYY-MM-DD`, `days` after today (the person's own date, as a date input shows it).
 * @param {number} [days]
 */
function localDay(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The inline step before a snooze: an optional "revisit when / why not now" note and an optional "Until" date
 * (after today). Enter or the Snooze button snoozes; Escape or Cancel closes it. The bulk bar uses it with
 * `withNote={false}` (one date for every checked item, no note) and `label` naming the count.
 * @param {{cardRef: string, label?: string, withNote?: boolean, onSubmit: (note: string, until: string) => void, onCancel: () => void}} props
 */
export function SnoozeStep({ cardRef, label = cardRef, withNote = true, onSubmit, onCancel }) {
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [error, setError] = useState('');
  const id = `dw-snz-${cardRef}`;
  const tomorrow = localDay(1);
  function submit() {
    if (until && !(/^\d{4}-\d{2}-\d{2}$/.test(until) && until >= tomorrow)) {
      setError('Choose a date after today, or clear it.');
      return;
    }
    onSubmit(note.trim(), until);
  }
  return (
    <form
      className="dw-step" aria-label={`Snooze ${label}`}
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onCancel(); return; }
        // Ctrl/Cmd+Enter confirms here too, from any control of the step, as it does in every dialog
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); e.currentTarget.requestSubmit(); }
      }}
    >
      {withNote && <label htmlFor={id}>Revisit when / why not now? (optional)</label>}
      {withNote && <input id={id} className="dw-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} autoComplete="off" autoFocus placeholder="e.g. after the checkout rewrite" />}
      <label htmlFor={`${id}-until`}>Until (optional)</label>
      <input
        id={`${id}-until`} className="dw-input" type="date" value={until} min={tomorrow} autoFocus={!withNote}
        onChange={(e) => { setUntil(e.target.value); setError(''); }}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined}
      />
      {error && <span id={`${id}-err`} role="alert" style={{ color: 'var(--ds-text-danger, #AE2E24)' }}>{error}</span>}
      <div className="dw-row">
        <Button type="submit" appearance="primary" compact>Snooze</Button>
        <Button appearance="subtle" compact onClick={onCancel}>Cancel</Button>
        <span className="dw-subtlest">{until ? 'It comes back at the first scan on or after that day, or earlier when its evidence grows.' : 'It comes back when its evidence grows.'}</span>
      </div>
    </form>
  );
}
