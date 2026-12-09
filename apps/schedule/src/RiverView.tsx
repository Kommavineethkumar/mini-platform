// The day as a river (Labs, Schedule's `labsRiver`): one day as a vertical river. Events are stones, free time is open
// water labelled in plain words, overlaps narrow the river and say so, and "now" drifts down it. A Team board task can be
// dragged into open water, or picked and placed with "Plan here" from the keyboard, to plan it as an Only me block.
// The river never moves, resizes or deletes an event: a stone opens the same dialog as everywhere else in Schedule.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { KIND_ICON, KIND_LABEL, atMinute, clock, dayFromKey, layoutDay, rangeLabel, startOfDay, statusOf, type Occurrence } from "./model";
import {
  aheadOf, freeLabel, narrowLabel, nowOnDay, planSpan, plannedFor, reachesOf, riverWindow, stonesOf,
  type Reach, type RiverTask, type Stretch,
} from "./river";

/** Pixels per minute: an hour is 72px, so a quarter-hour block still has room for a line of text. */
export const RIVER_PX = 1.2;
/** Below this height a pool's words do not fit; they stay in its name and in the list beside the river. */
const LABEL_PX = 20;

export interface PlannedNote { title: string; when: string }

export interface RiverProps {
  /** Start of the day shown. */
  day: number;
  /** The occurrences that fall on the day. */
  entries: Occurrence[];
  tasks: RiverTask[];
  /** Why there are no tasks to offer, in words; null when the list is simply what it is. */
  tasksNote: string | null;
  now: number;
  hour12: boolean;
  /** Null when a task can be planned; otherwise why not, in words. */
  cannotPlan: string | null;
  /** Whether a planned block goes to the Only me room. False on a local schedule, which has none: there the block is an ordinary event. */
  onlyMe: boolean;
  /** The block just planned, with an undo, until it is undone or dismissed. */
  planned: PlannedNote | null;
  onOpen: (o: Occurrence) => void;
  onOpenTask: (t: RiverTask) => void;
  onPlan: (task: RiverTask, span: Reach) => void;
  undoPending?: boolean;
  onUndo: () => void;
  onDismissPlanned: () => void;
}

const y = (minute: number, win: Reach) => (minute - win.from) * RIVER_PX;
const dueFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

function dueWords(t: RiverTask): string {
  if (t.when === "due") return "Due this day";
  const at = dayFromKey(t.due);
  const said = at === null ? t.due : dueFmt.format(at);
  return t.when === "overdue" ? `Overdue since ${said}` : `Due ${said}`;
}

