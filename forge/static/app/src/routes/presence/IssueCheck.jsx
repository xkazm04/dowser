// The issue's right column (jira:issueContext, about 350 px): is this ticket still true? The verdict with its best
// quote, or one button, or the check at work. Jira sizes the frame to the content, so nothing here uses viewport heights.
import React, { useState } from 'react';
import { AskDowser } from '../../components/AskDowser.jsx';
import { Button } from '../../components/ui.jsx';
import { TEST } from '../check/model.js';
import { repoName } from './verdicts.js';
import { useCheck } from './useCheck.js';
import { Checked, CodeQuote, LiveStage, NotLoaded, ProofLine, RepoForm, StruckQuotes, VerdictHead } from './parts.jsx';

/** @param {{context: any}} props */
export default function IssueCheck({ context }) {
  const issueKey = context?.extension?.issue?.key;
  const c = useCheck({ issueKey });
  const [moving, setMoving] = useState(false);
  const check = (/** @type {string | undefined} */ url) => { setMoving(false); c.start(url); };
  const again = (label) => (
    <div className="pz-actions">
      <Button compact onClick={() => check(undefined)}>{label}</Button>
      <Button compact appearance="subtle" onClick={() => setMoving(true)}>Other repository</Button>
    </div>
  );
  return (
    <main className="pz pz-issue">
      {c.phase === 'loading' && <IssueSkeleton />}
      {c.phase === 'error' && <NotLoaded what="The check" error={c.error} onRetry={c.reload} />}
      {c.phase === 'running' && <LiveStage live={c.live} issueKey={issueKey} onReconnect={c.reconnect} />}
      {c.phase === 'norepo' && (
        <>
          <p className="pz-lead">Which code should answer this ticket?</p>
          <p className="pz-note">Claude reads it and says whether the ticket is already done, with the lines that prove it.</p>
          <RepoForm onCheck={check} problem={c.problem} />
        </>
      )}
      {(c.phase === 'unchecked' || c.phase === 'failed') && (
        <>
          <p className="pz-lead">Is this ticket still true?</p>
          {c.problem
            ? <p className="pz-problem" role="alert">{c.problem}</p>
            : <p className="pz-note">Claude reads {repoName(c.repoUrl)} and shows the lines that settle it.</p>}
          {!moving && (
            <div className="pz-actions">
              <Button appearance="primary" onClick={() => check(undefined)}>{c.problem ? 'Try again' : 'Check this ticket'}</Button>
              <Button appearance="subtle" onClick={() => setMoving(true)}>Other repository</Button>
            </div>
          )}
        </>
      )}
      {c.phase === 'done' && c.result && (
        <>
          <VerdictHead result={c.result} live={Boolean(c.live)} />
          {c.result.quotes[0] && <CodeQuote quote={c.result.quotes[0]} repoUrl={c.result.repo_url} sha={c.result.sha} />}
          {c.result.quotes.length > 1 && (
            <details className="pz-more">
              <summary>{c.result.quotes.length === 2 ? 'One more quote' : `${c.result.quotes.length - 1} more quotes`}</summary>
              {c.result.quotes.slice(1).map((q, i) => <CodeQuote key={i} quote={q} repoUrl={c.result?.repo_url} sha={c.result?.sha} />)}
            </details>
          )}
          <StruckQuotes quotes={c.result.struckQuotes} />
          <ProofLine result={c.result} />
          {c.result.verdict === 'built' && c.result.applied?.as !== 'close' && (
            <p className="pz-decide">If you agree, close this ticket. If not, leave it open. Dowser can be wrong: in our test it called {TEST.wrong} of {TEST.of} unfinished tickets done.</p>
          )}
          {c.problem && <p className="pz-problem" role="alert">The new check gave no verdict. {c.problem}</p>}
          <Checked result={c.result}>{!moving && again('Check again')}</Checked>
          {issueKey && <AskDowser compact prompt={`Is ${issueKey} already done?`} />}
        </>
      )}
      {moving && c.phase !== 'running' && c.phase !== 'norepo' && <RepoForm onCheck={check} initial={c.repoUrl} onCancel={() => setMoving(false)} />}
    </main>
  );
}

function IssueSkeleton() {
  return (
    <div role="status" aria-label="Loading the check" aria-busy="true" className="pz-skel">
      <div className="pz-skel__head"><div className="dw-skel pz-skel__disc" /><div><div className="dw-skel" /><div className="dw-skel" /></div></div>
      <div className="dw-skel pz-skel__code" />
      <div className="dw-skel pz-skel__line" />
    </div>
  );
}
