// A template held by the pointer (TemplatesDialog.tsx). Inside its window it takes another place in the list. Taken out of it, the
// window steps aside, and over the hours of the Week or the Day it shows where it would land; letting go there puts it on the schedule.
// Escape, or letting go anywhere else, changes nothing. The keyboard has Move up, Move down and Use for the same.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { edgeScroll } from "@mini/sdk/dragging";
import { DAY_MINUTES, atMinute, dayFromKey, snap } from "./model";
import type { EventTemplate } from "./templates";
import { HOUR_PX } from "./WeekGrid";

const SLOP = 5, STEP = 15;
/** The pointer holds an event a little under its top edge, so its start is what is aimed. */
const GRIP = 10;
interface Box { left: number; top: number; width: number; height: number }
export interface Landing { start: number; box: Box }
export interface Held { id: string; x: number; y: number; /** Its place in the list, while it is inside the window; null for one that has none. */ to: number | null; /** Outside the window, which is out of the way. */ out: boolean; landing: Landing | null }

/** Pure: the start under a pointer over a day's column, and how many pixels tall it is there. */
export function landingAt(y: number, column: Pick<DOMRect, "top">, day: number, t: Pick<EventTemplate, "minutes" | "days">): { start: number; from: number; tall: number } {
  if (t.days) return { start: day, from: 0, tall: (DAY_MINUTES / 60) * HOUR_PX };
  const minute = Math.min(DAY_MINUTES - STEP, Math.max(0, snap(((y - column.top - GRIP) / HOUR_PX) * 60, STEP)));
  return { start: atMinute(day, minute), from: (minute / 60) * HOUR_PX, tall: Math.max(22, (Math.min(t.minutes, DAY_MINUTES - minute) / 60) * HOUR_PX) };
}

function landing(x: number, y: number, t: EventTemplate): Landing | null {
  const hours = document.querySelector<HTMLElement>(".schedule-app .grid-scroll"), room = hours?.getBoundingClientRect();
  if (!hours || !room || x < room.left || x > room.right || y < room.top || y > room.bottom) return null;
  for (const col of hours.querySelectorAll<HTMLElement>("[data-day]")) {
    const r = col.getBoundingClientRect(), day = dayFromKey(col.dataset.day ?? "");
    if (day === null || x < r.left || x >= r.right) continue;
    const at = landingAt(y, r, day, t), top = Math.max(room.top, r.top + at.from), bottom = Math.min(room.bottom, r.top + at.from + at.tall);
    return { start: at.start, box: { left: r.left + 1, top, width: r.width - 3, height: Math.max(0, bottom - top - 1) } };
  }
  return null;
}

/** The window and what dims the page behind it. */
const windowOf = (list: HTMLElement | null): HTMLElement[] => {
  const w = (list ?? document.querySelector<HTMLElement>(".tpl-window"))?.closest<HTMLElement>(".mini-dialog") ?? document.querySelector<HTMLElement>(".tpl-window"), behind = w?.previousElementSibling;
  return [w, behind?.classList.contains("mini-scrim") ? behind as HTMLElement : null].filter((e): e is HTMLElement => !!e);
};

export function useTemplateDrag({ list, onWeek, onMove, onLand }: { list: RefObject<HTMLElement>; onWeek: boolean; onMove: (id: string, to: number) => void; onLand: (id: string, start: number) => void }) {
  const [held, setHeld] = useState<Held | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const done = useRef({ onMove, onLand });
  done.current = { onMove, onLand };
  useEffect(() => () => stop.current?.(), []);

  const begin = (e: PointerEvent, t: EventTemplate) => {
    const on = e.target as Element, grip = !!on.closest("[data-grip]");
    // A finger scrolls the list, so with one only the grip takes hold.
    if (e.button !== 0 || e.ctrlKey || stop.current || on.closest("button, input, a") || (e.pointerType !== "mouse" && !grip)) return;
    const from = { x: e.clientX, y: e.clientY }, pointer = e.pointerId;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])], ranked = rows.some((r) => r.dataset.flipKey === t.id);
    const others = rows.filter((r) => r.dataset.flipKey !== t.id).map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
    const [win] = windowOf(list.current), frame = win?.getBoundingClientRect(), scroller = win?.querySelector<HTMLElement>(".db"), first = scroller?.scrollTop ?? 0;
    let now: Held | null = null, last = from;
    const edge = edgeScroll(() => draw());
    const draw = () => {
      const { x, y } = last;
      const inside = !!frame && x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom;
      const out: boolean = now?.out || (onWeek && !inside);
      if (out && !now?.out) for (const w of windowOf(list.current)) w.classList.add("tpl-aside");
      const hours = document.querySelector<HTMLElement>(".schedule-app .grid-scroll");
      const moves = out ? hours && !t.days ? hours : null : scroller;
      edge.over(x, y, moves ? [{ el: moves, axis: "y" }] : []);
      const down = y + (scroller?.scrollTop ?? 0) - first;
      now = { id: t.id, x, y, out, to: ranked && !out ? others.filter((mid) => mid < down).length : null, landing: out ? landing(x, y, t) : null };
      setHeld(now);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      last = { x: ev.clientX, y: ev.clientY };
      if (!now && Math.hypot(last.x - from.x, last.y - from.y) < SLOP) return;
      ev.preventDefault();
      draw();
    };
    const end = (commit: boolean) => {
      stop.current = null;
      edge.stop();
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", key, true);
      const was = now;
      now = null;
      setHeld(null);
      if (commit && was?.landing) { done.current.onLand(t.id, was.landing.start); return; }
      for (const w of windowOf(list.current)) w.classList.remove("tpl-aside");
      if (commit && was && was.to !== null) done.current.onMove(t.id, was.to);
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === pointer) { if (now) { last = { x: ev.clientX, y: ev.clientY }; draw(); } end(true); } };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointer) end(false); };
    // Before the window hears it: Escape gives up the drag, and the window stays.
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape" && now) { ev.preventDefault(); ev.stopImmediatePropagation(); end(false); } };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", key, true);
    stop.current = () => end(false);
  };
  return { held, begin };
}
