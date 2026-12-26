// A line for the next time, asked for when a dish is finished: it goes under the notes the dish has.
import { BusyButton, Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { call, type Desk, words } from "./api";

export function NoteDialog({ dish, desk, onClose }: { dish: { id: string; name: string }; desk: Desk; onClose: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(): Promise<void> {
    if (busy) return;
    if (!text.trim()) { setError("Write a few words first."); return; }
    setBusy(true); setError("");
    try {
      const was = (await call("cookbook.dish.get.v1", { id: dish.id })).dish.notes;
      const r = await call("cookbook.dish.update.v1", { id: dish.id, notes: [was, text.trim()].filter(Boolean).join("\n") });
      onClose();
      await desk.refresh();
      desk.tell(`Added to the notes of ${dish.name}.`, r.undo);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="A note for next time" sub={`It is kept with ${dish.name}, and shows while you cook it.`} width={400} typed={text.trim()} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Add note</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <TextArea label="Note" rows={3} value={text} onInput={(v) => { setText(v); setError(""); }} placeholder="Less salt, and 5 minutes longer" />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
