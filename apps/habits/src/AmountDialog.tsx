// How much was done on one day, typed in: thirty minutes are one number, not thirty presses.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, NumberField, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { AMOUNT_MAX, type HabitView, num, stepOf } from "./core";
import { longDate } from "./days";
import { explain } from "./useHabits";

export function AmountDialog({ habit, was, day, today, onSave, onClose }: { habit: HabitView; was: number; day: number; today: number; /** `more`: when it is added to what was there. */ onSave: (amount: number, more?: number) => Promise<void>; onClose: () => void }) {
  // Nothing yet: the whole amount is the likeliest answer, and Enter takes it.
  const [amount, setAmount] = useState<number | null>(was || habit.amount), [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // Typing replaces what is there instead of adding digits to it.
  useEffect(() => { const input = box.current?.querySelector("input"); input?.focus(); input?.select(); }, [adding]);
  // Twenty more this evening is typed as 20, not worked out from what was there. What is still missing is the likeliest answer.
  const total = Math.min(AMOUNT_MAX, (adding ? was : 0) + (amount ?? 0));
  function add(on: boolean) { setAdding(on); setAmount(on ? Math.max(1, habit.amount - was) : was); setError(""); }
  async function save() {
    if (busy) return;
    if (amount === null) { setError("Give a whole number, or 0 for none."); return; }
    setBusy(true); setError("");
    try { await (adding ? onSave(total, total - was) : onSave(total)); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={habit.name} sub={longDate(day, today)} width={340} typed={[amount, adding]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <div ref={box} class="amount"><NumberField label={adding ? "How much more" : "How much you did"} value={amount} min={0} max={AMOUNT_MAX} step={stepOf(habit.amount)} onInput={setAmount} width={textPx(110)} invalid={!!error && amount === null} describedBy="amount-says" /><span class="muted num">{adding ? `makes ${num(total)} of ${num(habit.amount)}${habit.unit ? ` ${habit.unit}` : ""}` : `of ${num(habit.amount)}${habit.unit ? ` ${habit.unit}` : ""}`}</span></div>
        {was > 0 && <Checkbox checked={adding} onChange={add} label={`Add it to the ${num(was)} so far`} />}
        <ErrorNote id="amount-says" error={error} />
      </form>
    </Dialog>
  );
}
