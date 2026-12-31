import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, Pill, Segmented, useListMotion } from "@mini/kit";
import { edgeScroll, type EdgeScroll } from "@mini/sdk/dragging";
import { dueInfo } from "./core";
import type { Column, Milestone, Task } from "./core";
import { addDays, buildAgenda, buildTimeline, dayLabel, dragDays, isDay, milestoneProgress, shortDay } from "./plan";
import type { TimelineGroup } from "./plan";
import { BlockedPill, NoMatches, RiskPills } from "./parts";
import { ProgressMark } from "./Milestones";
import { blockedByServer } from "./triage";

/** Below this width the schedule is a dated list instead of a grid. */
export const NARROW_PX = 640;

/** The week labels that the Today tag doesn't cover. A label is about two days wide from its week's start and the tag is
 * centred on today's day, so a week whose first three days hold today loses its label ("Dec 7" read as "De" under the
 * tag); the tag marks the place, the weeks either side give the dates, and the grid's label still names the range. */
export function weeksClearOfToday<W extends { offset: number }>(weeks: W[], todayOffset: number | null | undefined): W[] {
  if (todayOffset == null || todayOffset < 0) return weeks;
  return weeks.filter((w) => !(todayOffset >= w.offset - 1 && todayOffset < w.offset + 3));
}

/** How far to scroll the grid when it opens so today and the week after it are in view: not at all when they already are,
 * else today sits a quarter of the way in, with the last few days still beside it. */
export function scrollToToday(o: { todayOffset: number; dayPx: number; room: number }): number {
  const x = o.todayOffset * o.dayPx;
  if (o.todayOffset < 0 || o.room <= 0 || x + 7 * o.dayPx <= o.room) return 0;
  return Math.max(0, Math.round(x - o.room / 4));
}

const noAlso = (_taskId: string): string => "";

function useNarrow(force: boolean | undefined): boolean {
  const query = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(`(max-width: ${NARROW_PX - 1}px)`) : null);
  const [narrow, setNarrow] = useState(() => !!query()?.matches);
  useEffect(() => {
    const q = query();
    if (!q) return;
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, []);
  return force ?? narrow;
}

/** Asks for another due date. What it answers may be a promise: the bar stays where it was left until that is settled. */
type Reschedule = (t: Task, due: string) => unknown;
/**
 * Tasks on a calendar: a week header, a line for today, a bar per task on its due date, grouped by milestone or status.
 * Tasks without a due date sit in "Unscheduled" so none is hidden. On a narrow pane it is a dated list.
 */
