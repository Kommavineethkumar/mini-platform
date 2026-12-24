// Today in clock order: the hours, the free time still ahead between them, and where now is.
import { Checkbox, Icon, TimeField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Act } from "./actions";
import { DryGhost, type DryMark } from "./BarDryRun";
import type { Row } from "./core";
import { clock, clockOf, clockRange, DAY, freeWords, type Gap, hourAt, minutesOf, timeline, type TimelineRow, toMinutes } from "./dayTime";
import { focusSoon } from "./focusSoon";
import { type MoreItem, MoreMenu } from "./MoreMenu";
import { TakenNote } from "./TakenNote";
import { TodaySoFar } from "./TodayGlance";
import { hourStart } from "./todayGlanceModel";
import "./timeline.css";
import { useStartFocus } from "./useStartFocus";

/** An hour's status in plain words; an unknown one shows as it is. */
const HOUR_WORDS: Record<string, string> = { planned: "Planned", completed: "Completed" };
const nameOf = (hour: Row) => String(hour.intention);
const rowOf = (id: string) => document.querySelector<HTMLElement>(`article[data-hour="${CSS.escape(id)}"]`);

type Drawn = TimelineRow | { kind: "ghost" };
/** The rows with the dry run's ghost hour where it would go. */
function withGhost(rows: TimelineRow[], mark: DryMark | null): Drawn[] {
  if (!mark?.ghost) return rows;
  const time = toMinutes(mark.ghost.time) ?? DAY;
  const at = rows.findIndex(r => (r.kind === "hour" ? toMinutes(r.hour.startTime) ?? DAY : r.kind === "gap" ? r.gap.start : -1) > time);
  return at < 0 ? [...rows, { kind: "ghost" }] : [...rows.slice(0, at), { kind: "ghost" }, ...rows.slice(at)];
}

