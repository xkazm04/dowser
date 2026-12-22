// "Check against the code" in the issue's menu (jira:issueAction, a large dialog): the same check with room for the map,
// and the ticket's own words beside the lines that answer them. It starts by itself unless a verdict from the last day
// is there. The dialog has a fixed height, so its content scrolls inside.
import React from 'react';
import { Button } from '../../components/ui.jsx';
import FieldMap from '../../field/FieldMap.jsx';
import { useCheck, useRunField, useTicketText } from './useCheck.js';
import { Checked, CodeQuote, Lost, NotLoaded, NowLine, ProofLine, RepoForm, StruckQuotes, Trail, VerdictHead, stepsOf } from './parts.jsx';

const FRESH_MS = 24 * 60 * 60 * 1000;
const MAP_H = 210;

/** @param {{context: any}} props */
export default function CheckAction({ context }) {
  const issueKey = context?.extension?.issue?.key;
  const c = useCheck({ issueKey, freshMs: FRESH_MS });
  const text = useTicketText(issueKey);
  const past = useRunField(c.live || c.phase !== 'done' ? undefined : c.runId);
  const field = c.live?.field.files.length ? c.live.field : past;
  const steps = stepsOf(c.live, issueKey);
  const running = c.phase === 'running';
  const title = text.title ?? c.title;
  return (
    <main className="pz pz-action">
      <header className="pz-action__head">
        <h1>{issueKey && <span>{issueKey}</span>}{' '}{title ?? 'Check against the code'}</h1>
        {c.phase === 'done' && <Button onClick={() => c.start()}>Check again</Button>}
      </header>
      {c.phase === 'loading' && <div className="dw-skel" style={{ height: MAP_H }} role="status" aria-label="Loading the check" aria-busy="true" />}
      {(running || field) && (
        <section className="pz-map" aria-label="Where the check looked">
          <div className="pz-map__field" style={{ height: MAP_H }}>{field && <FieldMap state={field} height={MAP_H} selectedKey={issueKey} />}</div>
          {running && <NowLine step={steps[steps.length - 1]} quiet={c.live?.quiet} />}
          {running && c.live?.lost && <Lost onReconnect={c.reconnect} />}
        </section>
      )}
      {running && <p className="dw-visually-hidden" role="status">Checking this ticket against the code.</p>}
      {c.phase === 'done' && c.result && <VerdictHead result={c.result} live={Boolean(c.live)} />}
      {c.phase === 'done' && c.problem && <p className="pz-problem" role="alert">The new check gave no verdict. {c.problem}</p>}
      <div className="pz-split">
        <section aria-labelledby="pz-asks">
          <h2 id="pz-asks">What the ticket asks</h2>
          <TicketText text={text} title={title} />
        </section>
        <section aria-labelledby="pz-says">
          <h2 id="pz-says">{running ? 'What the check has done' : 'What the code says'}</h2>
          {c.phase === 'loading' && <Lines />}
          {running && (
            <>
              <StruckQuotes quotes={c.live?.field.tickets.find((t) => t.key === issueKey)?.struck ?? []} />
              <Trail steps={steps} max={6} />
            </>
          )}
          {c.phase === 'error' && <NotLoaded what="The check" error={c.error} onRetry={c.reload} />}
          {c.phase === 'norepo' && (
            <>
              <p className="pz-note">Dowser does not know which code belongs to this project yet. Name it once and it is remembered.</p>
              <RepoForm onCheck={(url) => c.start(url)} problem={c.problem} />
            </>
          )}
          {(c.phase === 'unchecked' || c.phase === 'failed') && (
            <>
              {c.problem && <p className="pz-problem" role="alert">{c.problem}</p>}
              <RepoForm key={c.repoUrl} onCheck={(url) => c.start(url === c.repoUrl ? '' : url)} initial={c.repoUrl} />
            </>
          )}
          {c.phase === 'done' && c.result && (
            <>
              {c.result.quotes.map((q, i) => <CodeQuote key={i} quote={q} repoUrl={c.result?.repo_url} sha={c.result?.sha} />)}
              <StruckQuotes quotes={c.result.struckQuotes} />
              <ProofLine result={c.result} />
              <Checked result={c.result} />
            </>
          )}
        </section>
      </div>
    </main>
  );
}

const Lines = () => <div className="pz-skel" aria-hidden="true"><div className="dw-skel pz-skel__line" /><div className="dw-skel pz-skel__line" /><div className="dw-skel pz-skel__line" /></div>;

/** @param {{text: ReturnType<typeof useTicketText>, title?: string}} p */
function TicketText({ text, title }) {
  if (text.status === 'loading') return <Lines />;
  if (text.status === 'missing') return <p className="pz-note">{title ? 'Jira did not return the description. The check read the ticket itself.' : 'Jira did not return this ticket.'}</p>;
  if (!text.blocks.length) return <p className="pz-note">The ticket has a title and no description.</p>;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region must be reachable by keyboard
    <div className="pz-ticket" tabIndex={0} role="group" aria-label="Description">
      {text.blocks.map((b, i) => (b.kind === 'code' ? <pre key={i}>{b.text}</pre> : <p key={i} data-kind={b.kind}>{b.text}</p>))}
    </div>
  );
}
