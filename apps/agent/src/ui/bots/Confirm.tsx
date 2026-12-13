// Asks before something that cannot be undone. The dialog names the thing, Cancel has the focus (never the dangerous
// button), Escape and Cancel change nothing, and focus goes back to where it was. If the action throws, the dialog
// stays open and says why, so the person can try again or cancel.
import { Button, Dialog } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { errText } from "./actions";

export function Confirm({ title, body, confirmLabel, kind = "danger", busy = false, error, onConfirm, onCancel }: {
  /** The question, naming the thing: `Delete the key "x"?`. */
  title: string;
  /** What will happen and whether it can be undone. */
  body?: ComponentChildren;
  /** The dangerous button's words, e.g. "Delete key". */
  confirmLabel: string;
  /** How the confirming button is drawn: as a danger (something is lost), or plainly when nothing is. */
  kind?: "danger" | "primary";
  /** The caller's own busy state; the dialog also shows busy while `onConfirm` is pending. */
  busy?: boolean;
  /** A failure the caller already knows about; a throw from `onConfirm` is shown the same way. */
  error?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | undefined>();
  const action = useRef<"ready" | "pending" | "closed">("ready");
  useLayoutEffect(() => () => { action.current = "closed"; }, []);
  const working = busy || pending;
  const cancel = () => {
    if (busy || action.current !== "ready") return;
    action.current = "closed";
    onCancel();
  };
  const go = async () => {
    if (busy || action.current !== "ready") return;
    action.current = "pending";
    setPending(true);
    setFailed(undefined);
    try {
      await onConfirm();
    } catch (e) {
      if (action.current === "pending") setFailed(errText(e));
    } finally {
      if (action.current === "pending") {
        action.current = "ready";
        setPending(false);
      }
    }
  };
  const shown = failed ?? error;
  return (
    <Dialog
      alert
      title={title}
      width={420}
      onClose={working ? undefined : cancel}
      footer={(
        <>
          <Button size="sm" onClick={cancel} disabled={working}>Cancel</Button>
          <Button size="sm" kind={kind} onClick={() => void go()} disabled={working}>{working ? "Working…" : confirmLabel}</Button>
        </>
      )}
    >
      {body && <div class="muted">{body}</div>}
      {shown && <div class="bs-error" role="alert">{shown}</div>}
    </Dialog>
  );
}
