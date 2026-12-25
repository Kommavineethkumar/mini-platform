// One time a chore was done: a day and a note. For "Done on another day", and for correcting an entry of the history.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, textPx } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { addDays } from "./days";
import { onEnter } from "./parts";
import type { Entry } from "./worker";
import { explain } from "./useChores";

export function EntryDialog({ form, name, entry, today, onSave, onRemove, onClose }: { /** Which form it is, for what was typed in it when Mini closes (leftOff.ts). */ form?: string; name: string; entry?: Entry; today: string; onSave: (date: string, note: string) => Promise<void>; onRemove?: () => Promise<void>; onClose: () => void }) {
  const [date, setDate] = useState(entry?.date ?? addDays(today, -1));
  const [note, setNote] = useState(entry?.note ?? "");
  const kept = useKeptForm(mini, form, "", { date, note }, (v) => { setDate(v.date); setNote(v.note); }, {}, entry ? [] : ["date"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => run(() => onSave(date, note));
  return (
    <Dialog title={entry ? "Change this entry" : "Done on another day"} sub={name} width={380} typed={[date, note]} onClose={onClose}
      footer={<>
        {onRemove && <span class="ch-foot-start"><Button kind="danger" disabled={busy} onClick={() => void run(onRemove)}>Remove</Button></span>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{entry ? "Save changes" : "Mark done"}</BusyButton>
      </>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <TypedBack kept={kept} />
        <DateField label="Day it was done" value={date} max={today} onInput={setDate} width={textPx(170)} />
        <Field label="Note (optional)" value={note} onInput={setNote} placeholder="What was used, who did it, a meter reading" />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
