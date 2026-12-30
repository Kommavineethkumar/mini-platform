import { useLayoutEffect, useRef, useState } from "preact/hooks";
import "./promoteDialog.css";
import { WAITS } from "./write";

/** Titles past this many characters still share, but read poorly on the board. */
export const TITLE_SOFT_LIMIT = 80;

export function PromoteDialog({title, onClose, onShare}: {title: string; onClose: () => void; /** `onWait`: Mini asks the person first. `signal`: they closed the dialog meanwhile, so nothing is to be shared any more. */ onShare: (title: string, notes: string, o: { onWait: () => void; signal: AbortSignal }) => Promise<boolean>}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const phase = useRef<"open" | "sharing" | "closed">("open");
  const [busy, setBusy] = useState(false);
  const [waits, setWaits] = useState(false), waiting = useRef<AbortController>();
  const [error, setError] = useState("");
  const [length, setLength] = useState(title.length);
  const titleField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    phase.current = "open";
    // Taking a modal dialog off the page does not give focus back, and nothing outside takes focus while it is open: close it first.
    const back = document.activeElement as HTMLElement | null, d = dialog.current;
    d?.showModal();
    titleField.current?.focus();
    titleField.current?.select();
    return () => { phase.current = "closed"; d?.close(); if (back?.isConnected) back.focus(); };
  }, []);
  const cancel = () => {
    // Once it is on its way it can't be called back; while Mini waits for the person's answer it has not left yet.
    if (phase.current !== "open" && !(phase.current === "sharing" && waits)) return;
    phase.current = "closed";
    waiting.current?.abort();
    onClose();
  };
  const share = async (form: HTMLFormElement) => {
    if (phase.current !== "open") return;
    const fields = new FormData(form);
    const shareTitle = String(fields.get("title") ?? ""), notes = String(fields.get("notes") ?? "");
    if (!shareTitle.trim()) return;
    phase.current = "sharing";
    setBusy(true);
    setError("");
    const wait = new AbortController(), { signal } = wait;
    waiting.current = wait;
    try {
      if (await onShare(shareTitle, notes, { signal, onWait: () => { if (phase.current === "sharing") setWaits(true); } }) && phase.current === "sharing") {
        phase.current = "closed";
        onClose();
      }
    } catch (e) {
      if (phase.current === "sharing") setError(e instanceof Error ? e.message : "Could not share this draft.");
    } finally {
      if (phase.current === "sharing") { phase.current = "open"; setBusy(false); }
      if (!signal.aborted) setWaits(false);
    }
  };
  return <dialog ref={dialog} aria-labelledby="share-heading" onCancel={e => { e.preventDefault(); cancel(); }}>
    <h2 id="share-heading">Share to Board</h2>
    <p>Private scores, energy, focus and notes stay on this device. Only the title and notes below are shared.</p>
    <form onSubmit={e => { e.preventDefault(); void share(e.currentTarget); }}>
      <label>Title to share<input ref={titleField} name="title" required defaultValue={title} readOnly={busy} aria-describedby="share-title-count" onInput={e => setLength(e.currentTarget.value.length)}/></label>
      <span id="share-title-count" class="share-count" data-over={length > TITLE_SOFT_LIMIT ? "true" : "false"} aria-live="polite">{length > TITLE_SOFT_LIMIT ? `${length} of ${TITLE_SOFT_LIMIT} characters. Shorter titles read better on the board.` : `${length} of ${TITLE_SOFT_LIMIT} characters`}</span>
      <label>Notes to share<textarea name="notes" readOnly={busy}/></label>
      {waits && <p role="status">{WAITS}</p>}
      {error && <p role="alert">{error}</p>}
      <div class="form-acts"><button type="button" disabled={busy && !waits} onClick={cancel}>Cancel</button><button type="submit" class="primary" disabled={busy}>{busy ? "Sharing…" : "Share"}</button></div>
    </form>
  </dialog>;
}
