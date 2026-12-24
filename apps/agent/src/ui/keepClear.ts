// The message boxes on this page (the chat's, a side chat's) are reported to Mini, so its notices, a request for approval
// among them, show above the box instead of over what is being typed or over Send (`mini.ui.keepClear`).
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Mini } from "@mini/sdk";

type Tell = Mini["ui"]["keepClear"];
interface Room { boxes: Map<object, () => HTMLElement | null>; tell: Tell; raf: number; sent: string; sizes?: ResizeObserver; off: () => void }
/** One per page in the app; keyed by the bridge so a test's two pages stay apart. */
const rooms = new WeakMap<object, Room>();
const MAX = 4;

function look(room: Room): void {
  room.raf = 0;
  const rects = [...room.boxes.values()].flatMap((get) => {
    const r = get()?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? [{ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }] : [];
  }).slice(0, MAX);
  const now = JSON.stringify(rects);
  if (now === room.sent) return;
  room.sent = now;
  room.tell(rects.length ? rects : null);
}
const soon = (room: Room) => { if (!room.raf) room.raf = requestAnimationFrame(() => look(room)); };

function roomFor(ui: Mini["ui"]): Room {
  const had = rooms.get(ui);
  if (had) return had;
  const room: Room = { boxes: new Map(), tell: (r) => ui.keepClear(r), raf: 0, sent: "[]", off: () => {} };
  const again = () => soon(room);
  if (typeof ResizeObserver === "function") room.sizes = new ResizeObserver(again);
  addEventListener("resize", again);
  room.off = () => { removeEventListener("resize", again); room.sizes?.disconnect(); cancelAnimationFrame(room.raf); rooms.delete(ui); look(room); };
  rooms.set(ui, room);
  return room;
}

/** Keeps `box()` clear of Mini's notices while mounted. It is read again after every draw, and whenever it or the window changes size. */
export function useKeepClear(ui: Mini["ui"] | undefined, box: () => HTMLElement | null): void {
  const key = useRef({}).current;
  const on = typeof ui?.keepClear === "function" ? ui : undefined; // an older Mini has no such call
  const seen = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const room = roomFor(on), el = box();
    room.boxes.set(key, box);
    if (el !== seen.current) {
      if (seen.current) room.sizes?.unobserve(seen.current);
      if (el) room.sizes?.observe(el);
      seen.current = el;
    }
    soon(room);
  });
  useLayoutEffect(() => {
    if (!on) return;
    return () => {
      const room = rooms.get(on);
      if (!room) return;
      room.boxes.delete(key);
      if (seen.current) room.sizes?.unobserve(seen.current);
      seen.current = null;
      if (room.boxes.size) soon(room); else room.off();
    };
  }, [on]);
}
