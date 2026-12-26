// Today's hours in clock order, the free time still ahead between them, and where now is.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { DryGhost, type DryMark } from "./BarDryRun";
import { categoryName, type Row } from "./core";
import type { Busy } from "./day/around";
import { EventRow, MoreEvents } from "./day/EventRow";
import { clockAt, DAY, freeWords, type Gap, minutesOf, rangeWords, timeline, type TimelineRow, toMinutes, type Work } from "./dayTime";
import { ProjectTag } from "./projects/parts";
import { ItemRow } from "./ItemRow";
import { clockWord } from "./planTimes";

/** An hour's status in plain words; an unknown one shows as it is. */
const HOUR_WORDS: Record<string, string> = { planned: "Planned", completed: "Closed" };

type Drawn = TimelineRow | { kind: "ghost" };
/** The rows with the dry run's ghost hour where it would go. */
function withGhost(rows: TimelineRow[], mark: DryMark | null): Drawn[] {
  if (!mark?.ghost) return rows;
  const time = toMinutes(mark.ghost.time) ?? DAY;
  const at = rows.findIndex(r => (r.kind === "hour" ? toMinutes(r.hour.startTime) ?? DAY : r.kind === "gap" ? r.gap.start : r.kind === "event" ? r.event.start : r.kind === "more" ? DAY + 1 : -1) > time);
  return at < 0 ? [...rows, { kind: "ghost" }] : [...rows.slice(0, at), { kind: "ghost" }, ...rows.slice(at)];
}

export function Timeline({ hours, workingOn, today, now, work, dryMark, events, onEvent, placed, actions, edit, onPlanAt }: {
  hours: Row[]; /** The hour being worked on, by its id. */ workingOn?: string; today: string; now: Date; /** The hours worked today. */ work: Work; dryMark: DryMark | null;
  /** The day's events, and what a press on one does. */
  events: readonly Busy[]; onEvent: () => void;
  /** Where an hour stands on the schedule, in a few words; "" for nowhere. */
  placed: (hour: Row) => string;
  /** The buttons of an hour. */
  actions: (hour: Row) => ComponentChildren;
  /** The hour as a form, while it is being changed. */
  edit: (hour: Row) => ComponentChildren;
  onPlanAt: (gap: Gap) => void;
}) {
  const [all, setAll] = useState(false);
  return <>{withGhost(timeline(hours, today, minutesOf(now), events, all, work), dryMark).map(r => {
    if (r.kind === "ghost") return dryMark?.ghost && <DryGhost key="dry-ghost" ghost={dryMark.ghost}/>;
    if (r.kind === "now") return <p key="now" class="now-line"><span>Now, {clockAt(minutesOf(now))}</span></p>;
    if (r.kind === "gap") return <button key={`gap-${r.gap.start}`} type="button" class="free-gap" onClick={() => onPlanAt(r.gap)}>
      <span>{rangeWords(r.gap)} · {freeWords(r.gap)}</span><span class="free-gap-do"><Icon name="plus" size={12}/>Plan here</span>
    </button>;
    if (r.kind === "event") return <EventRow key={`event-${r.event.start}-${r.event.end}-${r.event.title}`} event={r.event} over={r.over} onOpen={onEvent}/>;
    if (r.kind === "more") return <MoreEvents key="more" count={r.count} open={all} onToggle={() => setAll(!all)}/>;
    const h = r.hour, on = placed(h), form = edit(h);
    return <ItemRow key={h.id} editing={!!form} state={String(h.status)} data-row={String(h.id)} data-flip-key={String(h.id)} class={`cap-row${h.status === "completed" ? " is-done" : ""}${dryMark?.id === h.id ? " dry-mark" : ""}`}>{form || <>
      <div class="row-main"><strong><span class="time">{clockWord(h.startTime)}</span> · {String(h.intention)}</strong>{r.now && <span class="badge-new">Now</span>}
        <p>{h.id === workingOn ? "Working on it now" : HOUR_WORDS[String(h.status)] ?? String(h.status)} · {categoryName(h.category)}{on && ` · ${on}`}{h.status === "completed" && typeof h.score === "number" && typeof h.focus === "number" ? ` · Value ${h.score} of 5, focus ${h.focus} of 5` : ""}<ProjectTag row={h}/></p></div>
      <div class="row-acts">{actions(h)}</div>
    </>}</ItemRow>;
  })}</>;
}
