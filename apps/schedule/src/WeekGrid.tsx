// The time grid: one column per day, events at their real times, side by side where they overlap. One pointer
// gesture at a time (move, resize or draw a new event); while it lasts the grid shows the result, and only letting
// go writes it. Everything a drag does is also on the keyboard: the arrows go from event to
// event (up and down in a day, left and right to the next day with one), Enter opens, Alt+arrows move, Alt+Shift+arrows resize.
import { labelSaid, paint, type Label } from "./labels";
import type { ComponentChildren, Ref } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, listStep, RollingNumber, useListMotion, useSettle, useMakesRoom } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import {
  DAY_MINUTES, KIND_ICON, KIND_LABEL, MINUTE, addDays, atMinute, clock, dayKey, daysBetween, layoutDay, minuteOfDay, moved, rangeLabel, repeatSaid, resized, snap,
  spanInDay, dayFromKey, startOfDay, statusOf, type Block, type Entry, type Occurrence, type ScheduleEvent, type Span,
} from "./model";
import { dropAt, folded, movedItem, stepAt, type PutAt } from "./appDates";
import { isTimed, overlayApp, overlayIcon, overlaysOnDay, type OverlayItem } from "./overlays";
import { barsOf, isWholeDays, movedDays, wholeSaid, type Bar } from "./wholeDays";
import type { Visibility } from "./form";
import type { SharedMilestone } from "./portfolioWeek";
import { iconFor, kindSaid } from "./about";
import { planColumn, spanIn } from "./secondClock";
import { ClockHead, ZoneHours, type SecondClock } from "./SecondClockView";
import { listWords } from "./river";
import type { DayLoad } from "./dayLoad";
import type { Ghost } from "./weekBlocks";
import { restOf, usualOf, type WorkHours } from "./workHours";
import { edgeScroll } from "@mini/sdk/dragging";
import { REPLACED, countedKeys, goesHome, placeSig } from "./gridMotion";
import type { TimeMark } from "./whichTime";
import { AwayBlock, ClashMark, type OpenAway } from "./AwayEvents";
import { KeptBand } from "./KeptView";
import { daySaid as keptSaid, keptOn, type KeptSpan } from "./kept";
import { awayOnDay, type AwayItem } from "./otherPlaces";
import { CANT, askSaid, askWords, hasOthers, type Turnout } from "./replies";
import { YOU_LEAD } from "./turns";
import { waySaid, withTravel, type Way } from "./travel";
import { whereOf } from "./where";
import { TravelStretch } from "./WhereView";
import { useTextScale } from "./textScale";

/** An hour, unless the person chose another size (viewOptions.ts). */
export const HOUR_PX = 56;
const STEP = 15;
/** The arrow keys on an event, for its tooltip, assistive tech and the line that shows while the keyboard is on one. */
const MOVE_KEYS = "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight";
const moveHint = (): string => `Move it with ${formatShortcut("Alt+ArrowUp")} and the other arrows`;
const lengthHint = (): string => `Change its length with ${formatShortcut("Alt+Shift+ArrowUp")} or ${formatShortcut("Alt+Shift+ArrowDown")}`;
/** A pointer has to travel this far before a press becomes a drag. */
const SLOP = 4;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

type Gesture = { pointerId: number } & (
  /** `grab`: milliseconds from the event's start to where the pointer took hold of it. */
  | { kind: "move"; id: string; base: ScheduleEvent; grab: number; x: number; y: number; live: boolean; value: ScheduleEvent }
  /** Another app's date that may be moved: `el` was pressed, and `grab` is also how many days into it that was, for one without a time. */
  | { kind: "item"; id: string; base: OverlayItem; el: HTMLElement; grab: number; x: number; y: number; live: boolean; to: PutAt }
  | { kind: "resize"; id: string; base: ScheduleEvent; x: number; y: number; live: boolean; value: ScheduleEvent }
  | { kind: "draw"; day: number; anchor: number; x: number; y: number; live: boolean; from: number; to: number });

/** What the grid lays out in a day: an event's occurrence, or an item from another app that has a time. */
interface Cell extends Span { occ?: Occurrence; item?: OverlayItem; mark?: TimeMark; away?: AwayItem; /** The way to it and back, which the span then holds as well. */ way?: Way }

export interface WeekGridProps {
  /** Start of each day shown, in order. */
  days: number[];
  /** How tall an hour is. */
  hourPx?: number;
  entries: Occurrence[];
  /** Other apps' dates: drawn beside the events, and never edited here. */
  overlays: OverlayItem[];
  /** Which of them this person may put on another day, and what does it: by dragging, or with the arrows as an event. */
  canMoveItem?: ((item: OverlayItem) => boolean) | undefined;
  onMoveItem?: ((item: OverlayItem, to: PutAt) => void) | undefined;
  /** Times someone asks about, which are no events yet (whichTime.ts): a press opens the question. */
  marks?: readonly TimeMark[];
  onOpenMark?: (question: string) => void;
  /** The person's own events in their other workspaces (Labs, otherPlaces.ts): events, only not of this schedule. */
  away?: readonly AwayItem[];
  onOpenAway?: OpenAway;
  /** What an event clashes with elsewhere, in words, by its id here or its key there. */
  clash?: ReadonlyMap<string, string>;
  /** Explicitly shown Portfolio dates are markers, never events or task links. */
  sharedMilestones?: readonly SharedMilestone[];
  now: number;
  hour12: boolean;
  /** Nothing can be drawn on the days. Whether one event can be changed is its own `readOnly`. */
  readOnly: boolean;
  /** Only this person sees the schedule: an event with nobody else on it needs no name. */
  solo?: boolean;
  /** The audience an empty-grid gesture would start reviewing. */
  draftAudience?: Visibility;
  onOpen: (id: string) => void;
  /** An item from another app was clicked: open it in its own app. */
  /** `at`: what was pressed, for a menu that opens beside it. */
  onOpenItem: (item: OverlayItem, at: HTMLElement) => void;
  /** The name of a day was pressed. Left out where only one day is shown. */
  onOpenDay?: ((day: number) => void) | undefined;
  /** A span drawn on an empty part of a day, or the hour from where one was `clicked`. */
  onCreate: (span: { start: number; end: number }, clicked?: true) => void;
  /** An event moved or resized. */
  onChange: (id: string, value: ScheduleEvent) => void;
  onTimingConflict?: (current: Occurrence, reason: "changed-during-drag" | "missing-clock") => void;
  /** "Second clock" (Labs): another zone's times beside the hours. Left out while the lab is off. */
  secondClock?: SecondClock | undefined;
  /** "How full each day is" (Labs): what to say in the day heads, and one sentence under them. Left out while the lab is off. */
  loads?: { days: DayLoad[]; said: string | null } | undefined;
  /** The person's own working hours (workHours.ts): the rest of each day is shaded, very quietly. Left out where none are set. */
  hours?: WorkHours | undefined;
  /** Who is coming to an event of a shared schedule. Left out where nobody answers here. */
  turnout?: ((o: Occurrence) => Turnout | undefined) | undefined;
  /** Blocks being chosen and not added yet ("Block out my week"): drawn where they would be, and the first one brought into sight. */
  planned?: readonly Ghost[] | undefined;
  /** What an event with reminders of its own says (ownRemind.ts); null for any other. */
  remindSaid?: ((o: Occurrence) => string | null) | undefined;
  /** This person leads it (turns.ts). */
  leads?: ((o: Occurrence) => boolean) | undefined;
  /** The person's own label for it (labels.ts). */
  labelOf?: ((o: Occurrence) => Label | undefined) | undefined;
  /** How long the person's own way to it takes (travel.ts): a lighter stretch before and after it. */
  travel?: ((o: Occurrence) => Way | null) | undefined;
  /** Who is away on these days (AwayView.tsx), under the day heads. */
  whoIsAway?: ComponentChildren;
  /** The person's own line for a day, under its name (DayLine.tsx). */
  dayLine?: ((day: number, late: boolean) => ComponentChildren) | undefined;
  /** The times the team keeps free of meetings (kept.ts), behind the events. */
  kept?: readonly KeptSpan[];
  /** The whole grid, for the settle when another view takes its place. */
  rootRef?: Ref<HTMLDivElement>;
  /** The search in the header: what it leaves is another set of events, not a changed one. */
  search?: string;
  /** Raised each time the person asks for today: the hours go back to now. */
  toNow?: number;
  /** "Fit my tasks" (Labs): proposed blocks, drawn dashed. They move like events, open where they were proposed, and are not events yet. */
  ghosts?: Occurrence[] | undefined;
  /** "Move the rest of the day" (Labs): of those, the events that are here already and would only move, and where each is now. */
  moving?: ReadonlyMap<string, Span> | undefined;
  /** Leaves a proposed block out. */
  onLeaveOut?: ((id: string) => void) | undefined;
  /** "Fit my tasks" (Labs): what a task's block says of its task. */
  taskSaid?: ((o: Occurrence) => { done: boolean; words: string } | null) | undefined;
}

const dayNameFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const dayLabelFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const dayName = (ts: number) => dayNameFmt.format(ts);
const dayLabel = (ts: number) => dayLabelFmt.format(ts);
/** How many lines of a title fit in an event this tall: beside its time and names, only its time, or (`alone`) nothing. */
const titleLines = (height: number, scale: number, timeOnly: boolean, alone = false): number => Math.max(1, Math.floor((height / scale - (alone ? 8 : timeOnly ? 24 : 40)) / 16));
/** What a block of this height has room for, at the text size in use: the title alone, with its time, or with who it is with too. */
const sizeOf = (height: number, scale: number): "xs" | "sm" | "md" => (height < 40 * scale ? "xs" : height < 72 * scale ? "sm" : "md");

/** How much of a day's working hours is booked: a bar and a few words, said in full to a screen reader. */
function Load({ of: load }: { of: DayLoad | undefined }) {
  if (!load) return null;
  return (
    <span class="day-load" title={`${load.said}, going by this schedule`}>
      <span class="load-bar" aria-hidden="true"><span class="load-fill" style={{ transform: `scaleX(${load.of > 0 ? load.booked / load.of : 0})` }} /></span>
      <span class="load-words" aria-hidden="true">{load.words}</span>
      <span class="sr-only">, {load.said}</span>
    </span>
  );
}

