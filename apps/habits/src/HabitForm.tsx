// Add a habit, or change one: a name and how often. The amount and the start date are for those who need them.
import { Button, BusyButton, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, NumberField, Radio, Segmented, useListMotion } from "@mini/kit";
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { type Every, type HabitView, NAME_MAX, UNIT_MAX } from "./core";
import { DAY_IDS, type DayId, shortWeekday, weekdayName } from "./days";
import { cleanName, type Details } from "./edits";
import { explain } from "./useHabits";

const EVERY: { value: Every; label: string }[] = [{ value: "day", label: "Every day" }, { value: "days", label: "On chosen days" }, { value: "week", label: "A number of times a week" }];
const TIMES = ["1", "2", "3", "4", "5", "6", "7"].map((n) => ({ value: n, label: n }));

/** `save` answers what went wrong, or nothing when it is saved. */
export function HabitForm({ habit, today, save, onClose }: { habit?: HabitView; today: string; save: (d: Details) => Promise<string>; onClose: () => void }) {
  const [name, setName] = useState(habit?.name ?? ""), [every, setEvery] = useState<Every>(habit?.every ?? "day");
  const [days, setDays] = useState<DayId[]>(habit?.days.length ? habit.days : ["mon", "wed", "fri"]), [times, setTimes] = useState(String(habit?.times || 3));
  const [amount, setAmount] = useState<number | null>(habit?.amount ?? 1), [unit, setUnit] = useState(habit?.unit ?? ""), [from, setFrom] = useState(habit?.from ?? today);
  const [nameError, setNameError] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null), often = useRef<HTMLFieldSetElement>(null);
  // What a choice asks for next comes in under it, and the rest of the form makes room.
  useListMotion(often, every === "day" ? [] : [every], { selector: ".often-more" });

  async function submit() {
    if (busy) return;
    setError("");
    try { cleanName(name); } catch (e) { setNameError(explain(e)); form.current?.querySelector("input")?.focus(); return; }
    if (every === "days" && !days.length) { setError("Choose at least one day of the week."); return; }
    setBusy(true);
    const wrong = await save({ name, every, ...(every === "days" ? { days } : {}), ...(every === "week" ? { times: Number(times) } : {}), amount: amount ?? 1, unit, from });
    if (wrong) { setBusy(false); setError(wrong); }
  }
  const flip = (d: DayId) => setDays((was) => (was.includes(d) ? was.filter((x) => x !== d) : [...was, d]));
  // Enter saves from any field, as in any form; on a button it presses the button.
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); void submit(); } };

  return (
    <Dialog title={habit ? "Edit habit" : "Add a habit"} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void submit()}>{habit ? "Save changes" : "Add habit"}</BusyButton></>}>
      <form ref={form} class="form" onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={onKeyDown}>
        <Field label="Name" value={name} autoFocus required placeholder="Read" error={nameError || undefined} onInput={(v) => { setName([...v].slice(0, NAME_MAX).join("")); setNameError(""); }} />
        <fieldset ref={often} class="often">
          <legend class="lbl">How often</legend>
          {EVERY.map((e) => (
            <Fragment key={e.value}>
              <Radio name="often" label={e.label} checked={every === e.value} onChange={() => setEvery(e.value)} />
              {every === e.value && e.value === "days" && <ChipGroup label="Days" class="often-more">{DAY_IDS.map((d, i) => <Chip key={d} pressed={days.includes(d)} label={weekdayName(i)} onClick={() => flip(d)}>{shortWeekday(i)}</Chip>)}</ChipGroup>}
              {every === e.value && e.value === "week" && <div class="often-more often-times"><Segmented kind="choice" label="Times a week" items={TIMES} value={times} onChange={setTimes} /><span class="muted">{times === "1" ? "time" : "times"}, on any days</span></div>}
            </Fragment>
          ))}
        </fieldset>
        <Disclosure title="More details" defaultOpen={!!habit && (habit.amount > 1 || !!habit.unit || habit.from > today)}>
          <div class="more-fields">
            <div class="pair">
              <NumberField label="Amount for a day" value={amount} min={1} max={999} steppers onInput={setAmount} />
              <Field label="What you count" value={unit} placeholder="glasses" onInput={(v) => setUnit([...v].slice(0, UNIT_MAX).join(""))} />
            </div>
            <p class="hint">With an amount above 1, each press adds one. “Enter an amount” in its menu takes any number at once.</p>
            <DateField label="From" value={from} onInput={setFrom} required />
          </div>
        </Disclosure>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
