import { useLayoutEffect, useRef, useState } from "preact/hooks";

export function PromoteDialog({title, onClose, onShare}: {title: string; onClose: () => void; onShare: (title: string, notes: string) => Promise<boolean>}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const phase = useRef<"open" | "sharing" | "closed">("open");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    phase.current = "open";
    dialog.current?.showModal();
    return () => { phase.current = "closed"; };
  }, []);
  const cancel = () => {
    if (phase.current !== "open") return;
    phase.current = "closed";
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
    try {
      if (await onShare(shareTitle, notes) && phase.current === "sharing") {
        phase.current = "closed";
        onClose();
      }
    } catch (e) {
      if (phase.current === "sharing") setError(e instanceof Error ? e.message : "Could not share this draft.");
    } finally {
      if (phase.current === "sharing") { phase.current = "open"; setBusy(false); }
    }
  };
  return <dialog ref={dialog} aria-labelledby="share-heading" onCancel={e => { e.preventDefault(); cancel(); }}>
    <h2 id="share-heading">Share to Board</h2>
    <p>Private scores, energy, focus and notes stay on this device. Only the title and notes below are shared.</p>
    <form onSubmit={e => { e.preventDefault(); void share(e.currentTarget); }}>
      <label>Title to share<input name="title" required defaultValue={title} readOnly={busy}/></label>
      <label>Notes to share<textarea name="notes" readOnly={busy}/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" class="primary" disabled={busy}>{busy ? "Sharing…" : "Share"}</button><button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </form>
  </dialog>;
}
