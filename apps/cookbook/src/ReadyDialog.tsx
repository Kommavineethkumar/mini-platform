// When a shared dinner is ready, as whoever cooks it says: so that nobody has to ask, and they can say so when it gets later.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote, TimeField } from "@mini/kit";
import { useState } from "preact/hooks";
import { words } from "./api";
import type { Planned } from "./dinners";
import { clock } from "./remind";

/** Where the field starts: an empty time field shows an hour nobody chose. */
const USUAL = "19:00";
const OFTEN = ["18:30", "19:00", "19:30", "20:00", "20:30"];

export function ReadyDialog({ meal, place, onSave, onClose }: { meal: Planned; place: string; onSave: (at: string) => Promise<void>; onClose: () => void }) {
  const had = meal.cooks?.ready ?? "";
  const [at, setAt] = useState(had || USUAL), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(to: string, given = true): Promise<void> {
    if (busy) return;
    if (given && !to) { setError("Give a time, like 19:30."); return; }
    setBusy(true); setError("");
    try { await onSave(to); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`When is ${meal.name} ready?`} width={400} onClose={onClose}
      footer={<>{had && <Button kind="ghost" disabled={busy} onClick={() => void save("", false)}>Give no time</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(at)}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(at); }}>
        <div>
          <TimeField label="About" invalid={!!error && !at} describedBy="ready-says" value={at} onInput={(t) => { setAt(t); setError(""); }} hint={`Everyone in ${place} sees this.`} />
          <ChipGroup class="offered" label="Often">{OFTEN.map((t) => <Chip key={t} size="sm" pressed={t === at} onClick={() => { setAt(t); setError(""); }}>{clock(t)}</Chip>)}</ChipGroup>
        </div>
        <ErrorNote id="ready-says" error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
