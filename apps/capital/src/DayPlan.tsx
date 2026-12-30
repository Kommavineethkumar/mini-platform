import { useState } from "preact/hooks";
import { Button, Checkbox, TimeField } from "@mini/kit";
import { DAY_ROWS, type DayHour, type DayRow, dayHours, dayStart, rowTimes } from "./dayHours";
import { focusSoon } from "./focusSoon";
import { clockWord, dayInWords, dayWord } from "./planTimes";
import { dayOf } from "./todayGlanceModel";
import "./day-plan.css";

/** The other way to begin: a whole day as a short timeline to tick and reword, added with one press (and one Undo). */
export function DayPlan({ rows, setRows, onAdd, onOne }: { rows: readonly DayRow[]; setRows: (rows: DayRow[]) => void; onAdd: (hours: DayHour[]) => Promise<boolean>; /** Back to the form for one hour. */ onOne: () => void }) {
  // The time moves on by itself until one is picked, which is for the day that was on show; that day is not kept once it is over.
  const [picked, setPicked] = useState<{ date: string; start: string } | null>(null), next = dayStart(new Date());
  const [busy, setBusy] = useState(false);
  const day = dayOf(new Date()), { date, start } = picked && picked.date >= day ? picked : next, times = rowTimes(rows, start), hours = dayHours(rows, start, date);
  const change = (id: string, part: Partial<DayRow>) => setRows(rows.map(r => (r.id === id ? { ...r, ...part } : r)));
  const add = async () => {
    if (busy || !hours.length) return;
    setBusy(true);
    if (await onAdd(hours)) focusSoon(() => document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention"));
    else setBusy(false);
  };
  return <section data-flip-key="day-plan" class="day-plan"><div class="card-head"><h2>{date === day ? "Plan the whole day" : `Plan the whole of ${dayInWords(date, day)}`}</h2><Button size="sm" onClick={onOne}>Plan one hour</Button></div>
    <p class="quiet">Tick the hours you want and change the words. Nothing is planned until you add them.</p>
    <form onSubmit={e => { e.preventDefault(); void add(); }}>
      <ol aria-label={`${dayWord(date, day)}, as it will be`}>
        {rows.map((r, i) => <li key={r.id} class={times[i] ? undefined : "off"}>
          <Checkbox checked={r.on} onChange={on => change(r.id, { on })}
            label={<><span class="time">{times[i] ? clockWord(times[i]) : (r.on && r.text.trim() ? "No room" : "Not planned")}</span><span class="sr-only">{r.text}</span></>}/>
          <input value={r.text} aria-label={`Hour ${i + 1}`} placeholder="What will you do?" maxLength={200} onInput={e => change(r.id, { text: e.currentTarget.value, on: r.on || !r.text })}/>
        </li>)}
      </ol>
      <div class="day-plan-foot">
        <TimeField label={`Start ${dayInWords(date, day)} at`} required value={start} onInput={at => setPicked({ date, start: at })}/>
        <button type="submit" class="primary" disabled={busy || !hours.length}>{hours.length === 1 ? "Add 1 hour" : hours.length ? `Add ${hours.length} hours` : "Add hours"}</button>
      </div>
    </form>
  </section>;
}

/** The rows as the person left them, kept while Capital is open: an Undo brings the same list back. */
export const useDayRows = () => useState<DayRow[]>(() => DAY_ROWS.map(r => ({ ...r })));
