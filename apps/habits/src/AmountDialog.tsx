// How much was done on one day, typed in: thirty minutes are one number, not thirty presses.
import { BusyButton, Button, Dialog, ErrorNote, NumberField, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { HabitView } from "./core";
import { longDate } from "./days";
import { explain } from "./useHabits";

export function AmountDialog({ habit, was, day, today, onSave, onClose }: { habit: HabitView; was: number; day: number; today: number; onSave: (amount: number) => Promise<void>; onClose: () => void }) {
  // Nothing yet: the whole amount is the likeliest answer, and Enter takes it.
  const [amount, setAmount] = useState<number | null>(was || habit.amount), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // Typing replaces what is there instead of adding digits to it.
  useEffect(() => { const input = box.current?.querySelector("input"); input?.focus(); input?.select(); }, []);
  async function save() {
    if (busy) return;
    if (amount === null) { setError("Give a whole number, or 0 for none."); return; }
    setBusy(true); setError("");
    try { await onSave(amount); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={habit.name} sub={longDate(day, today)} width={340} typed={[amount]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <div ref={box} class="amount"><NumberField label="How much you did" value={amount} min={0} max={9999} onInput={setAmount} width={textPx(110)} invalid={!!error && amount === null} describedBy="amount-says" /><span class="muted num">{`of ${habit.amount}${habit.unit ? ` ${habit.unit}` : ""}`}</span></div>
        <ErrorNote id="amount-says" error={error} />
      </form>
    </Dialog>
  );
}
