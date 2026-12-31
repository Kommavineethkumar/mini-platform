// Adding a chore, and changing one. The optional fields wait under "More details", open when one of them is filled in.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, LinkButton, NumberField, Segmented, Select, TextArea, textPx } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import { type ChoreFields, type ChoreRow, nextDue, rhythmWords } from "./core";
import { addDays, dateText, MONTHS, type Unit, weekdayDate } from "./days";
import { daysOf, firstOn, readDayWords } from "./fixed";
import { onEnter } from "./parts";
import { saidIn } from "./typed";
import { explain } from "./useChores";

export interface FormValues { name: string; rhythm: string; place: string; notes: string; months: number[]; lastDone?: string; /** One on each line; only for a shared chore. */ parts?: string }
type Last = "unknown" | "today" | "date";
const PLACES_SHOWN = 6;
/** What a new chore begins with: the words that were looked for and not found, and the place that is on show. */
export interface StartsWith { name?: string; place?: string }

export function ChoreForm({ form, row, start: given, sub, parts: had, places, names = [], today, onSave, onClose }: { /** Which form it is, for what was typed in it when Mini closes (kit keptForm). */ form?: string; row?: ChoreRow; start?: StartsWith; /** Who sees it, for a shared one. */ sub?: string; /** Its parts, or "" for none yet. Absent: a chore of one's own, which has none. */ parts?: string; places: readonly string[]; /** The chores there are, so a name used twice is said while it is typed. */ names?: readonly string[]; today: string; /** `changed`: only what the person changed, for a chore that others change too. */ onSave: (v: FormValues, changed: ChoreFields & { parts?: string }, /** The form stays open for the next one. */ again?: boolean) => Promise<void>; onClose: () => void }) {
  const from: Partial<ChoreRow> & { name: string; every: number; unit: Unit } = row ?? { name: given?.name ?? "", every: 1, unit: "month", ...(given?.place ? { place: given.place } : {}) };
  const [name, setName] = useState(from.name);
  const [every, setEvery] = useState<number | null>(from.every);
  const [unit, setUnit] = useState<Unit>(from.unit);
  /** The day it keeps, in the words of fixed.ts; "" for none. */
  const [onDay, setOnDay] = useState(from.onDay ?? "");
  const [last, setLast] = useState<Last>("unknown");
  const [date, setDate] = useState(addDays(today, -7));
  const [place, setPlace] = useState(from.place ?? "");
  const [notes, setNotes] = useState(from.notes ?? "");
  const [months, setMonths] = useState<number[]>(from.months ?? []);
  const [parts, setParts] = useState(had ?? "");
  const [day] = useState(today);
  /** How often was chosen in its own boxes: words in the name change it no more. */
  const touched = useRef(false);
  /** "Water the plants every 3 days, last done Monday" fills in the rest of the form while it is typed. */
  const said = row ? null : saidIn(name, today);
  const [plain, setPlain] = useState(false);
  const reads = plain ? null : said, called = reads?.name ?? name;
  function typeName(v: string) {
    setName(v); setNameError(""); setAdded("");
    if (row || plain) return;
    const next = saidIn(v, today), was = said;
    if (!touched.current && (next?.every || was?.every)) { setEvery(next?.every ?? from.every); setUnit(next?.unit ?? from.unit); setOnDay(next?.onDay ?? ""); }
    if (next?.lastDone) { setLast("date"); setDate(next.lastDone); } else if (was?.lastDone && last === "date" && date === was.lastDone) setLast("unknown");
  }
  const kept = useKeptForm(mini, form, name.trim(), { name, every, unit, onDay, last, date, place, notes, months, parts, day }, (v) => {
    // "Today" was the day it was typed on, which can be a while ago.
    const then = v.last === "today" && v.day !== day;
    touched.current = true;
    setName(v.name); setEvery(v.every); setUnit(v.unit); setOnDay(v.onDay ?? ""); setLast(then ? "date" : v.last); setDate(then ? v.day : v.date); setPlace(v.place); setNotes(v.notes); setMonths(v.months); setParts(v.parts);
  }, row ? {} : { name: "", place: "" }, ["date", "day"]);
  const rhythm = `${every} ${unit}${onDay ? ` on ${onDay}` : ""}`;
  const [start] = useState({ name, rhythm, place, notes, months, parts });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [nameError, setNameError] = useState("");
  /** The one just added, while the form is open for the next. */
  const [added, setAdded] = useState("");
  const box = useRef<HTMLFormElement>(null);

  async function save(again = false) {
    if (busy) return;
    if (!name.trim()) { setNameError("Give the chore a name, like “Change the water filter”."); box.current?.querySelector("input")?.focus(); return; }
    if (every === null) { setError("Say how often, as a number of days, weeks, months or years."); box.current?.querySelector<HTMLElement>(".ch-every input")?.focus(); return; }
    setBusy(true); setError("");
    try {
      const v = { name: called, rhythm, place, notes, months, ...(had === undefined ? {} : { parts }) };
      await onSave({ ...v, ...(row ? {} : { lastDone: last === "date" ? date : last }) }, Object.fromEntries(Object.entries(v).filter(([k, x]) => String(x) !== String(start[k as keyof typeof start]))), again);
      if (!again) return;
      // The next one is often in the same place, so that stays.
      touched.current = false;
      setPlain(false); setName(""); setEvery(1); setUnit("month"); setOnDay(""); setLast("unknown"); setDate(addDays(today, -7)); setNotes(""); setMonths([]); setParts(had ?? "");
      setAdded(called.trim()); setBusy(false);
      box.current?.querySelector("input")?.focus();
    } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const typed = [name, every, unit, onDay, last, date, place, notes, months, parts], [opened] = useState(typed);
  const flip = (m: number) => setMonths((all) => (all.includes(m) ? all.filter((x) => x !== m) : [...all, m].sort((a, b) => a - b)));
  const days = daysOf(unit), keeps = onDay ? readDayWords(onDay, unit) ?? undefined : undefined;
  const first = keeps && every && last !== "date" ? nextDue({ v: 1, id: "", name: "", every, unit, fixed: { ...keeps, from: firstOn(keeps, today) }, ...(months.length ? { months } : {}), log: last === "today" ? [today] : [], logNotes: {} }, today) : null;
  const same = (n: string) => n.trim().toLowerCase(), taken = !!called.trim() && same(called) !== same(row?.name ?? "") && names.some((n) => same(n) === same(called));
  const hint = taken ? "You have a chore with this name already."
    : reads ? <>{`It is added as “${reads.name}”${reads.every && reads.unit && reads.every === every && reads.unit === unit && (reads.onDay ?? "") === onDay ? `, ${rhythmWords({ every: reads.every, unit: reads.unit, fixed: keeps })}` : ""}${reads.lastDone && last === "date" && date === reads.lastDone ? `, last done ${dateText(reads.lastDone, today)}` : ""}. `}<LinkButton size="inline" onClick={() => setPlain(true)}>Keep all of it as the name</LinkButton></> : undefined;
  const known = places.filter((p) => p.toLowerCase() !== place.trim().toLowerCase()).slice(0, PLACES_SHOWN);

  return (
    <Dialog title={row ? "Edit chore" : "Add chore"} sub={sub} width={440} typed={added && !name.trim() && !notes.trim() && last === "unknown" ? opened : typed} onClose={onClose}
      footer={<><Button onClick={onClose}>{added ? "Close" : "Cancel"}</Button>{!row && <Button disabled={busy} onClick={() => void save(true)}>Add and start another</Button>}<BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{row ? "Save changes" : "Add chore"}</BusyButton></>}>
      <form ref={box} class="ch-form" onSubmit={(e) => e.preventDefault()} onKeyDown={onEnter(() => void save())}>
        <TypedBack kept={kept} />
        <Field label="What needs doing" value={name} error={nameError || undefined} hint={hint} onInput={typeName} placeholder="Change the water filter" autoFocus />
        {!row && <p class={added ? "hint" : "sr-only"} role="status">{added ? `Added: ${added}` : ""}</p>}
        <fieldset class="ch-field">
          <legend class="lbl">How often</legend>
          <div class="ch-every">
            <span aria-hidden="true">Every</span>
            <NumberField ariaLabel="Every how many" value={every} onInput={(v) => { touched.current = true; setEvery(v); }} min={1} max={365} steppers width={textPx(84)} invalid={!!error && every === null} describedBy="ch-says" />
            <Select ariaLabel="Days, weeks, months or years" value={unit} onChange={(v) => { touched.current = true; setUnit(v); setOnDay(""); }} width={textPx(112)}
              options={(["day", "week", "month", "year"] as const).map((u) => ({ value: u, label: every === 1 ? u : `${u}s` }))} />
            {days.length > 0 && <span class="ch-on"><span aria-hidden="true">on</span><Select ariaLabel={unit === "week" ? "Which day of the week" : "Which day of the month"} value={onDay} onChange={(v) => { touched.current = true; setOnDay(v); }} width={textPx(136)}
              options={[{ value: "", label: "any day" }, ...days.map((d) => ({ value: d, label: d }))]} /></span>}
          </div>
        </fieldset>
        {!row && <div class="ch-field">
          <span class="lbl" aria-hidden="true">Last done</span>
          <Segmented kind="choice" label="Last done" value={last} onChange={setLast} items={[{ value: "unknown", label: "I don't know" }, { value: "today", label: "Today" }, { value: "date", label: "Earlier" }]} />
          {last === "date" ? <DateField ariaLabel="The day it was last done" value={date} max={today} onInput={setDate} width={textPx(170)} />
            : <p class="hint">{first ? `It is due next on ${weekdayDate(first)}.` : last === "today" ? "The next date counts from today." : "It starts under Due, as not done yet."}</p>}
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
