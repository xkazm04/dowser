// "Ask Dowser": opens Rovo Chat on the Dowser agent with a prompt already written. It renders only once Jira has said
// that Rovo is on for this site (`rovo.isEnabled()`); before that answer, and when it is no or fails, it renders nothing.
import React, { useEffect, useState } from 'react';
// A namespace import, because the dev bridges (src/dev) leave `rovo` out: there it is undefined and the button stays away.
import * as bridge from '@forge/bridge';
import { Spark } from '../routes/inbox/parts.jsx';

/** The manifest's rovo:agent (key and name must match it). */
const AGENT = /** @type {const} */ ({ type: 'forge', agentKey: 'dowser-agent', agentName: 'Dowser' });

/** @type {Promise<boolean> | undefined} one question per page load, whatever the number of buttons */
let asked;
const rovoEnabled = () => {
  asked ??= Promise.resolve().then(() => bridge.rovo?.isEnabled()).then((yes) => yes === true, () => false);
  return asked;
};

/**
 * @param {{prompt: string, children?: React.ReactNode, compact?: boolean}} props  `children`: the label (default "Ask Dowser")
 */
export function AskDowser({ prompt, children = 'Ask Dowser', compact = false }) {
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    rovoEnabled().then((yes) => { if (live) setEnabled(yes); });
    return () => { live = false; };
  }, []);
  if (!enabled) return null;
  const open = () => {
    setFailed(false);
    bridge.rovo.open({ ...AGENT, prompt }).catch(() => setFailed(true));
  };
  return (
    <span className="dw-ask">
      <button type="button" className={`dw-btn dw-ask__btn${compact ? ' dw-btn--compact' : ''}`} onClick={open} title={`Opens Rovo Chat: ${prompt}`}>
        <Spark size={12} />{children}
      </button>
      {failed && <span className="dw-ask__failed" role="alert">Rovo Chat did not open. Try again, or open it from the Jira top bar.</span>}
    </span>
  );
}
