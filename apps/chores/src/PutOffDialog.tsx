// "Put off until a day": for when a few days, a week or a month do not fit.
import { BusyButton, Button, DateField, Dialog, ErrorNote, textPx } from "@mini/kit";
import { useState } from "preact/hooks";
import type { ChoreRow } from "./core";
import { addDays } from "./days";
import { onEnter } from "./parts";
import { explain } from "./useChores";

export function PutOffDialog({ row, today, onSave, onClose }: { row: ChoreRow; today: string; onSave: (to: string) => Promise<void>; onClose: () => void }) {
  const from = row.due && row.due > today ? row.due : today;
  const [to, setTo] = useState(addDays(from, 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(to); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Put off until a day" sub={row.name} width={380} typed={[to]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Put off</BusyButton></>}>
      <form class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <DateField label="Due again on" value={to} min={addDays(today, 1)} onInput={setTo} width={textPx(170)} />
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
