// "Note for next time": what whoever does the chore next should know.
import { BusyButton, Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { onEnter } from "./parts";
import { explain } from "./useChores";

/** `was`: the note this person left already. */
export function NoteDialog({ form, name, was, onSave, onRemove, onClose }: { /** Which form it is, for what was typed in it when Mini closes (leftOff.ts). */ form?: string; name: string; was?: string; onSave: (note: string) => Promise<void>; onRemove: () => Promise<void>; onClose: () => void }) {
  const [note, setNote] = useState(was ?? "");
  const kept = useKeptForm(mini, form, "", { note }, (v) => setNote(v.note));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => run(() => onSave(note));
  return (
    <Dialog title="Note for next time" sub={`Whoever does “${name}” next sees it. It goes away once they have done it.`} width={400} typed={[note]} onClose={onClose}
      footer={<>
        {was !== undefined && <span class="ch-foot-start"><Button disabled={busy} onClick={() => void run(onRemove)}>Take away</Button></span>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{was === undefined ? "Leave note" : "Save changes"}</BusyButton>
      </>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <TypedBack kept={kept} />
        <TextArea label="What they should know" value={note} onInput={setNote} rows={3} placeholder="Like: The filter is nearly empty, new ones are in the cellar" />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
