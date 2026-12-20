// The day as a river (Labs, Schedule's `labsRiver`): one day as a river that runs down the pane, or left to right when the
// person chooses (remembered on this device; a narrow pane always runs down). Events are stones, check-ins (Schedule's
// shortest events) are buoys floating on the water, Board tasks due that day stand on the bank as flags, free time is open water labelled in plain words, overlaps narrow the
// river and say so, and "now" drifts along it. A Board task can be dragged into open water, or picked and placed with
// "Plan here" from the keyboard, to plan it as an Only me block. In a narrow pane the next two islands and the water between
// them come first, with the whole day a press away.
// The river never moves, resizes or deletes an event: a stone or a buoy opens the same dialog as everywhere else in Schedule.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Segmented } from "@mini/kit";
import { OVERLAY_APP } from "./overlays";
import { KIND_ICON, KIND_LABEL, atMinute, clock, dayFromKey, layoutDay, minuteOfDay, rangeLabel, startOfDay, statusOf, type Occurrence } from "./model";
import {
  NARROW_PX, aheadOf, buoyLabel, buoysOf, flagLabel, flagReach, flagsOf, freeLabel, isBuoy, islandsWords, layoutFor, narrowLabel, nextIslands, nowOnDay, planSpan,
  reachesOf, riverWindow, stonesOf,
  type Reach, type RiverLayout, type RiverTask, type Stretch,
} from "./river";

/** Pixels per minute down the pane: an hour is 72px, so a quarter-hour block still has room for a line of text. */
export const RIVER_PX = 1.2;
/** Pixels per minute across: an hour is 120px, so a stone's title has room on a line of its own. */
export const RIVER_PX_ACROSS = 2;
/** Below this height (or, across, this width) a pool's words do not fit; they stay in its name and in the list beside the river. */
const LABEL_PX = 20;
const LABEL_PX_ACROSS = 96;

const DIRECTIONS: { value: RiverLayout; label: string }[] = [{ value: "vertical", label: "Down" }, { value: "horizontal", label: "Across" }];

