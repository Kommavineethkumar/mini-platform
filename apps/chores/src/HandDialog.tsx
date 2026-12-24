// "Ask for a hand": the person's turn, and if they like, a word on why or when it could be done.
import { BusyButton, Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { useState } from "preact/hooks";
import { onEnter } from "./parts";
import { explain } from "./useChores";

export function HandDialog({ name, place, onSave, onClose }: { name: string; place: string; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(note); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Ask for a hand" sub={`Anyone in ${place} can do “${name}” this time. Your place in the turns stays.`} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Asking…" onClick={() => void save()}>Ask</BusyButton></>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <Field label="A word with it (optional)" value={note} onInput={setNote} placeholder="Like: I am back late on Thursday" />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
