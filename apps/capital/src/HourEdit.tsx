import { DateField, TimeField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Row } from "./core";
import { hourAt } from "./dayTime";
import { TakenNote } from "./TakenNote";

export interface HourPatch { intention: string; date: string; startTime: string }

/** One planned hour as a small form in its own place in the list: what it is for, and when. Enter saves and Escape leaves it as it was. */
export function HourEdit({ hour, hours, onSave, onCancel }: { hour: Row; hours: Row[]; onSave: (patch: HourPatch) => void; onCancel: () => void }) {
  const [intention, setIntention] = useState(String(hour.intention ?? ""));
  const [date, setDate] = useState(String(hour.date ?? "")), [time, setTime] = useState(String(hour.startTime ?? ""));
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  const moved = date !== hour.date || time !== hour.startTime;
  return <form aria-label={`Edit ${String(hour.intention)}`} onSubmit={e => { e.preventDefault(); onSave({ intention: intention.trim(), date, startTime: time }); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <label>What will you do?<input ref={box} required pattern=".*\S.*" value={intention} onInput={e => setIntention(e.currentTarget.value)}/></label>
    <DateField label="Date" required value={date} onInput={setDate}/>
    <TimeField label="Start time" required value={time} onInput={setTime}/>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
    <TakenNote hour={moved ? hourAt(hours, date, time, hour.id) : null}/>
  </form>;
}
