// What somebody who can only look reads where the controls of the others would be: what they cannot do here, and a way to ask for it.
// The question and whom it can go to are the dialog's (WhoCanSeeDialog.tsx).
import { Button } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { openWhoSees } from "../state/whoCanSeeStore";
import "./lookOnly.css";

export function LookOnly({ scope, item, children, class: extra, onAsk }: { scope: CollabScope; item?: string; children: string; class?: string; /** Before the question opens: what it stands in goes away first. */ onAsk?: () => void }) {
  return (
    <div class={extra ? `look-only ${extra}` : "look-only"}>
      <p>{children}</p>
      {/* With a role that may write, something else is in the way, and more access would not help. */}
      {!scope.capabilities.canWrite && scope.self && <Button size="sm" onClick={() => { onAsk?.(); openWhoSees(scope, { ask: true, ...(item ? { item } : {}) }); }}>Ask for access…</Button>}
    </div>
  );
}
