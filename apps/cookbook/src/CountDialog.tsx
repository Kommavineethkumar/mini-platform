// One number about a shared dinner: how many portions are left over, how many guests come.
import { BusyButton, Button, Dialog, ErrorNote, NumberField } from "@mini/kit";
import { useState } from "preact/hooks";
import { words } from "./api";

export function CountDialog({ title, sub, label, hint, was, max, none, onSave, onClose }: { title: string; sub: string; label: string; hint?: string; /** 0 when nothing was said yet. */ was: number; max: number; /** The button that says 0. */ none: string; onSave: (n: number) => Promise<void>; onClose: () => void }) {
  const [n, setN] = useState<number | null>(was || 1), [busy, setBusy] = useState(false), [error, setError] = useState(""), [wrong, setWrong] = useState("");
  async function save(to: number | null): Promise<void> {
    if (busy) return;
    if (to === null || !Number.isInteger(to) || to < 0 || to > max || (to === 0 && !was)) { setWrong(`Choose a whole number from 1 to ${max}.`); return; }
    setBusy(true); setError("");
    try { await onSave(to); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={title} sub={sub} width={400} onClose={onClose}
      footer={<>{was > 0 && <Button kind="ghost" disabled={busy} onClick={() => void save(0)}>{none}</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(n)}>Save</BusyButton></>}>
      <form class="fields" noValidate onSubmit={(e) => { e.preventDefault(); void save(n); }}>
        <NumberField label={label} value={n} min={1} max={max} steppers hint={hint} error={wrong} onInput={(v) => { setN(v); setWrong(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
