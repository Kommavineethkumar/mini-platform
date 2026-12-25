// Adding a chore, and changing one. The optional fields wait under "More details", open when one of them is filled in.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, NumberField, Segmented, Select, TextArea, textPx } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import type { ChoreFields, ChoreRow } from "./core";
import { addDays, MONTHS, type Unit } from "./days";
import { onEnter } from "./parts";
import { explain } from "./useChores";

export interface FormValues { name: string; rhythm: string; place: string; notes: string; months: number[]; lastDone?: string; /** One on each line; only for a shared chore. */ parts?: string }
type Last = "unknown" | "today" | "date";
const PLACES_SHOWN = 6;

export function ChoreForm({ form, row, sub, parts: had, places, names = [], today, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes (kit keptForm). */ form?: string; row?: ChoreRow; /** Who sees it, for a shared one. */ sub?: string; /** Its parts, or "" for none yet. Absent: a chore of one's own, which has none. */ parts?: string; places: readonly string[]; /** The chores there are, so a name used twice is said while it is typed. */ names?: readonly string[]; today: string; /** `changed`: only what the person changed, for a chore that others change too. */ onSave: (v: FormValues, changed: ChoreFields & { parts?: string }) => Promise<void>; onClose: () => void }) {
  const from: Partial<ChoreRow> & { name: string; every: number; unit: Unit } = row ?? { name: "", every: 1, unit: "month" };
  const [name, setName] = useState(from.name);
  const [every, setEvery] = useState<number | null>(from.every);
  const [unit, setUnit] = useState<Unit>(from.unit);
  const [last, setLast] = useState<Last>("unknown");
  const [date, setDate] = useState(addDays(today, -7));
  const [place, setPlace] = useState(from.place ?? "");
  const [notes, setNotes] = useState(from.notes ?? "");
  const [months, setMonths] = useState<number[]>(from.months ?? []);
  const [parts, setParts] = useState(had ?? "");
  const [day] = useState(today);
  const kept = useKeptForm(mini, form, name.trim(), { name, every, unit, last, date, place, notes, months, parts, day }, (v) => {
    // "Today" was the day it was typed on, which can be a while ago.
    const then = v.last === "today" && v.day !== day;
    setName(v.name); setEvery(v.every); setUnit(v.unit); setLast(then ? "date" : v.last); setDate(then ? v.day : v.date); setPlace(v.place); setNotes(v.notes); setMonths(v.months); setParts(v.parts);
  }, {}, ["date", "day"]);
  const [start] = useState({ name, rhythm: `${every} ${unit}`, place, notes, months, parts });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [nameError, setNameError] = useState("");
  const box = useRef<HTMLFormElement>(null);

  async function save() {
    if (busy) return;
    if (!name.trim()) { setNameError("Give the chore a name, like “Change the water filter”."); box.current?.querySelector("input")?.focus(); return; }
    if (every === null) { setError("Say how often, as a number of days, weeks, months or years."); box.current?.querySelector<HTMLElement>(".ch-every input")?.focus(); return; }
    setBusy(true); setError("");
    try {
      const v = { name, rhythm: `${every} ${unit}`, place, notes, months, ...(had === undefined ? {} : { parts }) };
      await onSave({ ...v, ...(row ? {} : { lastDone: last === "date" ? date : last }) }, Object.fromEntries(Object.entries(v).filter(([k, x]) => String(x) !== String(start[k as keyof typeof start]))));
    } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const flip = (m: number) => setMonths((all) => (all.includes(m) ? all.filter((x) => x !== m) : [...all, m].sort((a, b) => a - b)));
  const same = (n: string) => n.trim().toLowerCase(), taken = !!name.trim() && same(name) !== same(row?.name ?? "") && names.some((n) => same(n) === same(name));
  const known = places.filter((p) => p.toLowerCase() !== place.trim().toLowerCase()).slice(0, PLACES_SHOWN);

  return (
    <Dialog title={row ? "Edit chore" : "Add chore"} sub={sub} width={440} typed={[name, every, unit, last, date, place, notes, months, parts]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{row ? "Save changes" : "Add chore"}</BusyButton></>}>
      <form ref={box} class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <TypedBack kept={kept} />
        <Field label="What needs doing" value={name} error={nameError || undefined} hint={taken ? "You have a chore with this name already." : undefined} onInput={(v) => { setName(v); setNameError(""); }} placeholder="Change the water filter" autoFocus />
        <fieldset class="ch-field">
          <legend class="lbl">How often</legend>
          <div class="ch-every">
            <span aria-hidden="true">Every</span>
            <NumberField ariaLabel="Every how many" value={every} onInput={setEvery} min={1} max={365} steppers width={textPx(84)} invalid={!!error && every === null} describedBy="ch-says" />
            <Select ariaLabel="Days, weeks, months or years" value={unit} onChange={setUnit} width={textPx(112)}
              options={(["day", "week", "month", "year"] as const).map((u) => ({ value: u, label: every === 1 ? u : `${u}s` }))} />
          </div>
        </fieldset>
        {!row && <div class="ch-field">
          <span class="lbl" aria-hidden="true">Last done</span>
          <Segmented kind="choice" label="Last done" value={last} onChange={setLast} items={[{ value: "unknown", label: "I don't know" }, { value: "today", label: "Today" }, { value: "date", label: "Earlier" }]} />
          {last === "date" ? <DateField ariaLabel="The day it was last done" value={date} max={today} onInput={setDate} width={textPx(170)} />
            : <p class="hint">{last === "today" ? "The next date counts from today." : "It starts under Due, as not done yet."}</p>}
        </div>}
        <Disclosure key={String(kept.back)} title="More details" defaultOpen={!!(place || notes || months.length || parts)}>
          <div class="ch-form">
            <div class="ch-field">
              <Field label="Place or group" value={place} onInput={setPlace} placeholder="Kitchen" />
              {known.length > 0 && <ChipGroup label="Places you use">{known.map((p) => <Chip key={p} size="sm" onClick={() => setPlace(p)}>{p}</Chip>)}</ChipGroup>}
            </div>
            <TextArea label="Notes" value={notes} onInput={setNotes} rows={3} placeholder="Part number, how to do it" />
            {had !== undefined && <div class="ch-field">
              <TextArea label="Parts, one on each line" value={parts} onInput={setParts} rows={3} placeholder={"Wipe the counters\nMop the floor"} />
              <p class="hint">Each person ticks what they did. With the last part the chore is done.</p>
            </div>}
            <fieldset class="ch-field">
              <legend class="lbl">Only in these months</legend>
              <ChipGroup class="ch-months">{MONTHS.map((m, i) => <Chip key={m} size="sm" pressed={months.includes(i + 1)} label={m} onClick={() => flip(i + 1)}>{m.slice(0, 3)}</Chip>)}</ChipGroup>
              <p class="hint">Leave them all off for a chore you do all year.</p>
            </fieldset>
          </div>
        </Disclosure>
        <ErrorNote id="ch-says" error={error} />
      </form>
    </Dialog>
  );
}
