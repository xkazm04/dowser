// The configuration form of the Automation action "Check a ticket against the code" (manifest: action
// dowser_ticket_check, `config.resource: main`). Automation shows this form when a person adds the action to a rule. It
// keeps what `view.submit` last sent as the action's inputs, and refuses any field the manifest does not declare, so the
// form sends `issue_key` and nothing else. A smart value ({{issue.key}}) is resolved by Automation before the action runs.
import React, { useEffect, useRef, useState } from 'react';
// A namespace import, because the dev bridges (src/dev) leave `events` out.
import * as bridge from '@forge/bridge';

/** The issue the rule runs on. */
const RULE_ISSUE = '{{issue.key}}';
/** A Jira key, or anything holding a smart value: Automation resolves it, so it cannot be judged here. */
const usable = (/** @type {string} */ v) => /^[A-Za-z][A-Za-z0-9_]+-[1-9][0-9]*$/.test(v) || /\{\{.+\}\}/.test(v);

/** @param {{context: any}} props */
export default function AutomationConfig({ context }) {
  const saved = context?.extension?.data?.inputs?.issue_key;
  const [value, setValue] = useState(typeof saved === 'string' && saved ? saved : RULE_ISSUE);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(String(context?.extension?.errors?.invalidInputs?.issue_key?.message ?? ''));
  const latest = useRef(value);

  /** @param {string} v */
  const send = (v) => { bridge.view.submit({ issue_key: v.trim() }).catch(() => setRefused('Automation did not take this value. Try again.')); };

  useEffect(() => {
    // A new action has no input yet: hand over the default, so Next works without typing.
    if (!saved) send(latest.current);
    const subs = [
      // Next was pressed: Automation asks the form for its value.
      bridge.events?.on('AUTOMATION_ACTION_SUBMIT', () => { setTouched(true); if (usable(latest.current.trim())) send(latest.current); }),
      bridge.events?.on('AUTOMATION_ACTION_VALIDATE_RULE_EVENT', (e) => setBusy(Boolean(e?.isValidating))),
    ];
    return () => { for (const s of subs) s?.then((sub) => sub.unsubscribe(), () => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** @param {string} v */
  const change = (v) => {
    setValue(v);
    latest.current = v;
    setRefused('');
    send(v);
  };
  const problem = refused || (touched && !usable(value.trim()) ? `Type an issue key such as SHOP-12, or ${RULE_ISSUE} for the issue the rule runs on.` : '');

  return (
    <main className="dw-autoconf">
      <p className="dw-autoconf__lede">Claude reads the code for this ticket and says whether it is already done, still real or does not match the code.</p>
      <div className="dw-field">
        <label htmlFor="dw-autoconf-key">Issue to check</label>
        <input
          id="dw-autoconf-key" className="dw-input" value={value} disabled={busy} autoComplete="off" spellCheck={false}
          onChange={(e) => change(e.target.value)} onBlur={() => setTouched(true)}
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'dw-autoconf-hint dw-autoconf-problem' : 'dw-autoconf-hint'}
        />
        <span className="dw-subtlest" id="dw-autoconf-hint"><code>{RULE_ISSUE}</code> is the issue the rule runs on.</span>
        {problem && <span className="dw-autoconf__problem" id="dw-autoconf-problem" role="alert">{problem}</span>}
      </div>
      <p className="dw-subtle">The check uses the repository last used for the issue&rsquo;s project. Run a backlog check on that project in Dowser first.</p>
    </main>
  );
}