export function WeekGrid({ dayLine, remindSaid, days, hourPx = HOUR_PX, entries: events, toNow, overlays: items, canMoveItem, onMoveItem, marks, onOpenMark, away, onOpenAway, clash, sharedMilestones, now, hour12, readOnly, solo, draftAudience, onOpen, onOpenItem, onOpenDay, onCreate, onChange, onTimingConflict, secondClock, loads, hours, turnout, leads, labelOf, travel, whoIsAway, kept = [], rootRef, search = "", ghosts, moving, planned, onLeaveOut, taskSaid }: WeekGridProps) {
  const px = (minutes: number) => (minutes / 60) * hourPx;
  const entries = useMemo(() => (ghosts?.length ? [...events, ...ghosts] : events), [events, ghosts]);
  const proposed = useMemo(() => new Set(ghosts?.map((g) => g.id)), [ghosts]);
  /** How many events a day's column holds: what is only proposed is not one. */
  const counted = (blocks: Block<Cell>[] | undefined) => (blocks ?? []).filter((b) => b.value.occ && (!proposed.has(b.value.occ.id) || moving?.has(b.value.occ.id))).length;
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const boxRef = useRef<DOMRect | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const live = useRef<Gesture | null>(null);
  const latestEntries = useRef(entries);
  latestEntries.current = entries;
  const latestItems = useRef(items);
  latestItems.current = items;
  const today = startOfDay(now);
  /** The event a drag was given up on, and where it was in the hand. */
  const gaveUp = useRef<{ key: string; from: DOMRect } | null>(null);
  const heldAt = (id: string) => columns.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(`${id}#0`)}"]`) ?? null;
  const clearGesture = () => { live.current = null; boxRef.current = null; setGesture(null); };

  useLayoutEffect(() => {
    if (live.current?.kind === "draw") clearGesture();
  }, [readOnly, draftAudience]);

  // With taller or shorter hours the pane still begins at the same time of the day.
  const drawnAt = useRef(hourPx);
  useLayoutEffect(() => {
    const el = scroller.current, was = drawnAt.current;
    drawnAt.current = hourPx;
    if (!el || was === hourPx) return;
    if (live.current) clearGesture();
    el.scrollTop *= hourPx / was;
  }, [hourPx]);

  // Open on the working day: an hour above now when today is showing, otherwise the morning.
  const firstDay = days[0];
  useLayoutEffect(() => {
    // A pointer started on the old columns must not use their date or geometry after navigation.
    if (live.current) clearGesture();
    const el = scroller.current;
    if (!el) return;
    const minute = days.includes(today) ? Math.max(0, minuteOfDay(now) - 90) : hours ? Math.min(...days.map((d) => hours.days[new Date(d).getDay()]?.from ?? DAY_MINUTES), usualOf(hours).from) : 8 * 60;
    el.scrollTop = px(minute);
    // Only when the days shown change, or today is asked for: scrolling back while someone reads would be rude.
  }, [firstDay, days.length, toNow]);

  // A search leaves only what matches, and another week may have nothing but an evening. When none of it is in the hours on screen,
  // they go to the first of it, so that it does not look as if there was nothing. With today on screen and no search, now matters more.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || (!search && days.includes(today))) return;
    const box = el.getBoundingClientRect(), found = [...el.querySelectorAll(".ev-body[data-event]")].map((b) => b.getBoundingClientRect()), [to] = found;
    if (!to || box.height <= 0 || found.some((r) => r.bottom > box.top && r.top < box.bottom)) return;
    el.scrollTop += to.top - box.top - px(30);
    // When a search or the days change, never while someone reads.
  }, [search, firstDay, days.length]);

  // Blocks to choose from start in the morning, wherever the grid was: from the first one's half hour on.
  const firstPlanned = planned?.length ? Math.min(...planned.map((g) => minuteOfDay(g.start))) : null;
  useLayoutEffect(() => { if (firstPlanned !== null && scroller.current) scroller.current.scrollTop = px(Math.max(0, firstPlanned - 30)); }, [firstPlanned]);

  /** The day column and the minute under a pointer, or null when the days are not laid out. */
  const locate = (x: number, y: number, cached?: DOMRect | null): { day: number; minute: number } | null => {
    if (!days.length) return null;
    const box = cached ?? columns.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return null;
    const index = Math.min(days.length - 1, Math.max(0, Math.floor(((x - box.left) / box.width) * days.length)));
    const minute = Math.min(DAY_MINUTES, Math.max(0, ((y - box.top) / hourPx) * 60));
    const day = days[index];
    if (day === undefined) return null;
    return { day, minute };
  };

  const begin = (g: Gesture, box: DOMRect | null) => {
    if (live.current) return;
    boxRef.current = box; live.current = g; setGesture(g);
  };

  // A layout effect, not a passive one: a passive effect runs after the next paint, and a quick click releases before
  // then, so its pointerup was never heard (the event did not open and the drag stayed armed).
  useLayoutEffect(() => {
    if (!gesture) return;
    const el = scroller.current;
    // The hours go on while what is dragged is held near the top or the bottom of them, and it goes with them.
    const edge = edgeScroll(() => {});
    let last: PointerEvent | null = null;
    // However they were scrolled, by that or by the wheel, another hour is under the pointer now.
    const scrolled = () => { boxRef.current = null; if (last) move(last); };
    const move = (e: PointerEvent) => {
      const g = live.current;
      if (!g || e.pointerId !== g.pointerId) return;
      last = e;
      const far = g.live || Math.hypot(e.clientX - g.x, e.clientY - g.y) >= SLOP;
      if (!far) return;
      boxRef.current ??= columns.current?.getBoundingClientRect() ?? null;
      const at = locate(e.clientX, e.clientY, boxRef.current);
      if (!at) return;
      if (el && !(g.kind === "move" ? isWholeDays(g.base) : g.kind === "item" && !isTimed(g.base))) edge.over(e.clientX, e.clientY, [{ el, axis: "y" }]);
      let next: Gesture;
      if (g.kind === "move") {
        const start = atMinute(at.day, Math.round(at.minute)) - g.grab;
        // Whole days go from day to day, whatever the height of the pointer.
        const value = isWholeDays(g.base) ? movedDays(g.base, daysBetween(g.base.start + g.grab, at.day)) : moved(g.base, startOfDay(start), minuteOfDay(start), STEP);
        if (g.live && value.start === g.value.start && value.end === g.value.end) return;
        next = { ...g, live: true, value };
      } else if (g.kind === "item") {
        const start = isTimed(g.base) ? atMinute(at.day, Math.round(at.minute)) - g.grab : addDays(at.day, -g.grab);
        const to = dropAt(g.base, startOfDay(start), minuteOfDay(start), STEP);
        if (g.live && to.day === g.to.day && to.time === g.to.time) return;
        next = { ...g, live: true, to };
      } else if (g.kind === "resize") {
        // The end is counted from the day the event starts, so it can be dragged into the next days but not before its start.
        const startDay = startOfDay(g.base.start);
        const daysOn = Math.max(0, Math.round((at.day - startDay) / (DAY_MINUTES * MINUTE)));
        const value = daysOn === 0 ? resized(g.base, at.minute, STEP) : { ...g.base, end: atMinute(addDays(startDay, daysOn), snap(at.minute, STEP)) };
        if (g.live && value.start === g.value.start && value.end === g.value.end) return;
        next = { ...g, live: true, value };
      } else {
        const m = snap(at.minute, STEP);
        const from = Math.min(g.anchor, m);
        const to = Math.max(g.anchor, m);
        if (g.live && from === g.from && to === g.to) return;
        next = { ...g, live: true, from, to };
      }
      live.current = next;
      setGesture(next);
    };
    const finish = (commit: boolean) => {
      const g = live.current, back = !commit && (g?.kind === "move" || g?.kind === "item") && g.live ? heldAt(g.id)?.getBoundingClientRect() : undefined;
      if (g && "id" in g && back) gaveUp.current = { key: g.id, from: back };
      clearGesture();
      if (!g || !commit) return;
      if (g.kind === "draw") {
        // A click is an hour from where it landed; a drag is what was drawn, never shorter than a step.
        const from = g.live ? g.from : Math.min(g.anchor, DAY_MINUTES - 60);
        const to = g.live ? Math.max(g.to, g.from + STEP) : from + 60;
        const span = { start: atMinute(g.day, from), end: atMinute(g.day, Math.min(to, DAY_MINUTES)) };
        if (g.live) onCreate(span); else onCreate(span, true);
      } else if (!g.live) {
        if (g.kind === "move") onOpen(g.id);
        else if (g.kind === "item") onOpenItem(g.base, g.el);
      } else if (g.kind === "item") {
        // The app, or a teammate, may have moved it while the pointer was held: what is let go now was aimed at the old place.
        const current = latestItems.current.find((i) => i.id === g.id);
        if (current?.day === g.base.day && current.start === g.base.start) onMoveItem?.(current, g.to);
      } else if (g.value.start !== g.base.start || g.value.end !== g.base.end) {
        // A collaborator may change the time or remove edit access while the pointer is held.
        const current = latestEntries.current.find(entry => entry.id === g.id);
        if (current && !current.readOnly) {
          if (current.value.start === g.base.start && current.value.end === g.base.end) onChange(g.id, g.value);
          else onTimingConflict?.(current, "changed-during-drag");
        }
      }
    };
    const up = (e: PointerEvent) => {
      if (live.current?.pointerId !== e.pointerId) return;
      // The last preview may have been drawn in a different slot from where the pointer landed.
      move(e);
      finish(true);
    };
    const cancel = (e: PointerEvent) => { if (live.current?.pointerId === e.pointerId) finish(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") finish(false); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    el?.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      boxRef.current = null;
      edge.stop();
      el?.removeEventListener("scroll", scrolled);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
    // The listeners live for the whole gesture and read it from the ref.
  }, [gesture !== null]);
  useLayoutEffect(() => { const g = gaveUp.current; gaveUp.current = null; if (g) goesHome(heldAt(g.key), g.from); }, [gesture !== null]);

  // What the grid shows: the entries, with the one being dragged at where it would land.
  const shown = useMemo(() => {
    if (!gesture || gesture.kind === "draw" || gesture.kind === "item" || !gesture.live) return entries;
    return entries.map((e) => (e.id === gesture.id ? { ...e, value: gesture.value } : e));
  }, [entries, gesture]);

  // The same for another app's date.
  const overlays = useMemo(() => (gesture?.kind === "item" && gesture.live ? items.map((i) => (i.id === gesture.id ? movedItem(i, gesture.to) : i)) : items), [items, gesture]);
  const overlaysByDay = useMemo(() => days.map((d) => overlaysOnDay(overlays, d)), [days, overlays]);
  // A day on its own has room for all of them.
  const allDay = useMemo(() => overlaysByDay.map((x) => (days.length > 1 ? folded(x.allDay) : x.allDay)), [overlaysByDay]);
  const sharedByDay = useMemo(() => days.map(d => sharedMilestones?.filter(item => item.day === dayKey(d)) ?? []), [days, sharedMilestones]);
  const bars = useMemo(() => barsOf(shown, days), [shown, days]), barRows = bars.reduce((n, b) => Math.max(n, b.row + 1), 0);
  const anyAllDay = bars.length > 0 || !!sharedMilestones?.length || allDay.some(x => x.length > 0);
  const scale = useTextScale();
  const layouts = useMemo(() => {
    const shownCells: Entry<Cell>[] = shown.filter((o) => !isWholeDays(o.value)).map((o) => {
      const way = proposed.has(o.id) ? null : travel?.(o) ?? null;
      return { id: o.id, value: { ...withTravel({ start: o.value.start, end: o.value.end }, way), occ: o, ...(way ? { way } : {}) } };
    });
    const markCells: Entry<Cell>[] = (marks ?? []).map((m) => ({ id: m.id, value: { start: m.start, end: m.end, mark: m } }));
    return days.map((d, i) => {
      const timedCells: Entry<Cell>[] = (overlaysByDay[i]?.timed ?? []).map((it) => ({ id: it.id, value: { start: it.start, end: it.end, item: it } }));
      const awayCells: Entry<Cell>[] = awayOnDay(away ?? [], d).map((a) => ({ id: a.key, value: { start: a.start, end: a.end, away: a } }));
      // The way to an event keeps its lane free, and the block itself is as long as the event. On a day it only sets out or comes home, nothing is drawn.
      return layoutDay([...shownCells, ...timedCells, ...markCells, ...awayCells], d).flatMap((b) => {
        const own = b.value.way && b.value.occ?.value, span = own ? spanInDay(own, d) : null;
        return !own ? [b] : !span ? [] : [{ ...b, ...span, lead: span.from - b.from, tail: b.to - span.to, continuesBefore: own.start < d, continuesAfter: own.end > addDays(d, 1) }];
      });
    });
  }, [days, shown, overlaysByDay, marks, away, travel, proposed]);

  const other = secondClock?.choice ?? null;
  const plan = useMemo(() => (other ? planColumn(days, other.zone, hour12) : null), [days, other, hour12]);
  // An event that is added, moved or deleted goes there (motion.md, useListMotion); other days settle in place, with their
  // heads. Read from the entries and not from `shown`: a drag draws itself, and nothing may slide under the pointer.
  const head = useRef<HTMLDivElement>(null);
  const daysShown = `${firstDay ?? ""}/${days.length}`;
  const timed = useMemo(() => days.flatMap((d) => overlaysOnDay(items, d).timed), [days, items]);
  useListMotion(columns, [...entries.map((e) => e.id), ...timed.map((it) => it.id), ...(marks ?? []).map((m) => m.id), ...(away ?? []).map((a) => a.key)], { view: `${daysShown}/${search}`, layout: placeSig(entries, timed) });
  // After the list's own settle, so it takes its place: the lines of the grid stay, so they dim and never go blank.
  useSettle(columns, daysShown, REPLACED);
  useSettle(head, daysShown, REPLACED);
  // Other apps' dates over the grid (a to-do from Notes, a task that is due): asked for or put away in Show, the first one opens
  // the line for them and the hours slide down for it; the ones beside it stay where they are.
  const allDayRoom = useRef<HTMLDivElement>(null);
  const allDayKeys = allDay.flatMap((x, i) => x.map((it) => `${days[i]}/${it.id}`));
  useListMotion(allDayRoom, allDayKeys, { view: daysShown, selector: ".allday-cell > button.ov-chip" });
  useMakesRoom(allDayRoom, anyAllDay ? "days" : "");
  const flipKey = countedKeys();

  // The grid is one Tab stop: the event last focused, else what is on now or next today, else the first shown.
  const [stop, setStop] = useState<string | null>(null);
  const cellKey = (v: Cell, day: number) => `${v.item?.id ?? v.mark?.id ?? v.away?.key ?? v.occ?.id}@${day}`;
  const cells = layouts.flatMap((blocks, col) => [...blocks].sort((a, b) => a.from - b.from || a.column - b.column)
    .map((b) => ({ key: cellKey(b.value, days[col] ?? 0), col, from: b.from, to: b.to })));
  const todays = cells.filter((c) => days[c.col] === today);
  const tabStop = cells.some((c) => c.key === stop) ? stop : (todays.find((c) => c.to > minuteOfDay(now)) ?? todays[0] ?? cells[0])?.key;
  const stepTo = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const at = cells.find((c) => c.key === (e.target as HTMLElement).dataset?.cell);
    if (!at) return;
    const day = cells.filter((c) => c.col === at.col);
    let to: typeof at | undefined;
    const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (side) {
      for (let col = at.col + side; !to && col >= 0 && col < days.length; col += side) {
        to = cells.filter((c) => c.col === col).sort((a, b) => Math.abs(a.from - at.from) - Math.abs(b.from - at.from))[0];
      }
    } else {
      const next = listStep(e.key, day.indexOf(at), day.length);
      if (next === null) return;
      to = day[next];
    }
    e.preventDefault(); // at an edge too: the arrow must not scroll the hours away from the event
    if (to) columns.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(to.key)}"]`)?.focus(BY_KEY);
  };
  const stopProps = (v: Cell, day: number) => {
    const key = cellKey(v, day);
    return { "data-cell": key, tabIndex: key === tabStop ? 0 : -1, onFocus: () => setStop(key) };
  };

  // An event moved or made longer from the keyboard stays in sight: the hours follow it, as they do under a pointer's drag.
  const nudged = useRef<{ id: string; end: boolean; at: number } | null>(null);
  useLayoutEffect(() => {
    const n = nudged.current, el = scroller.current, v = n && entries.find((o) => o.id === n.id)?.value;
    nudged.current = null;
    if (!n || !el || !v || Date.now() - n.at > 2000) return; // a later change, by somebody else, scrolls nothing
    const top = px(minuteOfDay(v.start)), bottom = Math.min(px(DAY_MINUTES), top + px((v.end - v.start) / MINUTE));
    if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    if (!n.end && top < el.scrollTop) el.scrollTop = top;
  }, [entries]);

  const nudge = (e: KeyboardEvent, entry: Occurrence, locked: boolean) => {
    if (locked || !e.altKey || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!dir && !side) return;
    e.preventDefault();
    nudged.current = { id: entry.id, end: e.shiftKey, at: Date.now() };
    const v = entry.value;
    const day = startOfDay(v.start);
    if (e.shiftKey) {
      if (!dir) return;
      const end = v.end + dir * STEP * MINUTE;
      if (end > v.start) onChange(entry.id, { ...v, end });
      return;
    }
    if (side) {
      if (v.repeat && v.repeat !== "none") {
        onChange(entry.id, moved(v, addDays(day, side), minuteOfDay(v.start), STEP));
        return;
      }
      // A day-only nudge keeps the one-off event's clock exactly; it is not a drop on the grid.
      const next = new Date(v.start);
      const start = next.setDate(next.getDate() + side);
      if (minuteOfDay(start) !== minuteOfDay(v.start)) {
        onTimingConflict?.(entry, "missing-clock");
        return;
      }
      onChange(entry.id, { ...v, start, end: start + (v.end - v.start) });
      return;
    }
    const minute = minuteOfDay(v.start) + dir * STEP;
    if (minute >= 0 && minute < DAY_MINUTES) onChange(entry.id, moved(v, day, minute, STEP));
  };

  const movable = (it: OverlayItem): boolean => !!onMoveItem && !!canMoveItem?.(it);
  /** What makes a date of another app one that can be moved: the pointer, and the arrows an event has. A press still opens it. */
  const moves = (it: OverlayItem, day: number) => (!movable(it) ? { onClick: (e: { currentTarget: HTMLElement }) => onOpenItem(it, e.currentTarget) } : {
    // The name keepFocus.ts finds it by, once an arrow took it to another day.
    "data-moves": "", "data-event": it.id,
    "aria-keyshortcuts": isTimed(it) ? MOVE_KEYS : "Alt+ArrowLeft Alt+ArrowRight",
    onPointerDown: (e: PointerEvent & { currentTarget: HTMLElement }) => {
      if (e.button !== 0 || e.ctrlKey) return;
      const box = columns.current?.getBoundingClientRect() ?? null, at = locate(e.clientX, e.clientY, box);
      const grab = isTimed(it) ? (at ? Math.max(0, atMinute(at.day, Math.round(at.minute)) - it.start) : 0) : Math.max(0, daysBetween(dayFromKey(it.day) ?? day, at?.day ?? day));
      begin({ kind: "item", pointerId: e.pointerId, id: it.id, base: it, el: e.currentTarget, grab, x: e.clientX, y: e.clientY, live: false, to: { day: it.day } }, box);
    },
    onClick: (e: MouseEvent & { currentTarget: HTMLElement }) => { if (e.detail === 0) onOpenItem(it, e.currentTarget); },
    onKeyDown: (e: KeyboardEvent) => {
      if (!e.altKey || e.shiftKey || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!side && !(dir && isTimed(it))) return;
      e.preventDefault();
      const to = stepAt(it, side, dir, STEP);
      if (to) onMoveItem?.(it, to);
    },
  });
  const itemHint = (it: OverlayItem): string => (movable(it) ? `Drag it to another day, or ${moveHint().replace(/^M/, "m")}` : `Open in ${overlayApp(it)}`);

  const block = (b: Block<Cell> & { lead?: number; tail?: number }, day: number) => {
    if (b.value.item) return itemBlock(b as Block<Cell> & { value: Cell & { item: OverlayItem } }, day);
    if (b.value.mark) return markBlock(b, b.value.mark, day);
    if (b.value.away) return awayBlock(b, b.value.away, day);
    const occ = b.value.occ;
    if (!occ) return null;
    const clashes = clash?.get(occ.id);
    const v = occ.value;
    const locked = occ.readOnly;
    const ghost = proposed.has(occ.id), goes = ghost && !!moving?.has(occ.id);
    const task = ghost ? null : taskSaid?.(occ) ?? null;
    const status = statusOf(v, now);
    const height = Math.max(px(b.to - b.from), 22);
    const size = sizeOf(height, scale);
    const dragging = gesture && gesture.kind !== "draw" && gesture.live && gesture.id === occ.id;
    const people = 1 + v.attendees.length;
    const time = rangeLabel(v.start, v.end, hour12);
    const who = turnout?.(occ);
    const asks = !!who?.asks && status !== "past";
    const cant = who?.mine?.answer === "no";
    const coming = who && who.coming !== null && hasOthers(who) ? `${who.coming} coming` : null;
    // The marks are drawn as icons; what they mean is in the label, so the grid never says it with a symbol alone.
    const leading = status !== "past" && !!leads?.(occ), label = labelOf?.(occ);
    const { way } = b.value, where = whereOf(v);
    const bell = ghost || status === "past" ? null : remindSaid?.(occ) ?? null;
    const said = [labelSaid(label), where ? `at ${where}` : null, way ? waySaid(v, way, hour12) : null, leading ? "you lead this one" : null, repeatSaid(v), occ.private ? "only you can see it" : null, v.live ? "live in Mini" : null, bell?.toLowerCase() ?? null, task?.words.toLowerCase() ?? null, other ? spanIn(v, other, hour12) : null, coming, cant ? CANT.toLowerCase() : null, asks && who ? askSaid(who) : null, clashes ? `${clashes.charAt(0).toLowerCase()}${clashes.slice(1)}` : null].filter(Boolean);
    const marks = [repeatSaid(v), occ.private ? "Only me" : null, v.live ? "Live in Mini" : null].filter(Boolean);
    return (
      <div
        key={`${occ.id}@${day}`}
        data-flip-key={flipKey(occ.id)}
        class={`ev ${v.kind} ${status} ${size}${ghost ? " proposed" : ""}${cant ? " cant" : ""}${label ? " labelled" : ""}${dragging ? " dragging" : ""}${b.continuesBefore ? " from-before" : ""}${b.continuesAfter ? " runs-on" : ""}`}
        style={{ ...paint(label), top: px(b.from), height, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%`, "--lines": titleLines(height, scale, size !== "md"), "--lines-narrow": titleLines(height, scale, false, true) }}
      >
        <button
          type="button"
          class="ev-body"
          data-event={occ.eventId}
          data-occ={ghost ? undefined : occ.id}
          {...stopProps(b.value, day)}
          aria-label={goes ? `New time for ${v.title}, ${dayLabel(v.start)}, ${time}, not moved yet. Delete leaves it where it is` : ghost ? `Proposed time for ${v.title}, ${dayLabel(v.start)}, ${time}, not added yet. Delete leaves it out` : `${v.title}, ${kindSaid(v)}, ${dayLabel(v.start)}, ${time}${status === "live" ? ", happening now" : ""}${said.length ? `, ${said.join(", ")}` : ""}`}
          aria-keyshortcuts={goes ? "Delete" : locked ? undefined : ghost ? `${MOVE_KEYS} Delete` : `${MOVE_KEYS} Alt+Shift+ArrowUp Alt+Shift+ArrowDown`}
          title={[label ? `Label: ${label.name}` : "", clashes, locked ? "" : ghost ? moveHint() : `${moveHint()}. ${lengthHint()}`].filter(Boolean).join(". ") || undefined}
          onPointerDown={(e) => {
            // On a Mac a press with Control is a right-click: it opens the menu.
            if (e.button !== 0 || e.ctrlKey) return;
            if (locked) return;
            const box = columns.current?.getBoundingClientRect() ?? null;
            const at = locate(e.clientX, e.clientY, box);
            // How far into the event it was grabbed (in ms), so it does not jump to the pointer, on whichever day of it.
            const grab = at ? Math.max(0, atMinute(at.day, Math.round(at.minute)) - v.start) : 0;
            begin({ kind: "move", pointerId: e.pointerId, id: occ.id, base: v, grab, x: e.clientX, y: e.clientY, live: false, value: v }, box);
          }}
          onClick={(e) => { if (locked || e.detail === 0) onOpen(occ.id); }}
          onKeyDown={(e) => {
            if (ghost && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); onLeaveOut?.(occ.id); return; }
            if (ghost && e.shiftKey) return; // how long it is belongs to the panel
            nudge(e, occ, locked);
          }}
        >
          <span class="ev-title">
            <Icon name={ghost && !goes ? "kanban" : iconFor(v)} size={12} /><span class="t">{v.title}</span>
            {!ghost && (occ.repeating || occ.private || v.live || bell || task || clashes || (asks && size !== "md")) && (
              <span class="marks" aria-hidden="true">
                {occ.repeating && <Icon name="sync" size={12} />}
                {occ.private && <Icon name="lock" size={12} />}
                {v.live && <Icon name="play" size={12} />}
                {bell && <span class="task-mark" title={bell}><Icon name="bell" size={12} /></span>}
                {clashes && <ClashMark words={clashes} />}
                {task && <span class="task-mark" title={task.words}><Icon name={task.done ? "check" : "kanban"} size={12} /></span>}
                {asks && who && size !== "md" && <span class="ask-mark" title={askWords(who)}><Icon name="mail" size={12} /></span>}
              </span>
            )}
          </span>
          <span class="ev-time">{time}{cant && size !== "md" ? " · Can’t come" : ""}{where && size === "sm" && !ghost ? ` · ${where}` : ""}</span>
          {size === "md" && asks && who && <span class="ev-ask"><Icon name="mail" size={12} /><span class="t">{askWords(who)}</span></span>}
          {ghost && size === "md" && <span class="ev-meta">{goes ? "Not moved yet" : "Proposed"}</span>}
          {task && size === "md" && <span class="ev-meta task-said">{task.words}</span>}
          {size === "md" && !ghost && where && <span class="ev-meta ev-where"><Icon name="map" size={11} /><span class="t">{where}</span></span>}
          {size === "md" && !ghost && <span class="ev-meta">{[status === "live" ? "Live now" : null, label?.name, leading ? YOU_LEAD : null, cant ? CANT : null, coming, solo && people === 1 ? null : `${v.host.name}${people > 1 ? ` + ${people - 1}` : ""}`, ...marks].filter(Boolean).join(" · ")}</span>}
        </button>
        {way && <TravelStretch span={v} way={way} lead={px(b.lead ?? 0)} tail={px(b.tail ?? 0)} scale={scale} hour12={hour12} onOpen={() => onOpen(occ.id)} />}
        {/* A short event, or one beside another, has no room for its hours, and they are what a drag is about. */}
        {dragging && (size === "xs" || b.columns > 1) && <span class="drag-time" aria-hidden="true">{time}</span>}
        {!locked && !ghost && !b.continuesAfter && (
          <div
            class="ev-grip"
            aria-hidden="true"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              const box = columns.current?.getBoundingClientRect() ?? null;
              begin({ kind: "resize", pointerId: e.pointerId, id: occ.id, base: v, x: e.clientX, y: e.clientY, live: false, value: v }, box);
            }}
          />
        )}
      </div>
    );
  };

  /** An item from another app: outlined, and not an event. A click opens it where it lives. */
  const itemBlock = (b: Block<Cell> & { value: Cell & { item: OverlayItem } }, day: number) => {
    const it = b.value.item;
    const height = Math.max(px(b.to - b.from), 22);
    const size = sizeOf(height, scale);
    if (it.start === undefined || it.end === undefined) return null;
    const time = rangeLabel(it.start, it.end, hour12);
    return (
      <div
        key={`${it.id}@${day}`}
        data-flip-key={flipKey(it.id)}
        class={`ev ov ${it.source} ${size}${gesture?.kind === "item" && gesture.live && gesture.id === it.id ? " dragging" : ""}${b.continuesBefore ? " from-before" : ""}${b.continuesAfter ? " runs-on" : ""}`}
        style={{ top: px(b.from), height, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` }}
      >
        <button type="button" class="ov-body" data-event={it.id} {...stopProps(b.value, day)} aria-label={itemLabel(it, time)} title={itemHint(it)} {...moves(it, day)}>
          <span class="ev-title"><Icon name={overlayIcon(it)} size={12} /><span class="t">{it.title}</span></span>
          <span class="ev-time">{time}</span>
          {size === "md" && <span class="ev-meta">{overlayApp(it)}{it.detail ? ` · ${it.detail}` : ""}</span>}
        </button>
      </div>
    );
  };

  /** A time that is only asked about: outlined and dashed like what is no event, with the words that say so. */
  const markBlock = (b: Block<Cell>, m: TimeMark, day: number) => {
    const height = Math.max(px(b.to - b.from), 22);
    const size = sizeOf(height, scale), time = rangeLabel(m.start, m.end, hour12);
    return (
      <div key={`${m.id}@${day}`} data-flip-key={flipKey(m.id)} class={`ev ov possible ${size}${b.continuesBefore ? " from-before" : ""}${b.continuesAfter ? " runs-on" : ""}`}
        style={{ top: px(b.from), height, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` }}>
        <button type="button" class="ov-body" data-event={m.question} {...stopProps(b.value, day)} aria-label={`${m.title}, ${dayLabel(m.start)}, ${time}, ${m.spoken}`} title={m.said} onClick={() => onOpenMark?.(m.question)}>
          <span class="ev-title"><Icon name="cal" size={12} /><span class="t">{m.title}?</span></span>
          <span class="ev-time">{size === "md" ? time : m.said}</span>
          {size === "md" && <span class="ev-meta">{m.said}</span>}
        </button>
      </div>
    );
  };

  /** How many whole-day events are on in a column. */
  const wholeOn = (i: number) => bars.filter((b) => b.from <= i && i <= b.to).length;

  /** An event of whole days: one bar over its days. It opens as any event does, and goes to another day by dragging or with the arrows. */
  const wholeBar = ({ o, from, to, row, before, after }: Bar) => {
    const v = o.value, locked = o.readOnly, who = turnout?.(o), cant = who?.mine?.answer === "no", label = labelOf?.(o);
    const dragging = gesture?.kind === "move" && gesture.live && gesture.id === o.id;
    const bell = v.end > now ? remindSaid?.(o) ?? null : null;
    const more = [labelSaid(label), repeatSaid(v), bell?.toLowerCase() ?? null, o.private ? "only you can see it" : null, cant ? CANT.toLowerCase() : null, who?.asks && v.end > now ? askSaid(who) : null].filter(Boolean).join(", ");
    return (
      <button key={o.id} type="button" class={`whole-ev ${v.kind} ${statusOf(v, now)}${cant ? " cant" : ""}${label ? " labelled" : ""}${dragging ? " dragging" : ""}${before ? " from-before" : ""}${after ? " runs-on" : ""}`}
        style={{ ...paint(label), gridColumn: `${from + 1} / ${to + 2}`, gridRow: row + 1 }} data-event={o.eventId} data-occ={o.id}
        aria-label={`${v.title}, ${KIND_LABEL[v.kind]}, ${dayLabel(v.start)}, ${wholeSaid(v)}${more ? `, ${more}` : ""}`}
        aria-keyshortcuts={locked ? undefined : "Alt+ArrowLeft Alt+ArrowRight"} title={locked ? `${v.title}${label ? `. Label: ${label.name}` : ""}` : `${v.title}.${label ? ` Label: ${label.name}.` : ""} Move it to another day with ${formatShortcut("Alt+ArrowLeft")} or ${formatShortcut("Alt+ArrowRight")}`}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.ctrlKey || locked) return;
          const box = columns.current?.getBoundingClientRect() ?? null, at = locate(e.clientX, e.clientY, box);
          begin({ kind: "move", pointerId: e.pointerId, id: o.id, base: v, grab: at ? at.day - v.start : 0, x: e.clientX, y: e.clientY, live: false, value: v }, box);
        }}
        onClick={(e) => { if (locked || e.detail === 0) onOpen(o.id); }}
        onKeyDown={(e) => {
          if (locked || !e.altKey || e.shiftKey || e.isComposing || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          onChange(o.id, movedDays(v, e.key === "ArrowLeft" ? -1 : 1));
        }}>
        {v.kind !== "meeting" && <Icon name={KIND_ICON[v.kind]} size={11} />}<span class="t">{v.title}</span>
        {(o.repeating || o.private || bell) && <span class="marks" aria-hidden="true">{bell && <Icon name="bell" size={10} />}{o.repeating && <Icon name="sync" size={10} />}{o.private && <Icon name="lock" size={10} />}</span>}
      </button>
    );
  };

  /** The person's own event in another workspace: never dragged, a press says where it lives. */
  const awayBlock = (b: Block<Cell>, a: AwayItem, day: number) => {
    const height = Math.max(px(b.to - b.from), 22), size = height < 40 ? "xs" : height < 72 ? "sm" : "md";
    return (
      <div key={`${a.key}@${day}`} data-flip-key={flipKey(a.key)} class={`ev elsewhere-ev ${size}${b.continuesBefore ? " from-before" : ""}${b.continuesAfter ? " runs-on" : ""}`}
        style={{ top: px(b.from), height, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%`, "--lines": titleLines(height, scale, size !== "md"), "--lines-narrow": titleLines(height, scale, false, true) }}>
        <AwayBlock item={a} size={size} day={dayLabel(a.start)} now={now} hour12={hour12} clash={clash?.get(a.key)} stop={stopProps(b.value, day)} onOpen={onOpenAway} />
      </div>
    );
  };

  const itemLabel = (it: OverlayItem, when: string) =>
    `${it.title}, from ${overlayApp(it)}${it.detail ? `, ${it.detail}` : ""}, ${when}, not an event of this schedule. ${movable(it) ? "It can be moved from here" : `Opens in ${overlayApp(it)}`}`;

  /** A column in words: the date, whether it is today, and how many events are on it, which the header row only draws. */
  const keptDays = useMemo(() => days.map((d) => keptOn(kept, d)), [days, kept]);
  const columnLabel = (d: number, i: number) => {
    const n = counted(layouts[i]) + wholeOn(i);
    return `${dayLabel(d)}${d === today ? ", today" : ""}${n > 0 ? `, ${n} ${n === 1 ? "event" : "events"}` : ""}${keptDays[i]?.length ? `, ${keptSaid(keptDays[i] ?? [], hour12)}` : ""}`;
  };

  return (
    <div class={`grid${plan ? " two-clocks" : ""}`} role="group" aria-label={days.length === 1 ? "Day" : "Week"} ref={rootRef} onKeyDown={stepTo}>
      <div class={`grid-head${loads ? " with-loads" : ""}`} ref={head}>
        <div class="gutter">{secondClock && <ClockHead clock={secondClock} />}</div>
        {/* Hidden from screen readers: each column below says its own date, today and its count. The second clock's button stays. */}
        {days.map((d, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: D opens the day the keyboard is on (keys.ts).
          <div key={d} class={`day-head${d === today ? " today" : ""}${onOpenDay ? " opens" : ""}`} aria-hidden="true" title={onOpenDay ? `Open ${dayLabel(d)} (D)` : undefined} onClick={onOpenDay && (() => onOpenDay(d))}>
            <span class="dow">{dayName(d)}</span>
            <span class="dom">{new Date(d).getDate()}</span>
            {(() => {
              const n = counted(layouts[i]) + wholeOn(i);
              return n > 0 && <span class="day-count" title={`${n} ${n === 1 ? "event" : "events"}`}><RollingNumber value={n} /></span>;
            })()}
            {loads && <Load of={loads.days.find((l) => l.day === d)} />}
          </div>
        ))}
      </div>
      {loads?.said && <p class="load-said">{loads.said}</p>}
      {dayLine && (
        // biome-ignore lint/a11y/useSemanticElements: a row of the grid, not a set of fields
        <div class={`day-lines${days.length === 1 ? " one" : ""}`} role="group" aria-label="Your line for each day">
          <div class="gutter" />
          {days.map((d, i) => <div key={d} class="day-line-at">{dayLine(d, days.length > 1 && i >= days.length / 2)}</div>)}
        </div>
      )}
      {whoIsAway}
      <div ref={allDayRoom}>{anyAllDay && (
        <div class="grid-allday" role="group" aria-label={bars.length > 0 ? "All day" : "All day, from other apps"}>
          <div class="gutter"><span class="allday-label">All day</span></div>
          <div class="allday-days" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
          {bars.map(wholeBar)}
          {days.map((d, i) => (
            <div key={d} class="allday-cell" style={{ gridColumn: i + 1, gridRow: `1 / ${barRows + 2}`, paddingTop: barRows ? `calc(${barRows} * var(--whole-row) + 3px)` : undefined /* style-ok: under the whole days, with the cell's own 3px */ }} {...(sharedByDay[i]?.length || allDay[i]?.length ? { role: "group", "aria-label": dayLabel(d) } : {})}>
              {(sharedByDay[i] ?? []).map(item =>
                <span key={item.shareId} class="ov-chip portfolio-milestone" data-shared-day={item.day} title={`Shared milestone · ${item.projectLabel}: ${item.title}`}>
                  <Icon name="flag" size={12} />
                  <span class="ms-words"><span class="t ms-from"><span class="sr-only">Shared milestone · </span>{item.projectLabel}<span class="sr-only">: </span></span><span class="t">{item.title}</span></span>
                </span>
              )}
              {(allDay[i] ?? []).map((it) => (
                <button key={it.id} type="button" class={`ov-chip ${it.source}${gesture?.kind === "item" && gesture.live && gesture.id === it.id ? " dragging" : ""}`} aria-label={itemLabel(it, dayLabel(d))} title={it.source === "notes" || it.source === "app" ? `${it.title}${it.detail ? ` · ${it.detail}` : ""} · ${itemHint(it)}` : itemHint(it)} {...moves(it, d)}>
                  <Icon name={overlayIcon(it)} size={12} /><span class="t">{it.title}</span>
                </button>
              ))}
            </div>
          ))}
          </div>
        </div>
      )}</div>
      {other && plan && plan.own.length > 0 && (
        <p class="clock-shift">Clocks change this week. On {listWords(plan.own.map((o) => dayName(o.day)))}, the times in {other.name} are written in the day itself.</p>
      )}
      {/* It scrolls: with nothing in it to stop at, no key could reach the hours out of sight. */}
      <div class="grid-scroll" ref={scroller} {...(cells.length ? {} : { tabIndex: 0, role: "group", "aria-label": "Hours, nothing planned" })}>
        <div class="grid-body" style={{ height: px(DAY_MINUTES), "--hour": `${hourPx}px` }}>
          <div class="gutter" aria-hidden="true">
            {HOURS.map((h) => h > 0 && <span key={h} class="hour" style={{ top: px(h * 60) }}>{clock(atMinute(today, h * 60), hour12)}</span>)}
            {plan && <ZoneHours labels={plan.gutter} hourPx={hourPx} />}
          </div>
          <div class={`cols${gesture?.live ? " busy" : ""}`} ref={columns} style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((d, i) => (
              <div
                key={d}
                class={`col${d === today && days.length > 1 ? " today" : ""}`}
                role="group"
                aria-current={d === today ? "date" : undefined}
                aria-label={columnLabel(d, i)}
                data-day={dayKey(d)}
                onPointerDown={(e) => {
                  if (readOnly || e.button !== 0 || e.target !== e.currentTarget) return;
                  const box = columns.current?.getBoundingClientRect() ?? null;
                  const at = locate(e.clientX, e.clientY, box);
                  if (!at) return;
                  const anchor = snap(at.minute, STEP);
                  begin({ kind: "draw", pointerId: e.pointerId, day: d, anchor, x: e.clientX, y: e.clientY, live: false, from: anchor, to: anchor }, box);
                }}
              >
                {hours && restOf(hours, new Date(d).getDay()).map((r) => <div key={`rest/${r.from}`} class="rest" style={{ top: px(r.from), height: px(r.to - r.from) }} aria-hidden="true" />)}
                {plan && <ZoneHours own labels={plan.own.find((o) => o.day === d)?.labels ?? []} hourPx={hourPx} />}
                {moving && [...moving].map(([id, was]) => {
                  // Where it is now, under the dashed one: only a trace, which what is really there covers.
                  const part = spanInDay(was, d);
                  return part && <div key={`was ${id}`} class="ev-was" aria-hidden="true" style={{ top: px(part.from), height: px(part.to - part.from) }} />;
                })}
                {keptDays[i]?.map((s) => <KeptBand key={`${s.time.id}${s.start}`} span={s} top={px(minuteOfDay(s.start))} height={px((s.end === addDays(d, 1) ? DAY_MINUTES : minuteOfDay(s.end)) - minuteOfDay(s.start))} />)}
                {(layouts[i] ?? []).map((b) => block(b, d))}
                {planned?.filter((g) => startOfDay(g.start) === d).map((g) => (
                  <div key={g.id} class="ev ghost" style={{ top: px(minuteOfDay(g.start)), height: px((g.end - g.start) / MINUTE), left: 0, width: "100%" }}>
                    <span class="ev-title"><span class="t">{g.title}</span></span>
                    {g.end - g.start >= 60 * MINUTE && <span class="ev-time">{rangeLabel(g.start, g.end, hour12)}</span>}
                  </div>
                ))}
                {gesture?.kind === "draw" && gesture.live && gesture.day === d && (
                  <div class="ev ghost" style={{ top: px(gesture.from), height: Math.max(px(gesture.to - gesture.from), 14), left: 0, width: "100%" }}>
                    <span class="ev-time">{rangeLabel(atMinute(d, gesture.from), atMinute(d, Math.max(gesture.to, gesture.from + STEP)), hour12)}</span>
                  </div>
                )}
                {d === today && <div class="now" style={{ top: px(minuteOfDay(now)) }} aria-hidden="true" />}
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Only while the keyboard is on an event it can move (styles.css). Said to assistive tech by the event itself. */}
      {!readOnly && <p class="keys-line" aria-hidden="true">{moveHint()}. {lengthHint()}.</p>}
    </div>
  );
}
