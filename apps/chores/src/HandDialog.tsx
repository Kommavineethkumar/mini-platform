// "Ask for a hand": the person's turn, and if they like, a word on why or when it could be done.
import { BusyButton, Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { onEnter } from "./parts";
import { explain } from "./useChores";

export function HandDialog({ form, name, place, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes (leftOff.ts). */ form?: string; name: string; place: string; onSave: (note: string) => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState("");
  const kept = useKeptForm(mini, form, "", { note }, (v) => setNote(v.note));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(note); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Ask for a hand" sub={`Anyone in ${place} can do “${name}” this time. Your place in the turns stays.`} width={400} typed={[note]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Asking…" onClick={() => void save()}>Ask</BusyButton></>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <TypedBack kept={kept} />
        <Field label="A word with it (optional)" value={note} onInput={setNote} placeholder="Like: I am back late on Thursday" />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