/** The width of the frame the app is drawn in, followed as it changes (a pane that is dragged narrower, a window resized). */
function useFrameWidth(beforeResize: (width: number) => void): number {
  const read = () => (typeof window === "undefined" ? 1024 : window.innerWidth);
  const [width, setWidth] = useState(read);
  useEffect(() => {
    const on = () => { const next = read(); beforeResize(next); setWidth(next); };
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [beforeResize]);
  return width;
}

export interface PlannedNote { title: string; when: string; taskId?: string | undefined }

export interface RiverProps {
  /** Start of the day shown. */
  day: number;
  /** The occurrences that fall on the day. */
  entries: Occurrence[];
  /** The occurrences of today, for the next two islands (which are always about now, whatever day the river shows). */
  today?: Occurrence[];
  /** Which way the person chose for the river to run; a narrow pane runs down whatever the choice. */
  layout?: RiverLayout;
  onLayout?: (l: RiverLayout) => void;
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

const dueFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

function dueWords(t: RiverTask, day: number, hour12: boolean): string {
  if (t.when === "due") return t.at !== undefined ? `Due at ${clock(atMinute(day, t.at), hour12)}` : "Due this day";
  const at = dayFromKey(t.due);
  const said = at === null ? t.due : dueFmt.format(at);
  return t.when === "overdue" ? `Overdue since ${said}` : `Due ${said}`;
}

export function River({ day, entries, today, layout = "vertical", onLayout, tasks, tasksNote, now, hour12, cannotPlan, onlyMe, planned, onOpen, onOpenTask, onPlan, undoPending, onUndo, onDismissPlanned }: RiverProps) {
  const view = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [selection, paintSelection] = useState<{ id: string; from: HTMLButtonElement } | null>(null);
  const currentSelection = useRef<typeof selection>(null);
  const picked = selection?.id ?? null;
  const setPicked = (next: typeof selection) => {
    currentSelection.current = next;
    paintSelection(next);
  };
  const togglePicked = (id: string, from: HTMLButtonElement) => setPicked(currentSelection.current?.id === id ? null : { id, from });
  const [dragging, paintDragging] = useState<string | null>(null);
  const activeDrag = useRef<string | null>(null);
  const setDragging = (id: string | null) => { activeDrag.current = id; paintDragging(id); };
  const [over, setOver] = useState<number | null>(null);
  const [wholeDay, setWholeDay] = useState(false);
  const closingLayoutControl = useRef<Element | null>(null);
  const rememberLayoutFocus = useCallback((width: number) => {
    const losing = width <= NARROW_PX
      ? (wholeDay ? ".river-direction" : ".river-side, .river-scroll")
      : ".river-compact > button";
    const root = view.current;
    const doc = root?.ownerDocument;
    const active = doc?.activeElement;
    const retiring = active?.closest(losing);
    closingLayoutControl.current = doc?.hasFocus() && active && retiring && root?.contains(retiring) ? active : null;
  }, [wholeDay]);
  const width = useFrameWidth(rememberLayoutFocus);
  const narrow = width <= NARROW_PX;
  useLayoutEffect(() => {
    const previous = closingLayoutControl.current;
    closingLayoutControl.current = null;
    if (!previous || previous.isConnected) return;
    const doc = previous.ownerDocument;
    // Resizing can also hide the full River. Move only focus lost by a removal.
    if (doc.hasFocus() && (doc.activeElement === doc.body || doc.activeElement === doc.documentElement || doc.activeElement === previous)) {
      const replacement = narrow ? ".river-compact > button" : '.river-direction button[aria-selected="true"]';
      view.current?.querySelector<HTMLButtonElement>(replacement)?.focus();
    }
  }, [narrow]);
  const across = layoutFor(layout, width) === "horizontal";
  const px = across ? RIVER_PX_ACROSS : RIVER_PX;
  const nowMinute = nowOnDay(day, now);
  const isToday = day === startOfDay(now);

  // Check-ins are buoys: they float on the water, so they neither break open water nor narrow the river.
  const islands = useMemo(() => entries.filter((o) => !isBuoy(o.value)), [entries]);
  const buoys = useMemo(() => buoysOf(entries, day), [entries, day]);
  // Tasks due this day are flags on the bank: at their time, or at the end of the river for a date alone.
  const flags = useMemo(() => flagsOf(tasks), [tasks]);
  const byId = useMemo(() => new Map(entries.map((o) => [o.id, o])), [entries]);
  const stones = useMemo(() => stonesOf(islands, day), [islands, day]);
  const win = useMemo(
    () => riverWindow([...stones, ...buoys.map((b) => ({ from: b.at, to: b.at + b.minutes })), ...flags.flatMap((f) => flagReach(f) ?? [])], nowMinute),
    [stones, buoys, flags, nowMinute],
  );
  const { open, narrows } = useMemo(() => reachesOf(stones, win), [stones, win]);
  // Lanes side by side where events overlap, as in the day view; the occurrence rides along to be opened.
  const blocks = useMemo(() => layoutDay(islands.map((o) => ({ id: o.id, value: { start: o.value.start, end: o.value.end, occ: o } })), day, 15), [islands, day]);
  const y = (minute: number) => (minute - win.from) * px;
  /** Where a reach sits along the river: top and height down the pane, left and width across it. */
  const along = (from: number, to: number, min = 0) => {
    const at = `${y(from)}px`, size = `${Math.max(min, (to - from) * px)}px`;
    return across ? { left: at, width: size } : { top: at, height: size };
  };
  const point = (minute: number) => (across ? { left: `${y(minute)}px` } : { top: `${y(minute)}px` });
  const height = (win.to - win.from) * px;
  const hours = useMemo(() => {
    const out: { minute: number; time: number }[] = [];
    for (let minute = win.from; minute <= win.to; minute += 60) {
      const time = atMinute(day, minute);
      // On a spring-forward day a missing hour normalizes forward to another clock time.
      if (minuteOfDay(time) === minute % 1440) out.push({ minute, time });
    }
    return out;
  }, [day, win]);
  const ahead = open.filter((s) => freeLabel(s, nowMinute) !== null);
  const pickedTask = tasks.find((t) => t.id === picked) ?? null;
  const canPlan = cannotPlan === null;

  // A task that left the list cannot stay picked.
  useEffect(() => { if (picked && !tasks.some((t) => t.id === picked)) setPicked(null); }, [tasks, picked]);

  // Open on now when today is showing (with an hour above it), otherwise at the top of the river.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const to = isToday && nowMinute !== null ? Math.max(0, y(nowMinute) - 60 * px) : 0;
    if (across) { el.scrollLeft = to; el.scrollTop = 0; } else { el.scrollTop = to; el.scrollLeft = 0; }
    // Only when the day or the direction changes: following now every 30 seconds would pull the river out from under the person.
  }, [day, across, narrow && !wholeDay]);

  const plan = (task: RiverTask, s: Stretch, minute: number, control?: HTMLButtonElement) => {
    if (!canPlan) return;
    const span = planSpan(s, minute, nowMinute);
    if (!span) return;
    // Planning removes the focused Plan here button. Return to its task without moving focus from another control.
    const from = currentSelection.current?.from;
    setPicked(null);
    if (control && control.ownerDocument.activeElement === control) {
      const returnTo = from?.isConnected ? from : control.closest(".river-view")?.querySelector<HTMLButtonElement>('.river-task-pick[aria-pressed="true"]');
      returnTo?.focus();
    }
    onPlan(task, span);
  };

  const dropOn = (e: DragEvent, s: Stretch) => {
    e.preventDefault();
    setOver(null);
    const id = activeDrag.current;
    setDragging(null);
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    plan(task, s, s.from + Math.max(0, across ? e.clientX - box.left : e.clientY - box.top) / px);
  };

  // In a narrow pane the next two islands come first; the whole river (and planning) is a press away.
  const compact = narrow && !wholeDay;
  const committedDay = useRef(day);
  // A clock tick can remove a focused Plan here button without changing the picked task.
  const river = view.current;
  const doc = river?.ownerDocument;
  const active = doc?.activeElement;
  const retiringPlan = committedDay.current === day && !compact && canPlan && pickedTask
    && doc?.hasFocus() && active?.classList.contains("river-plan-here") && river?.contains(active)
    ? active : null;
  useLayoutEffect(() => {
    committedDay.current = day;
    if (!retiringPlan || retiringPlan.isConnected || currentSelection.current !== selection) return;
    const owner = retiringPlan.ownerDocument;
    const focused = owner.activeElement;
    if (!owner.hasFocus() || (focused !== owner.body && focused !== owner.documentElement && focused !== retiringPlan)) return;
    const root = view.current;
    if (!root?.isConnected) return;
    const source = selection?.from;
    const enabled = (b?: HTMLButtonElement | null) => b && root.contains(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true";
    const fallback = root.querySelector<HTMLButtonElement>('.river-task-pick[aria-pressed="true"]');
    const returnTo = enabled(source) ? source : enabled(fallback) ? fallback : null;
    returnTo?.focus();
  });

  useLayoutEffect(() => {
    // A held task was picked from a different river; its browser payload alone cannot place it here.
    setDragging(null);
    setOver(null);
  }, [day, across, compact]);

  useLayoutEffect(() => {
    // If the source leaves the list or planning becomes unavailable, the original drag is over.
    // A later refresh may show the same task again, but it cannot revive that gesture.
    const id = activeDrag.current;
    if (id !== null && (!canPlan || !tasks.some(task => task.id === id))) {
      setDragging(null);
      setOver(null);
    }
  }, [tasks, canPlan]);

  return (
    <section ref={view} class={`river-view${across ? " across" : ""}${narrow ? " narrow" : ""}${compact ? " compact" : ""}`} aria-label="The day as a river">
      {narrow && (
        <div class="river-compact">
          <NextIslands today={today ?? (isToday ? entries : [])} now={now} hour12={hour12} onOpen={onOpen} />
          <Button size="sm" kind="ghost" expanded={wholeDay} onClick={() => setWholeDay(!wholeDay)}>
            {wholeDay ? "Show only the next two islands" : "Show the whole day"}
          </Button>
        </div>
      )}

      {!compact && (
        <aside class="river-side">
          {onLayout && !narrow && (
            <div class="river-direction">
              <span class="lbl" aria-hidden="true">River runs</span>
              <Segmented label="Which way the river runs" items={DIRECTIONS} value={layout} onChange={onLayout} />
            </div>
          )}
          <h2>Tasks to plan</h2>
          {/* How to plan is said once there is a task to plan; why planning is off is said whenever it is. */}
          {(tasks.length > 0 || cannotPlan) && <p class="river-hint">
            {canPlan
              ? `Drag a task into open water, or pick it and choose Plan here. It becomes ${onlyMe ? "an Only me block" : "a block on this schedule, which stays"} on this device; nobody is invited or told.`
              : cannotPlan}
          </p>}
          {tasks.length === 0
            ? <p class="river-empty">{tasksNote ?? `No ${OVERLAY_APP.board} tasks are due this week.`}</p>
            : (
              <ul class="river-tasks">
                {tasks.map((t) => {
                  return (
                    <li key={t.id} class={`river-task ${t.when}`}>
                      <button
                        type="button"
                        class="river-task-pick"
                        draggable={canPlan}
                        aria-pressed={picked === t.id}
                        disabled={!canPlan}
                        onClick={(e) => togglePicked(t.id, e.currentTarget)}
                        onDragStart={(e) => { if (!canPlan) return; setDragging(t.id); setPicked(null); e.dataTransfer?.setData("text/plain", t.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"; }}
                        onDragEnd={() => { setDragging(null); setOver(null); }}
                      >
                        <Icon name="kanban" size={12} />
                        <span class="t">{t.title}</span>
                        <span class="river-due">
                          {dueWords(t, day, hour12)}{planned?.taskId === t.id && ` · Planned ${planned.when}`}
                        </span>
                      </button>
                      <button type="button" class="river-task-open" title={`Open in ${OVERLAY_APP.board}`} aria-label={`Open ${t.title} in ${OVERLAY_APP.board}`} onClick={() => onOpenTask(t)}>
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
          {buoys.length > 0 && (
            <>
              <h2>Check-ins</h2>
              <ul class="river-free river-checkins">
                {buoys.map((b) => {
                  const o = byId.get(b.id);
                  return <li key={b.id}><span class="river-free-say">{b.title}</span><span class="river-free-when">{o ? rangeLabel(o.value.start, o.value.end, hour12) : clock(atMinute(day, b.at), hour12)}</span></li>;
                })}
              </ul>
            </>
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
      )}

      {!compact && (
        <div class="river-scroll" ref={scroller}>
          <div class="river-body" style={across ? { width: `${height}px` } : { height: `${height}px` }}>
            <div class="river-gutter" aria-hidden="true">
              {hours.map(({ minute, time }) => <span key={minute} class="hour" style={point(minute)}>{clock(time, hour12)}</span>)}
            </div>
            <div class={`river-channel${dragging ? " dragging" : ""}`}>
              <div class="river-water" aria-hidden="true" />
              {open.map((s) => {
                const label = freeLabel(s, nowMinute);
                const a = aheadOf(s, nowMinute);
                const size = (s.to - s.from) * px;
                const can = canPlan && a !== null && planSpan(s, s.from, nowMinute) !== null;
                const when = a ? rangeLabel(atMinute(day, a.from), atMinute(day, a.to), hour12) : "";
                return (
                  <div
                    key={s.from}
                    class={`river-pool${label ? "" : " past"}${over === s.from ? " over" : ""}`}
                    style={along(s.from, s.to)}
                    role="group"
                    aria-label={label ? `${label}, ${when}` : "Open water that has passed"}
                    onDragOver={can ? (e) => { if (!activeDrag.current) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(s.from); } : undefined}
                    onDragLeave={can ? () => setOver((o) => (o === s.from ? null : o)) : undefined}
                    onDrop={can ? (e) => dropOn(e, s) : undefined}
                  >
                    {label && size >= (across ? LABEL_PX_ACROSS : LABEL_PX) && <span class="river-pool-say" aria-hidden="true">{label}</span>}
                    {pickedTask && can && (
                      <button type="button" class="river-plan-here" onClick={(e) => { if (currentSelection.current === selection) plan(pickedTask, s, s.from, e.currentTarget); }}>
                        Plan here
                        <span class="sr-only"> : {pickedTask.title}, {when}</span>
                      </button>
                    )}
                  </div>
                );
              })}
              {narrows.map((n) => (
                <div key={`n${n.from}`} class="river-narrow" style={along(n.from, n.to)} role="note" aria-label={narrowLabel(n)}>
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
                  const lane = across
                    ? { top: `${(b.column / b.columns) * 100}%`, height: `${100 / b.columns}%` }
                    : { left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` };
                  const small = (to - from) * px < (across ? 72 : 34);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      class={`river-stone ${v.kind} ${status}${small ? " xs" : ""}`}
                      style={{ ...along(from, to, 14), ...lane }}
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
                <span key={`l${n.from}`} class="river-narrow-say" style={point(n.from)} aria-hidden="true">{narrowLabel(n)}</span>
              ))}
              {buoys.map((b) => {
                const o = byId.get(b.id);
                const at = o ? clock(o.value.start, hour12) : clock(atMinute(day, b.at), hour12);
                return (
                  <button
                    key={`b${b.id}`}
                    type="button"
                    class={`river-buoy${o ? ` ${statusOf(o.value, now)}` : ""}`}
                    style={point(b.at)}
                    aria-label={buoyLabel(b, at)}
                    title={buoyLabel(b, at)}
                    onClick={() => { if (o) onOpen(o); }}
                  >
                    <Icon name={o?.private ? "lock" : "bell"} size={11} />
                    <span class="t">{b.title}</span>
                  </button>
                );
              })}
              {flags.map((f) => {
                const label = flagLabel(f, f.at === null ? null : clock(atMinute(day, f.at), hour12));
                const on = picked === f.id;
                // Read-only on the river: a flag only picks its task for Plan here, as the list does.
                return (
                  <button
                    key={`f${f.id}`}
                    type="button"
                    class={`river-flag${f.at === null ? " eod" : ""}`}
                    style={point(f.at ?? win.to)}
                    aria-label={label}
                    aria-pressed={on}
                    aria-disabled={canPlan ? undefined : "true"}
                    title={canPlan ? `${label}. Pick it, then choose Plan here.` : label}
                    onClick={(e) => { if (canPlan) togglePicked(f.id, e.currentTarget); }}
                  >
                    <Icon name="flag" size={11} />
                    <span class="t">{f.title}</span>
                  </button>
                );
              })}
              {nowMinute !== null && nowMinute < 1440 && (
                <div class="river-now" style={point(nowMinute)} role="img" aria-label={`Now, ${clock(now, hour12)}`}>
                  <span>Now · {clock(now, hour12)}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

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

/**
 * The river's compact form, for a narrow pane: just now, the next two islands of today and the water between them, in words.
 * Check-ins are not islands. An island opens the usual event dialog.
 */
export function NextIslands({ today, now, hour12, onOpen }: { today: Occurrence[]; now: number; hour12: boolean; onOpen: (o: Occurrence) => void }) {
  const ahead = nextIslands(today, now);
  const words = islandsWords(ahead, true);
  const [first, second] = ahead.islands;
  const section = useRef<HTMLElement>(null);
  // A surviving button can lose focus when its keyed DOM node moves between slots.
  const active = typeof document === "undefined" ? null : document.activeElement;
  const ownedId = active && active instanceof HTMLButtonElement && section.current?.contains(active) ? active.dataset.riverIsland : undefined;
  useLayoutEffect(() => {
    if (!ownedId || !document.hasFocus() || document.activeElement !== document.body) return;
    const buttons = section.current?.querySelectorAll<HTMLButtonElement>("button[data-river-island]");
    [...(buttons ?? [])].find(button => button.dataset.riverIsland === ownedId)?.focus({ preventScroll: true });
  }, [ownedId, first?.id, second?.id, words.gap]);
  const isle = (o: Occurrence) => (
    <button key={o.id} data-river-island={o.id} type="button" class={`river-isle ${o.value.kind} ${statusOf(o.value, now)}`} onClick={() => onOpen(o)}>
      <span class="river-stone-title"><Icon name={o.private ? "lock" : KIND_ICON[o.value.kind]} size={11} /><span class="t">{o.value.title}</span></span>
      <span class="river-stone-when">{rangeLabel(o.value.start, o.value.end, hour12)}</span>
    </button>
  );
  return (
    <section ref={section} class="river-islands" aria-label="Next two islands">
      <p class="river-islands-say"><span class="river-islands-now">Now · {clock(now, hour12)}</span> {words.now}</p>
      {first && isle(first)}
      {first && words.gap && <p class="river-islands-say river-islands-gap">{words.gap}</p>}
      {second && isle(second)}
    </section>
  );
}
