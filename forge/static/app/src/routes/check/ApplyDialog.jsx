// @ts-check
// The one step that writes to Jira. The dialog says exactly what will happen and to which tickets, does it in view, and
// reports each ticket: a failure stays here with its reason, never behind a closed dialog.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../../api.js';
import { Button, Dialog } from '../../components/ui.jsx';
import { count, sentence } from './model.js';

/** @typedef {{key: string, ok: boolean, message?: string}} Result */

const Comment = (/** @type {{text: string}} */ { text }) => <div className="dck-post__text" tabIndex={0} role="group" aria-label="The comment">{text}</div>;

/** The comment Dowser would write, for a backlog it has no Jira tickets of: read only. @param {{runId: string, ticket: {key: string}, onClose: () => void}} props */
export function CommentPreview({ runId, ticket, onClose }) {
  const [post, setPost] = useState(/** @type {{text?: string, error?: string}} */ ({}));
  const read = useCallback(() => {
    setPost({});
    return call('audit.preview', { run_id: runId, key: ticket.key }).then((r) => setPost({ text: r.text }), (e) => setPost({ error: sentence(e?.message ?? 'Dowser did not answer') }));
  }, [runId, ticket.key]);
  useEffect(() => { read(); }, [read]);
  return (
    <Dialog title={`The comment for ${ticket.key}`} onClose={onClose} footer={<Button appearance="primary" onClick={onClose}>Close</Button>}>
      <p>On a project of yours, Dowser would add this to the ticket after you confirm it. The ticket stays open.</p>
      <section className="dck-post" aria-label="Preview">
        {post.text !== undefined && <Comment text={post.text} />}
        {post.error && <div className="dck-post__bad" role="alert"><p>The comment could not be shown. {post.error}</p><Button compact onClick={read}>Retry</Button></div>}
        {post.text === undefined && !post.error && <div className="dck-post__wait" role="status" aria-label="Loading the comment"><span className="dw-skel" /><span className="dw-skel" /><span className="dw-skel" /></div>}
      </section>
    </Dialog>
  );
}

/**
 * @param {{runId: string, action: 'close' | 'comment', tickets: {key: string, title: string}[], onApplied: (done: Result[]) => void, onClose: () => void}} props
 */