export function Timeline({ hours, today, now, act, dryMark, onCloseOut, onDeleted, onPlanAt, editing, setEditing, quiet }: {
  hours: Row[]; today: string; now: Date; act: Act; dryMark: DryMark | null; onCloseOut: (id: string) => void; onDeleted: (id: string) => void; onPlanAt: (gap: Gap) => void;
  editing: Editing | null; setEditing: (editing: Editing | null) => void;
  /** The close-out form has the main button now. */
  quiet: boolean;
}) {
  const [reminders, setReminders] = useState(false);
  const focus = useStartFocus();
  const count = hours.filter(h => h.date === today).length;
  const ended = reminders && hours.some(h => { const start = h.status === "planned" ? hourStart(h) : null; return start !== null && now.getTime() >= start + 3600000; });
  // One notice at a time: the Focus result when there is one, else the close-out reminder.
  const notice = focus.message || (ended ? "An hour has ended. When you’re ready, take a moment to close it out." : "");
  const plannedToday = hours.some(h => h.date === today && h.status === "planned");
  const list = useRef<HTMLElement>(null);
  const remove = async (hour: Row) => {
    const rows = () => [...list.current?.querySelectorAll<HTMLElement>("article[data-hour]") ?? []];
    const at = rows().findIndex(r => r.dataset.hour === hour.id);
    if (!await act("hour.delete", { id: hour.id }, `“${nameOf(hour)}” deleted.`)) return;
    onDeleted(hour.id);
    // The row went: on to the one that took its place, else to the form.
    focusSoon(() => { const left = rows(); return left[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>("button") ?? document.getElementById("intention"); });
  };
  const doneEditing = (id: string) => { setEditing(null); focusSoon(() => rowOf(id)?.querySelector<HTMLElement>(".ib")); };
  return <section ref={list} class="timeline">
    <h2>Timeline{count > 0 && <span class="timeline-count" aria-label={`${count} planned today`}>{count}</span>}</h2>
    <TodaySoFar hours={hours}/>
    {(reminders || plannedToday) && <Checkbox checked={reminders} onChange={setReminders} label="Gentle close-out reminders"/>}
    <p role="status" class={notice ? undefined : "sr-only"}>{notice}</p>
    {count === 0 && !dryMark?.ghost && <p class="quiet">Nothing planned for today yet.</p>}
    {withGhost(timeline(hours, today, minutesOf(now)), dryMark).map(r => {
      if (r.kind === "ghost") return dryMark?.ghost && <DryGhost key="dry-ghost" ghost={dryMark.ghost}/>;
      if (r.kind === "now") return <p key="now" class="tl-now-line"><span>Now, {clock(minutesOf(now))}</span></p>;
      if (r.kind === "gap") return <button key={`gap-${r.gap.start}`} type="button" class="tl-gap" onClick={() => onPlanAt(r.gap)}>
        <span>{freeWords(r.gap)}, {clockRange(r.gap.start, r.gap.end)}</span><span class="tl-gap-do"><Icon name="plus" size={12}/>Plan here</span>
      </button>;
      const h = r.hour;
      return editing?.id === h.id
        ? <EditHour key={h.id} hour={h} hours={hours} at={editing.at} act={act} quiet={quiet} onDone={() => doneEditing(h.id)}/>
        : <HourRow key={h.id} hour={h} now={r.now} marked={dryMark?.id === h.id} starting={focus.starting} onCloseOut={() => onCloseOut(h.id)} onFocus={() => void focus.start(h)} onEdit={at => setEditing({ id: h.id, at })} onDelete={() => void remove(h)}/>;
    })}
  </section>;
}

export interface Editing { id: string; at: "intention" | "time" }

function HourRow({ hour, now, marked, starting, onCloseOut, onFocus, onEdit, onDelete }: {
  hour: Row; now: boolean; marked: boolean; starting: boolean; onCloseOut: () => void; onFocus: () => void; onEdit: (at: Editing["at"]) => void; onDelete: () => void;
}) {
  const closed = hour.status === "completed";
  const items: MoreItem[] = [
    ...(closed ? [] : [{ label: "Start Focus timer", onSelect: onFocus, disabled: starting }]),
    { label: "Move to another time", onSelect: () => onEdit("time") },
    { label: "Edit intention", onSelect: () => onEdit("intention") },
    { label: "Delete hour", onSelect: onDelete, danger: true },
  ];
  // Told apart by shape as well as words: a tick for closed, a filled dot for now, an open ring for planned.
  return <article data-hour={hour.id} class={`tl-row${closed ? " tl-closed" : now ? " tl-now" : ""}${marked ? " dry-mark" : ""}`}>
    <span class="time">{clockOf(hour.startTime)}</span>
    <span class="tl-mark" aria-hidden="true">{closed && <Icon name="check" size={11}/>}</span>
    <div class="tl-body">
      <strong>{nameOf(hour)}</strong>{now && <span class="badge-new">Now</span>}
      <p>{HOUR_WORDS[String(hour.status)] ?? String(hour.status)} · {String(hour.category)}</p>
    </div>
    <div class="tl-acts">
      {!closed && <button type="button" aria-label={`Close out ${nameOf(hour)}`} data-close-out="" onClick={onCloseOut}>Close out</button>}
      <MoreMenu label={`More for ${nameOf(hour)}`} items={items}/>
    </div>
  </article>;
}

/** The row while it is being changed: what the hour is for, and when. Escape leaves it as it was. */
function EditHour({ hour, hours, at, act, quiet, onDone }: { hour: Row; hours: Row[]; at: Editing["at"]; act: Act; quiet: boolean; onDone: () => void }) {
  const [intention, setIntention] = useState(nameOf(hour)), [time, setTime] = useState(String(hour.startTime ?? ""));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // After the menu it was opened from has given focus back.
    const id = requestAnimationFrame(() => {
      const field = form.current?.querySelector<HTMLInputElement>(at === "time" ? "input[type=time]" : "input:not([type=time])");
      field?.focus();
      if (at === "intention") field?.select();
    });
    return () => cancelAnimationFrame(id);
  }, [at]);
  const date = String(hour.date), named = intention.trim();
  const moved = time !== hour.startTime, renamed = named !== hour.intention;
  const save = async () => {
    if (!moved && !renamed) { onDone(); return; }
    const words = moved ? `“${named}” moved to ${clockOf(time)}.` : `Renamed to “${named}”.`;
    if (await act("hour.update", { id: hour.id, ...(renamed ? { intention: named } : {}), ...(moved ? { date, startTime: time } : {}) }, words)) onDone();
  };
  return <article data-hour={hour.id} class="tl-editing">
    <form ref={form} class="plan-form" aria-label={`Change ${nameOf(hour)}`} onSubmit={e => { e.preventDefault(); void save(); }} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); onDone(); } }}>
      <label class="plan-what">Intention<input required pattern=".*\S.*" value={intention} onInput={e => setIntention(e.currentTarget.value)}/></label>
      <TimeField label="Start time" required value={time} onInput={setTime}/>
      <div class="actions"><button type="submit" class={quiet ? undefined : "primary"}>Save</button><button type="button" onClick={onDone}>Cancel</button></div>
    </form>
    <TakenNote id={`taken-${hour.id}`} hour={moved ? hourAt(hours, date, time, hour.id) : null}/>
  </article>;
}
