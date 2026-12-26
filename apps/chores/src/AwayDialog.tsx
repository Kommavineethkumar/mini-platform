// The days a person is away: their turns go to the others.
import { BusyButton, Button, DateField, Dialog, ErrorNote, textPx } from "@mini/kit";
import { useState } from "preact/hooks";
import { addDays } from "./days";
import { onEnter } from "./parts";
import type { Away } from "./shared";
import { explain } from "./useChores";

export function AwayDialog({ away, place, today, onSave, onClear, onClose }: { away?: Away; place: string; today: string; onSave: (a: Away) => Promise<void>; onClear: () => Promise<void>; onClose: () => void }) {
  const [from, setFrom] = useState(away?.from ?? today);
  const [until, setUntil] = useState(away?.until ?? addDays(today, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => run(() => onSave({ from, until }));
  return (
    <Dialog title="When you are away" width={400} typed={[from, until]} onClose={onClose}
      footer={<>
        {away && <span class="ch-foot-start"><Button disabled={busy} onClick={() => void run(onClear)}>{away.from > today ? "I’ll be here" : "I’m back"}</Button></span>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton>
      </>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <p data-tells>{`Your turns go to the next person, and none wait for you when you are back. Everyone in ${place} can see the day you return.`}</p>
        <div class="ch-days">
          <DateField label="Away from" value={from} onInput={setFrom} width={textPx(170)} />
          <DateField label="Back on" value={until} min={addDays(from > today ? from : today, 1)} onInput={setUntil} width={textPx(170)} />
        </div>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