export function ApplyDialog({ runId, action, tickets, onApplied, onClose }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(/** @type {Record<string, Result>} */ ({}));
  const [broke, setBroke] = useState('');
  const safe = useRef(/** @type {HTMLSpanElement | null} */ (null));
  const close = action === 'close';
  const n = tickets.length;
  const list = Object.values(results);
  const bad = list.filter((r) => !r.ok);
  const good = list.filter((r) => r.ok);
  const asked = list.length > 0 || Boolean(broke);
  // the safe choice holds the focus first; after the work, the way out does
  useEffect(() => { if (!busy) safe.current?.querySelector('button')?.focus(); }, [busy]);

  async function apply(/** @type {string[]} */ keys) {
    setBusy(true); setBroke('');
    let left = keys;
    try {
      while (left.length) {
        const r = await call('audit.apply', { run_id: runId, keys: left, action });
        setResults((m) => ({ ...m, ...Object.fromEntries(r.results.map((/** @type {Result} */ x) => [x.key, x])) }));
        onApplied(r.results.filter((/** @type {Result} */ x) => x.ok));
        const did = new Set(r.results.map((/** @type {Result} */ x) => x.key));
        const next = left.filter((k) => !did.has(k));
        // `more` without a result would loop for ever: stop and say what is left
        if (!r.more || next.length === left.length) { if (next.length) setBroke(`${count(next.length, 'ticket')} got no answer.`); break; }
        left = next;
      }
    } catch (e) { setBroke(sentence(/** @type {any} */ (e)?.message ?? 'Jira did not answer')); }
    setBusy(false);
  }
  // the server's own words, so what is read here is what gets posted; without them there is nothing to agree to
  const [post, setPost] = useState(/** @type {{text?: string, error?: string}} */ ({}));
  const sample = tickets[0].key;
  const read = useCallback(() => {
    setPost({});
    return call('audit.preview', { run_id: runId, key: sample }).then((r) => setPost({ text: r.text }), (e) => setPost({ error: sentence(e?.message ?? 'Dowser did not answer') }));
  }, [runId, sample]);
  useEffect(() => { read(); }, [read]);
  const undone = tickets.filter((t) => !results[t.key]?.ok).map((t) => t.key);
  // what needs a person comes first once the work is over
  const shown = asked && !busy ? [...tickets].sort((a, b) => Number(Boolean(results[a.key]?.ok)) - Number(Boolean(results[b.key]?.ok))) : tickets;
  const title = !asked || busy ? (close ? `Close ${count(n, 'ticket')} with proof?` : `Comment the proof on ${count(n, 'ticket')}?`)
    : undone.length ? `${good.length} of ${n} ${close ? 'closed' : 'commented'}` : (close ? `${count(n, 'ticket')} closed` : `Proof added to ${count(n, 'ticket')}`);
  return (
    <Dialog title={title} onClose={() => { if (!busy) onClose(); }} footer={(
      <>
        <span ref={safe} className="dck-dlg__safe"><Button onClick={onClose} disabled={busy}>{asked && !busy ? 'Done' : 'Cancel'}</Button></span>
        {(!asked || busy) && <Button appearance="primary" busy={busy} disabled={post.text === undefined} onClick={() => apply(tickets.map((t) => t.key))}>{busy ? `${list.length} of ${n}` : close ? `Close ${n} with proof` : `Comment on ${n}`}</Button>}
        {asked && !busy && undone.length > 0 && <Button appearance="primary" onClick={() => apply(undone)}>Try {undone.length === 1 ? 'it' : `the ${undone.length}`} again</Button>}
      </>
    )}>
      {!asked && !busy && (
        <>
          <p>Dowser adds one comment to {n > 1 ? 'each' : 'the'} ticket, with the quoted lines and links to the code{close && `, then moves ${n > 1 ? 'each' : 'the'} ticket to done, as you`}.{!close && (n > 1 ? ' The tickets stay open.' : ' The ticket stays open.')}</p>
          <section className="dck-post" aria-labelledby="dck-post-h">
            <h3 id="dck-post-h">This is what Dowser will post{n > 1 && ` on ${sample}`}</h3>
            {post.text !== undefined && <Comment text={post.text} />}
            {post.error && <div className="dck-post__bad" role="alert"><p>The comment could not be shown, so nothing can be posted yet. {post.error}</p><Button compact onClick={read}>Retry</Button></div>}
            {post.text === undefined && !post.error && <div className="dck-post__wait" role="status" aria-label="Loading the comment"><span className="dw-skel" /><span className="dw-skel" /><span className="dw-skel" /></div>}
          </section>
          <p className="dck-dlg__fine">People watching these tickets may be notified.</p>
        </>
      )}
      <p className="dw-visually-hidden" role="status">{busy ? `${list.length} of ${n} finished` : asked ? title : ''}</p>
      {broke && <p className="dck-problem" role="alert">It stopped: {broke}</p>}
      {!busy && bad.length > 0 && <p className="dck-dlg__bad">{bad.length === 1 ? 'One ticket was not finished.' : `${bad.length} tickets were not finished.`} The others are done.</p>}
      <ul className="dck-dlg__list" aria-label="Tickets">
        {shown.map((t) => {
          const r = results[t.key];
          return (
            <li key={t.key} className={r ? (r.ok ? 'is-ok' : 'is-bad') : ''}>
              <span className="dck-key">{t.key}</span><span>{t.title}{r && !r.ok && <em>{sentence(r.message ?? 'Jira refused')}</em>}</span>
              <span className="dck-dlg__state">{r ? (r.ok ? (close ? 'Closed' : 'Commented') : 'Not done') : busy ? 'Waiting' : ''}</span>
            </li>
          );
        })}
      </ul>
      {!asked && !busy && <p className="dck-dlg__fine">{close ? 'You can reopen them in Jira. The comments stay.' : 'You can delete the comments in Jira.'}</p>}
    </Dialog>
  );
}
