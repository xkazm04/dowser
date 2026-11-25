// Which dialog the inbox shows (help, a read-only card, Accept, Merge, Reject) and what each one's outcome does to
// the list. Accept and Merge commit at once; Reject goes through the undo window (deferReject).
import React from 'react';
import { Button, Dialog } from '../../components/ui.jsx';
import { CardDialog } from '../../components/CardDialog.jsx';
import { AcceptDialog, AskDialog, MergeDialog, RejectDialog } from './dialogs.jsx';
import { safeHref } from '../../safeHref.js';
import { REASONS } from '../../components/labels.js';

/**
 * @param {{dialog: {kind: string, refs: string[]} | null, dialogCards: any[], flat: any[], decided: Set<string>, closeDialog: () => void,
 *   fail: (refs: string[], message: string) => void, leave: (cards: any[], to: string) => void,
 *   deferReject: (cards: any[], decision: any) => void, deferAsk: (card: any, question: string) => void, cw: any,
 *   blindOf?: (card: any) => boolean | undefined}} props
 */
export function InboxDialogs({ dialog, dialogCards, flat, decided, closeDialog, fail, leave, deferReject, deferAsk, cw, blindOf = () => undefined }) {
  // The call's answer holds the card's new status; the counts need the one it left, which is the listed card's.
  const left = (c) => ({ ...c, status: dialogCards[0].status });
  return (
    <>
      {dialog?.kind === 'help' && <HelpDialog onClose={closeDialog} />}
      {dialog?.kind === 'card' && <CardDialog cardRef={dialog.refs[0]} onClose={closeDialog} />}
      {dialog?.kind === 'accept' && dialogCards[0] && (
        <AcceptDialog
          blind={blindOf(dialogCards[0])} card={dialogCards[0]} onClose={closeDialog} onFailed={(ref, m) => fail([ref], m)} onBeforeSubmit={cw.flush}
          onDone={(card) => {
            const c = card ?? dialogCards[0];
            closeDialog(); leave([left(c)], 'accepted');
            cw.notify(<>{c.ref} accepted{c.issue_ref && <> as {safeHref(c.issue_url) ? <a href={safeHref(c.issue_url)} target="_blank" rel="noreferrer noopener">{c.issue_ref}</a> : c.issue_ref}</>}.</>);
          }}
        />
      )}
      {dialog?.kind === 'merge' && dialogCards[0] && (
        <MergeDialog
          blind={blindOf(dialogCards[0])} card={dialogCards[0]} openCards={flat.filter((c) => c.status === 'open')} hidden={decided} onClose={closeDialog} onFailed={(ref, m) => fail([ref], m)} onBeforeSubmit={cw.flush}
          onDone={(card) => {
            const c = card ?? dialogCards[0];
            closeDialog(); leave([left(c)], 'merged');
            cw.notify(`${c.ref} merged${c.merged_into ? ` into ${c.merged_into}` : ''}.`);
          }}
        />
      )}
      {dialog?.kind === 'ask' && dialogCards[0] && (
        <AskDialog card={dialogCards[0]} onClose={closeDialog} onSubmit={(question) => { closeDialog(); deferAsk(dialogCards[0], question); }} />
      )}
      {dialog?.kind === 'reject' && dialogCards.length > 0 && (
        <RejectDialog
          cards={dialogCards} onClose={closeDialog}
          onSubmit={(decision) => { closeDialog(); deferReject(dialogCards, decision); }}
        />
      )}
    </>
  );
}

const KEYS = [
  ['j / k', 'Move to the next / previous proposal; the pane follows. Past the last one, j goes to Load more'],
  ['x', 'Check or uncheck the proposal for a bulk action'],
  ['a', 'Accept; then Ctrl+Enter creates the issue'],
  ['r', `Reject (all checked, when some are checked); 1 to ${REASONS.length} picks the reason, Ctrl+Enter confirms`],
  ['s', 'Snooze, with an optional note and Until date; Enter or Ctrl+Enter confirms (all checked, when some are checked: one date, no note)'],
  ['m', 'Merge; in the Merge dialog 1 to 3 merge into a look-alike Jira issue'],
  ['p', "Show Dowser's predicted verdict when this inbox seals it until you decide (Settings, Blind verdicts)"],
  ['q', 'Ask for proof: snooze it as a question a connected coding agent answers; Ctrl+Enter sends'],
  ['u', 'Undo the last snooze or reject while its notice is showing'],
  ['?', 'Show this help'],
];

function HelpDialog({ onClose }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} footer={<Button appearance="primary" onClick={onClose} autoFocus>Close</Button>}>
      <table className="dw-table">
        <tbody>
          {KEYS.map(([k, what]) => <tr key={k}><td><span className="dw-kbd">{k}</span></td><td>{what}</td></tr>)}
        </tbody>
      </table>
      <p className="dw-subtlest">Shortcuts work when no dialog or text field has focus. After a decision the next proposal is selected.</p>
    </Dialog>
  );
}
