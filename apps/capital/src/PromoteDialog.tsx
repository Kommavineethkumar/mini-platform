import { useEffect, useRef, useState } from "preact/hooks";

export function PromoteDialog({title, onClose, onShare}: {title: string; onClose: () => void; onShare: (title: string, notes: string) => Promise<boolean>}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shareTitle, setTitle] = useState(title);
  const [notes, setNotes] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-labelledby="share-heading" onCancel={onClose}>
    <h2 id="share-heading">Share to Team board</h2>
    <p>Private scores, energy, focus and notes stay on this device. Only the title and notes below are shared.</p>
    <form onSubmit={e => { e.preventDefault(); void onShare(shareTitle, notes).then(ok => { if (ok) onClose(); }); }}>
      <label>Title to share<input required value={shareTitle} onInput={e => setTitle(e.currentTarget.value)}/></label>
      <label>Notes to share<textarea value={notes} onInput={e => setNotes(e.currentTarget.value)}/></label>
      <button class="primary">Share</button><button type="button" onClick={onClose}>Cancel</button>
    </form>
  </dialog>;
}