export function TimelineView(p: {
  tasks: Task[]; milestones: Milestone[]; columns: Column[]; today: string; selected: string | null; doneColumn?: string; filtered?: boolean; /** What to say when the search or the filters leave nothing. */ noMatches?: ComponentChildren; total?: number;
  milestonesUnavailable?: boolean;
  onOpen: (t: Task) => void; onOpenMilestone: (m: Milestone) => void;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn?: (taskId: string) => string;
  /** Forces the narrow (list) or wide (grid) layout; by default the pane's width decides. */
  narrow?: boolean; group?: TimelineGroup; onGroup?: (g: TimelineGroup) => void;
  /** Drag a bar along the days to move its due date; absent on a board you can only view. */
  onReschedule?: Reschedule;
  onRescheduleSuperseded?: () => void;
}) {
  const [ownGroup, setOwnGroup] = useState<TimelineGroup>("milestone");
  const group = p.group ?? ownGroup;
  const box = useRef<HTMLDivElement>(null);
  const setGroup = (g: TimelineGroup) => { setOwnGroup(g); p.onGroup?.(g); };
  const narrow = useNarrow(p.narrow);
  const doneColumn = p.doneColumn ?? p.columns[p.columns.length - 1]?.id;
  const tl = useMemo(() => buildTimeline({ tasks: p.tasks, milestones: p.milestones, columns: p.columns, today: p.today, group, doneColumn }), [p.tasks, p.milestones, p.columns, p.today, group, doneColumn]);
  const agenda = useMemo(() => (narrow ? buildAgenda({ tasks: p.tasks, milestones: p.milestones, today: p.today, doneColumn }) : []), [narrow, p.tasks, p.milestones, p.today, doneColumn]);
  const scheduled = p.tasks.length - tl.unscheduled.length;
  const nothing = p.tasks.length === 0 && p.milestones.length === 0;
  const noMatches = p.tasks.length === 0 && p.filtered && (p.total ?? 0) > 0;
  const alsoOn = p.alsoOn ?? noAlso;

  const place = usePlaceOnDay(box, tl, narrow ? undefined : p.onReschedule);

  return (
    <div class="tl" ref={box}>
      <div class="tl-bar">
        {!narrow && <Segmented<TimelineGroup> kind="choice" label="Group the timeline by" value={group} onChange={setGroup}
          items={[{ value: "milestone", label: "Milestone" }, { value: "status", label: "Status" }]} />}
        <span class="grow" />
        <span class="muted num tl-sum">{narrow ? scheduled : scheduled - tl.earlier} scheduled{!narrow && tl.earlier ? ` · ${tl.earlier} finished before ${dayLabel(tl.start, { month: "short", day: "numeric", year: "numeric" })}` : ""}{tl.unscheduled.length ? ` · ${tl.unscheduled.length} unscheduled` : ""}</span>
      </div>

      {noMatches ? p.noMatches ?? <NoMatches /> : nothing && <EmptyPanel size="compact" icon={null} title="No tasks yet" />}

      {!nothing && !narrow && <Grid tl={tl} landing={place.landing} alsoOn={alsoOn} group={group} milestones={p.milestones} tasks={p.tasks} doneColumn={doneColumn} today={p.today} selected={p.selected} onOpen={p.onOpen} onOpenMilestone={p.onOpenMilestone} onReschedule={p.onReschedule} onRescheduleSuperseded={p.onRescheduleSuperseded} />}

      {!nothing && narrow && (
        <div class="tl-agenda" role="list" aria-label="Schedule, in date order">
          {agenda.length === 0 && !noMatches && !p.milestonesUnavailable && <EmptyPanel size="compact" icon={null} title="Nothing is scheduled yet" />}
          {agenda.map((s) => (
            <section key={s.key} class={`tl-day ${s.tone}`} role="listitem" aria-label={s.label}>
              <h3 class="tl-day-h">{s.label}</h3>
              <ul>
                {s.entries.map((e) => e.kind === "milestone"
                  ? <li key={`m-${e.milestone.id}`}><button type="button" class="tl-ag tl-ag-ms" onClick={() => p.onOpenMilestone(e.milestone)}><Icon name="flag" size={14} /><span class="ell">{e.milestone.title}</span><span class="muted">Milestone target</span></button></li>
                  : <li key={e.task.id}><AgendaTask task={e.task} also={alsoOn(e.task.id)} done={e.done} today={p.today} selected={p.selected === e.task.id} onOpen={p.onOpen} /></li>)}
              </ul>
            </section>
          ))}
        </div>
      )}

      {!nothing && tl.unscheduled.length > 0 && (
        <section class="tl-un" aria-label="Unscheduled tasks">
          <h3 class="tl-un-h">Unscheduled <span class="num muted">{tl.unscheduled.length}</span></h3>
          <p class="muted tl-un-p">{place.on ? "These tasks have no due date yet. Drag one onto its day." : "These tasks have no due date yet, so they are not on the calendar."}</p>
          <ul class="tl-un-list">
            {[...tl.unscheduled].sort((a, b) => Number(a.column === doneColumn) - Number(b.column === doneColumn)).map((t) => {
              const also = alsoOn(t.id);
              return (
                <li key={t.id}>
                  <button type="button" class={`tl-chip${p.selected === t.id ? " sel" : ""}${t.column === doneColumn ? " done" : ""}${place.on ? " can-move" : ""}${place.held === t.id ? " dragging" : ""}`} data-task={t.id} data-unscheduled={t.id}
                    {...place.of(t)} onClick={() => { if (!place.ended()) p.onOpen(t); }}
                    title={also ? `${t.title}. ${also}` : undefined} aria-label={also ? `${t.title}. ${also}` : undefined}>
                    {also && <Icon name="link" size={12} />}<span class="ell">{t.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {place.ghost}
    </div>
  );
}

/** Where a task that is dragged in from Unscheduled would land: days from the start of the grid. */
type Landing = { offset: number; day: string } | null;

/**
 * A task without a date is dragged onto a day of the grid, and is due then. A finger scrolls the page instead; the keyboard has the
 * task's menu (M). Escape, or letting go anywhere else, leaves the task as it was.
 */
function usePlaceOnDay(box: RefObject<HTMLElement>, tl: ReturnType<typeof buildTimeline>, onDay: Reschedule | undefined) {
  type Held = { task: Task; el: HTMLElement; pointer: number; x0: number; y0: number; x: number; y: number; moved: boolean; landing: Landing };
  const [held, setHeld] = useState<Held | null>(null);
  const live = useRef<Held | null>(null), ended = useRef(false), edge = useRef<EdgeScroll>();
  const show = (h: Held | null) => { live.current = h; setHeld(h); };
  const landingAt = (x: number, y: number): Landing => {
    const grid = box.current?.querySelector<HTMLElement>(".tl-scroll"), head = grid?.querySelector<HTMLElement>(".tl-head");
    if (!grid || !head) return null;
    const g = grid.getBoundingClientRect(), h = head.getBoundingClientRect(), label = grid.querySelector<HTMLElement>(".tl-corner")?.getBoundingClientRect();
    if (y < g.top || y > g.bottom || x > g.right || x < Math.max(g.left, label?.right ?? g.left) || h.width <= 0) return null;
    const offset = Math.floor(((x - h.left) / h.width) * tl.days);
    return offset < 0 || offset >= tl.days ? null : { offset, day: addDays(tl.start, offset) };
  };
  const stop = () => { edge.current?.stop(); show(null); };
  useEffect(() => {
    if (!held) return;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); ended.current = true; stop(); };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [!!held]);
  useEffect(() => () => edge.current?.stop(), []);
  const mine = (e: PointerEvent) => (live.current && live.current.pointer === e.pointerId && live.current.el === e.currentTarget ? live.current : null);
  const handlers = (t: Task) => (onDay ? {
    onPointerDown: (e: PointerEvent) => {
      ended.current = false;
      if (e.button !== 0 || e.pointerType === "touch" || live.current) return;
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture?.(e.pointerId);
      show({ task: t, el, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, landing: null });
    },
    onPointerMove: (e: PointerEvent) => {
      const h = mine(e);
      if (!h) return;
      const { clientX: x, clientY: y } = e, moved = h.moved || Math.hypot(x - h.x0, y - h.y0) > 4;
      show({ ...h, x, y, moved, landing: moved ? landingAt(x, y) : null });
      const grid = box.current?.querySelector<HTMLElement>(".tl-scroll");
      if (!moved || !grid) return;
      edge.current ??= edgeScroll(() => { const now = live.current; if (now) show({ ...now, landing: landingAt(now.x, now.y) }); });
      edge.current.over(x, y, landingAt(x, y) ? [{ el: grid, axis: "x" }] : []);
    },
    onPointerUp: (e: PointerEvent) => {
      const h = mine(e);
      if (!h) return;
      const landing = h.moved ? landingAt(e.clientX, e.clientY) : null;
      ended.current = h.moved; // the click that follows is the end of the drag
      stop();
      if (landing) void onDay(h.task, landing.day);
    },
    onPointerCancel: (e: PointerEvent) => { if (mine(e)) stop(); },
    onLostPointerCapture: (e: PointerEvent) => { if (mine(e)) stop(); },
  } : {});
  const moving = held?.moved ? held : null;
  return {
    on: !!onDay, held: moving?.task.id, landing: moving?.landing ?? null, of: handlers,
    ended: () => { const was = ended.current; ended.current = false; return was; },
    ghost: moving && <div class="tl-ghost" aria-hidden="true" style={{ left: `${moving.x}px`, top: `${moving.y}px` }}><span class="ell">{moving.task.title}</span>{moving.landing && <span class="num">{shortDay(moving.landing.day)}</span>}</div>,
  };
}

function Grid({ tl, landing, alsoOn, group, milestones, tasks, doneColumn, today, selected, onOpen, onOpenMilestone, onReschedule, onRescheduleSuperseded }: {
  tl: ReturnType<typeof buildTimeline>; landing: Landing; alsoOn: (taskId: string) => string; group: TimelineGroup; milestones: Milestone[]; tasks: Task[]; doneColumn: string | undefined; today: string; selected: string | null;
  onOpen: (t: Task) => void; onOpenMilestone: (m: Milestone) => void; onReschedule?: Reschedule;
  onRescheduleSuperseded?: () => void;
}) {
  // The pointer and task that began a drag own it until release or cancellation.
  type Drag = { id: string; owner: HTMLElement; due: string; pointerId: number; x: number; dayPx: number; days: number; moved: boolean };
  const [drag, setDrag] = useState<Drag | null>(null);
  const liveDrag = useRef<Drag | null>(null);
  const releasedDrag = useRef<Drag | null>(null);
  const updateDrag = (next: Drag | null) => {
    liveDrag.current = next;
    setDrag(next);
  };
  const down = (e: PointerEvent, t: Task) => {
    const due = t.due;
    if (liveDrag.current || !onReschedule || !due || !isDay(due) || e.button !== 0) return;
    const owner = e.currentTarget as HTMLElement;
    const track = owner.parentElement;
    const dayPx = track ? track.getBoundingClientRect().width / Math.max(1, tl.days) : 0;
    releasedDrag.current = null;
    owner.setPointerCapture?.(e.pointerId);
    updateDrag({ id: t.id, owner, due, pointerId: e.pointerId, x: e.clientX, dayPx, days: 0, moved: false });
  };
  const move = (e: PointerEvent, t: Task) => {
    const held = liveDrag.current;
    if (!held || held.owner !== e.currentTarget || held.pointerId !== e.pointerId || held.id !== t.id) return;
    updateDrag({ ...held, days: dragDays(e.clientX - held.x, held.dayPx), moved: held.moved || Math.abs(e.clientX - held.x) > 3 });
  };
  const finish = (e: PointerEvent, t: Task, commit: boolean) => {
    const held = liveDrag.current;
    if (!held || held.owner !== e.currentTarget || held.pointerId !== e.pointerId || held.id !== t.id) return;
    if (!commit) { updateDrag(null); return; }
    const dx = e.clientX - held.x;
    const release = { ...held, days: dragDays(dx, held.dayPx), moved: held.moved || Math.abs(dx) > 3 };
    liveDrag.current = null;
    releasedDrag.current = release;
    setDrag(release);
    let saving: unknown;
    // Do not apply a gesture that was based on the day a teammate just moved.
    if (release.days !== 0 && onReschedule) {
      if (t.due === release.due) saving = onReschedule(t, addDays(release.due, release.days));
      else onRescheduleSuperseded?.();
    }
    // Keep the visual drag through the click that ends it, without clearing a newer drag.
    window.setTimeout(() => {
      if (releasedDrag.current === release) releasedDrag.current = null;
      const letGo = () => setDrag(current => current === release ? null : current);
      // While the new date is being saved the task stays on the day it was left at, and does not jump back and forth.
      if (saving instanceof Promise) void saving.then(letGo, letGo); else letGo();
    }, 0);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  // Alt with Left or Right moves the focused task's due date by a day, as a drag does.
  const moved = useRef<string | null>(null);
  const onKey = (e: KeyboardEvent, t: Task) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by || !e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || !onReschedule || !t.due || !isDay(t.due)) return;
    e.preventDefault();
    if (e.repeat || liveDrag.current) return;
    moved.current = t.id;
    onReschedule(t, addDays(t.due, by));
  };
  useLayoutEffect(() => {
    // The bar may be drawn in another place among the others, which takes the keyboard off it.
    const id = moved.current, box = scrollRef.current, at = box?.ownerDocument.activeElement;
    if (!id || !box) return;
    moved.current = null;
    if (!at || at === box.ownerDocument.body) box.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`)?.focus();
  }, [tl]);
  // The schedule scrolls sideways; the edge that hides more days fades (CSS), as the board's columns do.
  useLayoutEffect(() => {
    // A refreshed board can detach the captured pill (for example, by making it Unscheduled).
    const held = liveDrag.current;
    if (held && !scrollRef.current?.contains(held.owner)) updateDrag(null);
  }, [tl]);
  // A schedule that starts weeks back opens on today, not on its oldest day.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const head = el?.querySelector<HTMLElement>(".tl-head");
    if (el && head) el.scrollLeft = scrollToToday({ todayOffset: tl.todayOffset, dayPx: head.offsetWidth / Math.max(1, tl.days), room: el.clientWidth - head.offsetLeft });
  }, []);
  // A task given another day, or made room for in its row, slides there. Other dates across the top, or another grouping, is another grid.
  const gridRef = useRef<HTMLDivElement>(null);
  const items = tl.rows.flatMap((r) => r.items.map((it) => ({ id: it.task.id, at: `${r.key}:${it.offset}:${it.lane}` })));
  useListMotion(gridRef, items.map((it) => it.id), { view: `${group}|${tl.start}|${tl.days}`, layout: items.map((it) => it.at).join("|") });
  const cue = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  useEffect(() => {
    cue();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(cue);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tl.days]);
  return (
    <div class="tl-scroll" ref={scrollRef} onScroll={cue}>
      <div class="tl-grid" ref={gridRef} style={{ "--days": tl.days } as never} role="group" aria-label={`Schedule from ${shortDay(tl.start)} to ${shortDay(tl.end)}`}>
        <div class="tl-row tl-head-row">
          <div class="tl-label tl-corner" />
          <div class="tl-track tl-head">
            {weeksClearOfToday(tl.weeks, tl.todayOffset).map((w) => <span key={w.date} class="tl-wk num" style={{ left: `calc(${w.offset} * var(--day))` }}>{w.label}</span>)}
            {tl.todayOffset >= 0 && <span class="tl-today-tag" style={{ left: `calc(${tl.todayOffset} * var(--day) + var(--day) / 2)` }}>Today</span>}
          </div>
        </div>

        {group === "status" && tl.markers.length > 0 && (
          <div class="tl-row">
            <div class="tl-label"><span class="tl-name">Milestones</span></div>
            <div class="tl-track" style={{ height: "var(--lane)" }}>
              {tl.markers.map((mk) => <Marker key={mk.milestone.id} milestone={mk.milestone} offset={mk.offset} onOpen={onOpenMilestone} />)}
            </div>
          </div>
        )}

        {tl.rows.map((r) => {
          const prog = r.milestone ? milestoneProgress(r.milestone, tasks, doneColumn) : { done: r.done, total: r.total };
          return (
            // biome-ignore lint/a11y/useSemanticElements: a row of the schedule, not form fields.
            <div class="tl-row" key={r.key} role="group" aria-label={r.label}>
              <div class="tl-label">
                {r.milestone
                  ? <button type="button" class="tl-name tl-name-btn" onClick={() => onOpenMilestone(r.milestone!)}>{r.label}</button>
                  : <span class="tl-name">{r.label}</span>}
                <span class="tl-sub">
                  {/* a status row holds only unfinished or only finished work, so it says how many instead of a share */}
                  {group === "status" ? <span class="muted num">{prog.total} {prog.total === 1 ? "task" : "tasks"}</span> : <ProgressMark done={prog.done} total={prog.total} />}
                  {r.milestone && isDay(r.milestone.dueDate) && <span class="muted num">{shortDay(r.milestone.dueDate)}</span>}
                </span>
              </div>
              <div class="tl-track" style={{ minHeight: `calc(${Math.max(1, r.lanes)} * var(--lane))` }}>
                {r.marker && <Marker milestone={r.marker.milestone} offset={r.marker.offset} onOpen={onOpenMilestone} bare />}
                {r.items.map((it) => {
                  const due = dueInfo(it.task.due, today);
                  const ownedDrag = drag?.id === it.task.id ? drag : null;
                  const dragged = ownedDrag?.due === it.task.due ? ownedDrag : null;
                  const also = alsoOn(it.task.id);
                  const said = `${it.task.title}${it.done ? ", done" : due ? `, ${due.label}` : ""}${blockedByServer(it.task) ? ", blocked" : ""}${also ? `. ${also}` : ""}`;
                  return (
                    <button key={it.task.id} type="button" data-task={it.task.id} data-flip-key={it.task.id}
                      class={`tl-pill${it.done ? " done" : ""}${it.overdue ? " overdue" : ""}${selected === it.task.id ? " sel" : ""}${blockedByServer(it.task) ? " blocked" : ""}${onReschedule ? " can-move" : ""}${dragged?.moved ? " dragging" : ""}`}
                      style={{ left: `calc(${it.offset + (dragged?.days ?? 0)} * var(--day))`, top: `calc(${it.lane} * var(--lane))` }}
                      title={dragged?.moved ? undefined : `${it.task.title}${due ? `. ${due.label}` : ""}${also ? `. ${also}` : ""}`}
                      aria-label={said} aria-keyshortcuts={onReschedule ? "Alt+ArrowLeft Alt+ArrowRight" : undefined} onKeyDown={(e) => onKey(e, it.task)}
                      onPointerDown={(e) => down(e, it.task)} onPointerMove={(e) => move(e, it.task)} onPointerUp={(e) => finish(e, it.task, true)} onPointerCancel={(e) => finish(e, it.task, false)}
                      onLostPointerCapture={(e) => finish(e, it.task, false)}
                      onClick={() => {
                        const gesture = liveDrag.current ?? releasedDrag.current;
                        if (gesture?.id !== it.task.id || !gesture.moved) onOpen(it.task);
                      }}>
                      {also && <Icon name="link" size={12} />}<span class="ell">{dragged?.days && it.task.due ? `${shortDay(it.task.due)} → ${shortDay(addDays(it.task.due, dragged.days))}` : it.task.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {landing && <div class="tl-landing" aria-hidden="true" style={{ left: `calc(var(--label) + ${landing.offset} * var(--day))` }} />}
        {/* the line for today runs through every row */}
        {tl.todayOffset >= 0 && <div class="tl-today" aria-hidden="true" style={{ left: `calc(var(--label) + ${tl.todayOffset} * var(--day) + var(--day) / 2)` }} />}
      </div>
    </div>
  );
}

function Marker({ milestone, offset, onOpen, bare }: { milestone: Milestone; offset: number; onOpen: (m: Milestone) => void; bare?: boolean }) {
  return (
    <button type="button" class={`tl-marker${milestone.status === "closed" ? " closed" : ""}`} style={{ left: `calc(${offset} * var(--day))` }}
      aria-label={`Milestone ${milestone.title}, target ${milestone.dueDate ? shortDay(milestone.dueDate) : "not set"}`} title={`${milestone.title}, target ${milestone.dueDate ? shortDay(milestone.dueDate) : "not set"}`} onClick={() => onOpen(milestone)}>
      <Icon name="flag" size={12} />{!bare && <span class="tl-marker-t">{milestone.title}</span>}
    </button>
  );
}

function AgendaTask({ task, also = "", done, today, selected, onOpen }: { task: Task; also?: string; done: boolean; today: string; selected: boolean; onOpen: (t: Task) => void }) {
  const due = dueInfo(task.due, today);
  return (
    <button type="button" class={`tl-ag${selected ? " sel" : ""}${done ? " done" : ""}`} data-task={task.id} data-agenda-task={task.id} onClick={() => onOpen(task)}>
      <span class="tl-ag-t">{task.title}</span>
      {also && <span class="t-also tl-also"><Icon name="link" size={12} /> {also}</span>}
      <span class="tl-ag-m">
        <BlockedPill task={task} />
        <RiskPills task={task} />
        {due && !done && <span class={`due ${due.tone}`}>{due.label}</span>}
        {done && <Pill kind="ok" icon="check">Done</Pill>}
      </span>
    </button>
  );
}
