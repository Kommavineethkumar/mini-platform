// The menu of one event, wherever it stands: in the week, the day, the month or the agenda. Another day in two presses, a copy, or
// off your own schedule, without opening it. A right-click, or the menu key (Shift+F10) on the event that has the keyboard, where
// Delete takes it off as well. What others see too is deleted from the event itself, where who it is for is in front of you.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { addDays, startOfDay, type Occurrence, type ScheduleEvent } from "./model";
import { movedBy } from "./dateTime";
import { isWholeDays, movedDays } from "./wholeDays";
import { LabelRows, NewLabel } from "./LabelViews";
import type { Label } from "./labels";
import type { Labels } from "./useLabels";

const WIDTH = 268;
interface At { id: string; x: number; y: number }

const eventAt = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>("button[data-occ]") : null);
const isMenuKey = (e: KeyboardEvent): boolean => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);

/** Follows right-clicks, the menu key and Delete on any event inside `page` while `on`. */
export function useEventMenu(page: RefObject<HTMLElement>, on: boolean, onDelete: (id: string) => void) {
  const [at, setAt] = useState<At | null>(null);
  const remove = useRef(onDelete);
  remove.current = onDelete;
  useEffect(() => {
    const root = page.current;
    if (!on || !root) return;
    const open = (card: HTMLElement, x: number, y: number) => {
      // The event has the keyboard while its menu is open, so it comes back here after it.
      card.focus({ preventScroll: true });
      setAt({ id: card.dataset.occ ?? "", x, y });
    };
    const under = (card: HTMLElement) => { const r = card.getBoundingClientRect(); open(card, r.left, r.bottom); };
    const menu = (e: MouseEvent) => {
      const card = eventAt(e.target);
      if (!card) return;
      e.preventDefault();
      if (e.clientX === 0 && e.clientY === 0) under(card); else open(card, e.clientX, e.clientY);
    };
    const key = (e: KeyboardEvent) => {
      const card = e.defaultPrevented || e.isComposing ? null : eventAt(e.target);
      if (!card) return;
      if (isMenuKey(e)) { e.preventDefault(); under(card); }
      else if ((e.key === "Delete" || e.key === "Backspace") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat) { e.preventDefault(); remove.current(card.dataset.occ ?? ""); }
    };
    root.addEventListener("contextmenu", menu);
    root.addEventListener("keydown", key);
    return () => { root.removeEventListener("contextmenu", menu); root.removeEventListener("keydown", key); };
  }, [page, on]);
  return { at, close: useCallback(() => setAt(null), []) };
}

export interface MoveChoice { label: string; day: number; to: ScheduleEvent }
/** The days a press moves an event to: the day after it (today, for one that is over) and the same day of the next week still to come. */
export function movesFor(v: ScheduleEvent, now: number): MoveChoice[] {
  const day = startOfDay(v.start), today = startOfDay(now);
  const by = (days: number): ScheduleEvent => (isWholeDays(v) ? movedDays(v, days) : { ...v, ...movedBy(v, days) });
  const between = (to: number) => Math.round((to - day) / 86_400_000);
  const over = v.end <= now && day < today;
  let week = addDays(day, 7);
  while (week < today) week = addDays(week, 7);
  const next = over ? today : addDays(day, 1);
  return [
    { label: over ? "Move to today" : next === addDays(today, 1) ? "Move to tomorrow" : "Move to the day after", day: next, to: by(between(next)) },
    ...(week === next ? [] : [{ label: "Move to next week", day: week, to: by(between(week)) }]),
  ];
}

export interface EventMenuProps {
  at: { x: number; y: number };
  occ: Occurrence;
  now: number;
  onOpen: () => void;
  onDuplicate?: (() => void) | undefined;
  /** Keeps it to start new ones from (templates.ts). */
  onTemplate?: (() => void) | undefined;
  /** Left out for an event that repeats (a drag changes every time of it, and asks) and for one this person cannot change. */
  onMove?: ((to: ScheduleEvent) => void) | undefined;
  onDelete?: (() => void) | undefined;
  /** The person's own labels (labels.ts): on any event they see, also one they cannot change. Left out while they are not read. */
  label?: { labels: Labels; now: Label | undefined; onPick: (label: string | null) => unknown; onManage: () => void } | undefined;
  /** Picks it, to move, copy or delete it together with others (PickEvents.tsx). */
  onPick?: (() => void) | undefined;
  onClose: () => void;
}

export function EventMenu({ at, occ, now, onOpen, onDuplicate, onTemplate, onMove, onDelete, label, onPick, onClose }: EventMenuProps) {
  const [page, setPage] = useState<"event" | "labels" | "new">("event");
  const then = (run: () => void) => () => { onClose(); run(); };
  const cardAgain = () => { onClose(); document.querySelector<HTMLElement>(`button[data-occ="${CSS.escape(occ.id)}"]`)?.focus({ preventScroll: true }); };
  if (label && page === "new") return <NewLabel at={at} labels={label.labels} does="Add and use" onMade={(id) => label.onPick(id)} onClose={cardAgain} />;
  if (label && page === "labels") return (
    <Popover key="labels" x={at.x} y={at.y} width={WIDTH} label={`Label for ${occ.value.title}`} onClose={onClose}>
      <LabelRows labels={label.labels} now={label.now?.id} onPick={(id) => { onClose(); void label.onPick(id); }} onNew={() => setPage("new")} onManage={then(label.onManage)} />
    </Popover>
  );
  return (
    <Popover key="event" x={at.x} y={at.y} width={WIDTH} label={occ.value.title} onClose={onClose}>
      <MenuItem icon="cal" shortcut="Enter" onClick={then(onOpen)}>Open</MenuItem>
      {onDuplicate && <MenuItem icon="copy" onClick={then(onDuplicate)}>Duplicate</MenuItem>}
      {label && <MenuItem icon="tag" sub={label.now?.name} onClick={() => setPage(label.labels.kept.labels.length ? "labels" : "new")}>Label…</MenuItem>}
      {onPick && <MenuItem icon="check" shortcut="X" onClick={then(onPick)}>Select</MenuItem>}
      {onTemplate && <MenuItem icon="layers" onClick={then(onTemplate)}>Keep as a template</MenuItem>}
      {onMove && <><MenuSep />
        {movesFor(occ.value, now).map((m) => <MenuItem key={m.label} icon="right" sub={dayOf(m.day)} onClick={then(() => onMove(m.to))}>{m.label}</MenuItem>)}</>}
      {onDelete && <><MenuSep /><MenuItem icon="trash" danger shortcut="Delete" onClick={then(onDelete)}>{occ.repeating ? "Delete this day only" : "Delete"}</MenuItem></>}
    </Popover>
  );
}
const dayOf = (day: number): string => new Date(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
