// The inbox toolbar: inbox picker, status segments with counts, lens filter, the area filter a map cell set (shown
// with a way to clear it), the machine pre-triaged filter, the last-push line and the help button. It is the bar every tab
// has (PageBar) with the filters in it, or under it where they do not fit. With no inbox at all (`bare`: the first-run
// state) there is nothing to filter, so only the bar and the help button stay.
import React from 'react';
import { PageBar } from '../../components/PageBar.jsx';
import { inboxOption } from '../../components/SampleStrip.jsx';
import { LENSES, LENS_LABELS, STATUSES, STATUS_LABELS, formatDate } from '../../components/labels.js';

/** "28 Oct, 19:21": several pushes a day are common, so the time is what tells them apart; the year is noise. */
export const shortWhen = (iso) => formatDate(iso).replace(/ \d{4}/, '');

/** The counts as loaded, moved by the decisions made since. */
function summarise(inboxes, projectKey, decided) {
  const all = inboxes ?? [];
  // "All inboxes" leaves the sample out unless it is the only inbox, as the server's all-inbox list does.
  const real = all.filter((i) => !i.sample);
  const list = projectKey ? all.filter((i) => i.project_key === projectKey) : real.length ? real : all;
  // by_status is newer than open: an older backend sends only open, and the other segments then show no count.
  const by = Object.fromEntries(STATUSES.map((s) => [s, list.some((i) => i.by_status) ? list.reduce((n, i) => n + (i.by_status?.[s] ?? 0), 0) : undefined]));
  by.open = list.reduce((n, i) => n + (i.open ?? 0), 0);
  for (const { from, to } of decided?.values() ?? []) {
    if (by[from] !== undefined) by[from] -= 1;
    if (by[to] !== undefined) by[to] += 1;
  }
  const last = list.map((i) => i.last_push).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  // The sample is loaded in several pushes, so its last push's "N new" would undercount: it shows its scan date.
  const sampleOnly = list.length === 1 && list[0].sample ? list[0] : undefined;
  return { by, last, count: list.length, sampleOnly };
}

/**
 * Each inbox's open count as loaded, less the open cards decided on this page since (an undo or a failed call takes
 * the decision back, and the count with it).
 */
function openPer(inboxes, decided) {
  const gone = new Map();
  for (const { from, project_key } of decided?.values() ?? []) if (from === 'open') gone.set(project_key, (gone.get(project_key) ?? 0) + 1);
  return new Map((inboxes ?? []).map((i) => [i.project_key, Math.max(0, (i.open ?? 0) - (gone.get(i.project_key) ?? 0))]));
}

export function Toolbar({ inboxes, decided, projectKey, onProject, status, onStatus, lens, onLens, area = '', onClearArea, pretriaged = false, onPretriaged, onHelp, bare = false }) {
  const { by, last, count, sampleOnly } = summarise(inboxes, projectKey, decided);
  const open = openPer(inboxes, decided);
  // The counts are per inbox: a lens, area or pre-triaged filter narrows the list, not them. Say so while one is on.
  const narrowed = Boolean(lens || (area && projectKey) || pretriaged);
  const countTitle = narrowed ? 'Whole inbox: the lens, area and pre-triaged filters do not change this count' : undefined;
  const help = <button type="button" className="dwr-iconbtn" onClick={onHelp} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">?</button>;
  if (bare) return <PageBar title="Inbox" heading={false} className="dwr-toolbar"><span className="dwr-spacer" />{help}</PageBar>;
  return (
    <PageBar title="Inbox" heading={false} className="dwr-toolbar">
      {inboxes.length > 0 && (
        <label className="dwr-field">
          <span className="dwr-visually-hidden">Inbox</span>
          <select className="dwr-select dwr-select--inbox" value={projectKey} onChange={(e) => onProject(e.target.value)}>
            <option value="">All inboxes</option>
            {inboxes.map((i) => <option key={i.project_key} value={i.project_key}>{inboxOption(i, open.get(i.project_key) ?? 0)}</option>)}
          </select>
        </label>
      )}
      <div className="dwr-filters">
      <div className="dwr-seg" role="group" aria-label={narrowed ? 'Filter by status (counts are whole-inbox totals)' : 'Filter by status'}>
        {STATUSES.map((s) => (
          <button key={s} type="button" className="dwr-seg__btn" aria-pressed={status === s} onClick={() => onStatus(s)}>
            {STATUS_LABELS[s]}{inboxes.length > 0 && by[s] !== undefined && <span className="dwr-seg__n" title={countTitle}>{by[s]}</span>}
          </button>
        ))}
      </div>
      {narrowed && inboxes.length > 0 && <span className="dwr-muted dwr-seg__note">Counts: whole inbox</span>}
      <label className="dwr-field">
        <span className="dwr-visually-hidden">Lens</span>
        <select className="dwr-select" value={lens} onChange={(e) => onLens(e.target.value)} aria-label="Filter by lens">
          <option value="">All lenses</option>
          {LENSES.map((l) => <option key={l} value={l}>{LENS_LABELS[l]}</option>)}
        </select>
      </label>
      {area && projectKey && (
        <span className="dwr-chip" role="status">
          <span>Area: <code>{area === '.' ? '(repo root)' : area}</code></span>
          {onClearArea && (
            <button type="button" className="dwr-chip__x" onClick={onClearArea} aria-label={`Clear the area filter ${area}`} title="Show every area">×</button>
          )}
        </span>
      )}
      {onPretriaged && (
        <button type="button" className="dwr-seg__btn dwr-filter" aria-pressed={pretriaged} onClick={() => onPretriaged(!pretriaged)}
          aria-label="Only machine pre-triaged proposals"
          title="Only the proposals the scan pre-triaged on its own (a kind of proposal where its predictions matched yours)">
          Agent pre-checked
        </button>
      )}
      <span className="dwr-spacer" />
      {/* no inbox known yet (it is loading, or the load failed): nothing true can be said about pushes */}
      {inboxes.length > 0 && (
        <p className="dwr-runline" aria-label="Run summary">
          {sampleOnly
            ? <>Sample scanned {shortWhen(sampleOnly.source?.scanned_at ?? sampleOnly.last_push?.at)}</>
            : last
            ? <>Last push {shortWhen(last.at)} · {last.created ?? 0} new, {last.updated ?? 0} updated</>
            : <>No push has reached {count > 1 ? 'these inboxes' : 'this inbox'} yet</>}
        </p>
      )}
      {help}
      </div>
    </PageBar>
  );
}
