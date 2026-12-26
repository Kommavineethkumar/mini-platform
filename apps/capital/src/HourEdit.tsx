import { DateField, TimeField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Row } from "./core";
import { hourAt } from "./dayTime";
import { TakenNote } from "./TakenNote";

/** Only what was changed in the form. */
export interface HourPatch { intention?: string; date?: string; startTime?: string }

/** One planned hour as a small form in its own place in the list: what it is for, and when. Enter saves and Escape leaves it as it was. */
export function HourEdit({ hour, hours, onSave, onCancel }: { hour: Row; hours: Row[]; onSave: (patch: HourPatch) => void; onCancel: () => void }) {
  const [intention, setIntention] = useState(String(hour.intention ?? ""));
  const [date, setDate] = useState(String(hour.date ?? "")), [time, setTime] = useState(String(hour.startTime ?? ""));
  // The list can be read again while this is open, so what was changed is told from the hour as it was opened.
  const [asOpened] = useState(hour), box = useRef<HTMLInputElement>(null);
  const submit = () => {
    const now = { intention: intention.trim(), date, startTime: time };
    onSave(Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (asOpened[k] ?? ""))));
  };
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  const moved = date !== hour.date || time !== hour.startTime;
  return <form aria-label={`Edit ${String(hour.intention)}`} onSubmit={e => { e.preventDefault(); submit(); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <label>Intention<input ref={box} required pattern=".*\S.*" value={intention} onInput={e => setIntention(e.currentTarget.value)}/></label>
    <DateField label="Date" required value={date} onInput={setDate}/>
    <TimeField label="Start time" required value={time} onInput={setTime}/>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
    <TakenNote hour={moved ? hourAt(hours, date, time, hour.id) : null}/>
  </form>;
}
