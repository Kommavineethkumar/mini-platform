// What a page in an app keeps clear of Mini's own notices (`mini.ui.keepClear`, CONTRACT § 5): the message boxes in the Agent, the
// buttons at the foot of Notes' "Add to-dos to Board" sheet. A request for approval then shows above them instead of over what
// is being typed, or over the button the person is about to press.
import { useLayoutEffect, useRef } from "preact/hooks";
import { inShell } from "./platform";

/** `mini.ui` of `@mini/sdk`; an older Mini has no `keepClear`. */
export interface KeepClearUi { keepClear?: (rects: readonly { x: number; y: number; w: number; h: number }[] | null) => void }
type Tell = NonNullable<KeepClearUi["keepClear"]>;
interface Room { boxes: Map<object, () => HTMLElement | null>; tell: Tell; raf: number; sent: string; sizes?: ResizeObserver; off: () => void }
/** One per page in the app; keyed by the bridge so a test's two pages stay apart. */
const rooms = new WeakMap<object, Room>();
const live = new Set<Room>();
/** The buttons at the foot of the kit's own Dialog and Sheet (`useFootClear`). The kit has no `mini`, so it sends the documented message
 *  itself; Mini keeps one list for a page, so while the page says something through its own bridge, the feet are added to that. */
const FEET: KeepClearUi = { keepClear: (rects) => { window.parent.postMessage({ mini: 1, type: "keepClear", rects: rects ?? [] }, "*"); } };
const MAX = 4;

function look(room: Room): void {
  room.raf = 0;
  const feet = rooms.get(FEET);
  if (room === feet && live.size) { for (const r of live) look(r); return; }
  const rects = [...(feet?.boxes.values() ?? []), ...(room === feet ? [] : room.boxes.values())].flatMap((get) => {
    const r = get()?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? [{ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }] : [];
  }).slice(0, MAX);
  const now = JSON.stringify(rects);
  if (now === room.sent) return;
  room.sent = now;
  if (feet) feet.sent = now;
  room.tell(rects.length ? rects : null);
}
const soon = (room: Room) => { if (!room.raf) room.raf = requestAnimationFrame(() => look(room)); };

function roomFor(ui: KeepClearUi): Room {
  const had = rooms.get(ui);
  if (had) return had;
  const room: Room = { boxes: new Map(), tell: (r) => ui.keepClear?.(r), raf: 0, sent: rooms.get(FEET)?.sent ?? "[]", off: () => {} };
  const again = () => soon(room);
  if (typeof ResizeObserver === "function") room.sizes = new ResizeObserver(again);
  addEventListener("resize", again);
  // A sheet slides in: where it is as it is drawn is not where it rests.
  addEventListener("animationend", again); addEventListener("transitionend", again);
  room.off = () => { removeEventListener("resize", again); removeEventListener("animationend", again); removeEventListener("transitionend", again); room.sizes?.disconnect(); cancelAnimationFrame(room.raf); live.delete(room); look(room); rooms.delete(ui); };
  rooms.set(ui, room);
  if (ui !== FEET) live.add(room);
  return room;
}

/** Keeps `box()` clear of Mini's notices while mounted. It is read again after every draw, and whenever it or the window changes size. */
export function useKeepClear(ui: KeepClearUi | undefined, box: () => HTMLElement | null): void {
  const key = useRef({}).current;
  const on = typeof ui?.keepClear === "function" ? ui : undefined;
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

/** Larger than any window: the shell cuts it to the app's own view. */
const ALL = [{ x: 0, y: 0, w: 32_768, h: 32_768 }];
/**
 * The whole view is a show (slides) while mounted: what the person keeps on screen over their apps goes away until it ends
 * (docs/CONTRACT.md § 5). `mini` is asked for when it is needed: a page with no host has none, and the show goes on.
 */
export function useKeepAllClear(mini: () => KeepClearUi | undefined): void {
  useLayoutEffect(() => {
    const say = (rects: typeof ALL | null) => { try { mini()?.keepClear?.(rects); } catch { /* no host to hear it */ } };
    say(ALL);
    return () => say(null);
  }, []);
}

/** Keeps the foot of a dialog or sheet inside an app clear: Mini's notice, or its round button on a phone, lay over Save. */
export function useFootClear(foot: () => HTMLElement | null): void {
  useKeepClear(inShell() ? FEET : undefined, foot);
}