export function River({ day, entries, tasks, tasksNote, now, hour12, cannotPlan, onlyMe, planned, onOpen, onOpenTask, onPlan, undoPending, onUndo, onDismissPlanned }: RiverProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const nowMinute = nowOnDay(day, now);
  const isToday = day === startOfDay(now);

  const stones = useMemo(() => stonesOf(entries, day), [entries, day]);
  const win = useMemo(() => riverWindow(stones, nowMinute), [stones, nowMinute]);
  const { open, narrows } = useMemo(() => reachesOf(stones, win), [stones, win]);
  // Lanes side by side where events overlap, as in the day view; the occurrence rides along to be opened.
  const blocks = useMemo(() => layoutDay(entries.map((o) => ({ id: o.id, value: { start: o.value.start, end: o.value.end, occ: o } })), day, 15), [entries, day]);
  const height = (win.to - win.from) * RIVER_PX;
  const hours = useMemo(() => {
    const out: number[] = [];
    for (let m = win.from; m <= win.to; m += 60) out.push(m);
    return out;
  }, [win]);
  const ahead = open.filter((s) => freeLabel(s, nowMinute) !== null);
  const pickedTask = tasks.find((t) => t.id === picked) ?? null;
  const canPlan = cannotPlan === null;

  // A task that left the list cannot stay picked.
  useEffect(() => { if (picked && !tasks.some((t) => t.id === picked)) setPicked(null); }, [tasks, picked]);

  // Open on now when today is showing (with an hour above it), otherwise at the top of the river.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = isToday && nowMinute !== null ? Math.max(0, y(nowMinute, win) - 60 * RIVER_PX) : 0;
    // Only when the day changes: following now every 30 seconds would pull the river out from under the person.
  }, [day]);

  const plan = (task: RiverTask, s: Stretch, minute: number) => {
    if (!canPlan) return;
    const span = planSpan(s, minute, nowMinute);
    if (!span) return;
    setPicked(null);
    onPlan(task, span);
  };

  const dropOn = (e: DragEvent, s: Stretch) => {
    e.preventDefault();
    setOver(null);
    const id = dragging ?? e.dataTransfer?.getData("text/plain") ?? null;
    setDragging(null);
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    plan(task, s, s.from + Math.max(0, e.clientY - box.top) / RIVER_PX);
  };

  return (
    <section class="river-view" aria-label="The day as a river">
      <aside class="river-side">
        <h2>Tasks to plan</h2>
        <p class="river-hint">
          {canPlan
            ? `Drag a task into open water, or pick it and choose Plan here. It becomes ${onlyMe ? "an Only me block" : "a block on this schedule, which stays"} on this device; nobody is invited or told.`
            : cannotPlan}
        </p>
        {tasks.length === 0
          ? <p class="river-empty">{tasksNote ?? "No Team board tasks are due this week."}</p>
          : (
            <ul class="river-tasks">
              {tasks.map((t) => {
                const done = plannedFor(t, entries);
                return (
                  <li key={t.id} class={`river-task ${t.when}`}>
                    <button
                      type="button"
                      class="river-task-pick"
                      draggable={canPlan}
                      aria-pressed={picked === t.id}
                      disabled={!canPlan}
                      onClick={() => setPicked(picked === t.id ? null : t.id)}
                      onDragStart={(e) => { setDragging(t.id); setPicked(null); e.dataTransfer?.setData("text/plain", t.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"; }}
                      onDragEnd={() => { setDragging(null); setOver(null); }}
                    >
                      <Icon name="kanban" size={12} />
                      <span class="t">{t.title}</span>
                      <span class="river-due">{done ? `Planned ${rangeLabel(done.value.start, done.value.end, hour12)}` : dueWords(t)}</span>
                    </button>
                    <button type="button" class="river-task-open" title="Open in Team board" aria-label={`Open ${t.title} in Team board`} onClick={() => onOpenTask(t)}>
                      <Icon name="popout" size={12} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        <h2>Free {isToday ? "today" : "this day"}</h2>
        {ahead.length === 0
          ? <p class="river-empty">{nowMinute === 1440 ? "This day has passed." : "No open water is left on this day."}</p>
          : (
            <ul class="river-free">
              {ahead.map((s) => {
                const a = aheadOf(s, nowMinute)!;
                return <li key={s.from}><span class="river-free-say">{freeLabel(s, nowMinute)}</span><span class="river-free-when">{rangeLabel(atMinute(day, a.from), atMinute(day, a.to), hour12)}</span></li>;
              })}
            </ul>
          )}
        {narrows.length > 0 && (
          <>
            <h2>Overlaps</h2>
            <ul class="river-free river-overlaps">
              {narrows.map((n) => <li key={n.from}><span class="river-free-say">{narrowLabel(n)}</span><span class="river-free-when">{rangeLabel(atMinute(day, n.from), atMinute(day, n.to), hour12)}</span></li>)}
            </ul>
          </>
        )}
      </aside>

      <div class="river-scroll" ref={scroller}>
        <div class="river-body" style={{ height: `${height}px` }}>
          <div class="river-gutter" aria-hidden="true">
            {hours.map((m) => <span key={m} class="hour" style={{ top: `${y(m, win)}px` }}>{clock(atMinute(day, m), hour12)}</span>)}
          </div>
          <div class={`river-channel${dragging ? " dragging" : ""}`}>
            <div class="river-water" aria-hidden="true" />
            {open.map((s) => {
              const label = freeLabel(s, nowMinute);
              const a = aheadOf(s, nowMinute);
              const top = y(s.from, win), h = (s.to - s.from) * RIVER_PX;
              const can = canPlan && a !== null && planSpan(s, s.from, nowMinute) !== null;
              const when = a ? rangeLabel(atMinute(day, a.from), atMinute(day, a.to), hour12) : "";
              return (
                <div
                  key={s.from}
                  class={`river-pool${label ? "" : " past"}${over === s.from ? " over" : ""}`}
                  style={{ top: `${top}px`, height: `${h}px` }}
                  role="group"
                  aria-label={label ? `${label}, ${when}` : "Open water that has passed"}
                  onDragOver={can ? (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(s.from); } : undefined}
                  onDragLeave={can ? () => setOver((o) => (o === s.from ? null : o)) : undefined}
                  onDrop={can ? (e) => dropOn(e, s) : undefined}
                >
                  {label && h >= LABEL_PX && <span class="river-pool-say" aria-hidden="true">{label}</span>}
                  {pickedTask && can && (
                    <button type="button" class="river-plan-here" onClick={() => plan(pickedTask, s, s.from)}>
                      Plan here
                      <span class="sr-only"> : {pickedTask.title}, {when}</span>
                    </button>
                  )}
                </div>
              );
            })}
            {narrows.map((n) => (
              <div key={`n${n.from}`} class="river-narrow" style={{ top: `${y(n.from, win)}px`, height: `${(n.to - n.from) * RIVER_PX}px` }} role="note" aria-label={narrowLabel(n)}>
                <span class="bank l" aria-hidden="true" />
                <span class="bank r" aria-hidden="true" />
              </div>
            ))}
            <div class="river-stones">
              {blocks.map((b) => {
                if (b.to <= win.from || b.from >= win.to) return null;
                const o = b.value.occ;
                const v = o.value;
                const status = statusOf(v, now);
                const from = Math.max(b.from, win.from), to = Math.min(b.to, win.to);
                const others = v.attendees.filter((p) => p.id !== v.host.id).length;
                return (
                  <button
                    key={b.id}
                    type="button"
                    class={`river-stone ${v.kind} ${status}${(to - from) * RIVER_PX < 34 ? " xs" : ""}`}
                    style={{ top: `${y(from, win)}px`, height: `${Math.max(14, (to - from) * RIVER_PX)}px`, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` }}
                    title={`${v.title}, ${rangeLabel(v.start, v.end, hour12)}`}
                    onClick={() => onOpen(o)}
                  >
                    <span class="river-stone-title"><Icon name={o.private ? "lock" : KIND_ICON[v.kind]} size={11} /><span class="t">{v.title}</span></span>
                    <span class="river-stone-when">{rangeLabel(v.start, v.end, hour12)} · {o.private ? "Only me" : KIND_LABEL[v.kind]}{others ? ` · ${others + 1} people` : ""}</span>
                  </button>
                );
              })}
            </div>
            {narrows.map((n) => (
              <span key={`l${n.from}`} class="river-narrow-say" style={{ top: `${y(n.from, win)}px` }} aria-hidden="true">{narrowLabel(n)}</span>
            ))}
            {nowMinute !== null && nowMinute < 1440 && (
              <div class="river-now" style={{ top: `${y(nowMinute, win)}px` }} role="img" aria-label={`Now, ${clock(now, hour12)}`}>
                <span>Now · {clock(now, hour12)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {planned && (
        <div class="river-planned" role="status">
          <Icon name="lock" size={12} />
          <span class="grow">Planned “{planned.title}” {planned.when}, only on this device.</span>
          <Button size="sm" disabled={undoPending} onClick={onUndo}>{undoPending ? "Undoing…" : "Undo"}</Button>
          <Button size="sm" kind="ghost" onClick={onDismissPlanned}>Done</Button>
        </div>
      )}
    </section>
  );
}
