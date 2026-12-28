// How many of the portions that are left over someone takes, and where they go. A kitchen for many asks this; one at home has a portion.
import { BusyButton, Button, Dialog, ErrorNote, Field, NumberField } from "@mini/kit";
import { useState } from "preact/hooks";
import { words } from "./api";
import { LEFT_TO_MAX, type LeftOver } from "./dinners";
import { counted } from "./sentences";

export function TakeDialog({ left, place, onSave, onClose }: { left: LeftOver; place: string; onSave: (n: number, to: string) => Promise<void>; onClose: () => void }) {
  const had = left.takes?.n ?? 0, free = left.free + had;
  const [n, setN] = useState<number | null>(had || null), [to, setTo] = useState(left.takes?.to ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [wrong, setWrong] = useState("");
  async function save(take: number | null): Promise<void> {
    if (busy) return;
    if (take === null || !Number.isInteger(take) || take < 0 || (take > free && take > had) || (take === 0 && !had)) { setWrong(`Choose a whole number from 1 to ${free}.`); return; }
    if (to.trim().length > LEFT_TO_MAX) { setError(`Keep where they go to ${LEFT_TO_MAX} characters.`); return; }
    setBusy(true); setError("");
    try { await onSave(take, take ? to : ""); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={`Take some ${left.name}`} sub={`${counted(free, "portion")} ${had ? "with yours" : "left over"}. Everyone in ${place} sees who takes some.`} width={400} onClose={onClose}
      footer={<>{had > 0 && <Button kind="ghost" disabled={busy} onClick={() => void save(0)}>Take none</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(n)}>Save</BusyButton></>}>
      <form class="fields" noValidate onSubmit={(e) => { e.preventDefault(); void save(n); }}>
        <NumberField label="Portions" value={n} min={1} max={free} steppers error={wrong} onInput={(v) => { setN(v); setWrong(""); }} />
        <Field label="Where they go" value={to} placeholder="Night shelter" hint="Leave it empty when they are for you." onInput={(t) => { setTo(t); setError(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
