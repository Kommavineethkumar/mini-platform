// Carrying a tile of the sidebar (docs/design/spaces.md): an app, a folder or a space's own button, by the pointer. An app's press is the one
// that also takes it to a pane (dnd.ts `beginPaneDrag`), so an app dropped inside the sidebar is arranged and one dropped on the
// workspace opens there. A folder and a space stay in the sidebar. What is under the pointer is read from the page:
//
//   data-tile        an app's or a folder's tile, by its id (`data-tile-in`: the open folder it is drawn in)
//   data-tile-panel  an open folder's apps
//   data-tiles       the whole strip: past its last tile is its end
//   data-space       a space's button
//
// An app rests on the middle of another to make a folder, or at its side to stand there. Held over a folder it opens the folder, and held
// over a space it goes to that space, so one drag can take an app from any place to any other.
import { signal } from "@preact/signals";
import { announce } from "../../state/announce";
import { dropSpace, folderOpen, goToSpace, putApp, putFolder, sendTo, setFolderOpen, spaceHere, spacesNow } from "../../state/spaces";
import { swipeHold } from "../../state/gestures";
import { foldersOf, itemId } from "../../state/spacesModel";
import { carriesTile, PANE_DRAG_THRESHOLD, tileCarry } from "./dnd";

export interface TileCarry { kind: "app" | "folder" | "space"; id: string; title: string; /** The space it was picked up in. */ from: string }
export type TileSide = "before" | "after" | "into" | "with" | "end";
/** What a drop would do now: the thing under the pointer, and which part of it. */
export interface TileOver { on: "tile" | "space" | "panel" | "strip"; id: string; in?: string; side: TileSide }

export const carrying = signal<TileCarry | null>(null);
export const carryAt = signal<{ x: number; y: number }>({ x: 0, y: 0 });
export const carryOver = signal<TileOver | null>(null);

/** How long a carried app rests on a folder or a space before that opens. */
export const REST_MS = 520;
let rest: { key: string; timer: ReturnType<typeof setTimeout> } | null = null;
const stopRest = (): void => { if (rest) clearTimeout(rest.timer); rest = null; };
function restOn(key: string, then: () => void): void {
  if (rest?.key === key) return;
  stopRest();
  rest = { key, timer: setTimeout(then, REST_MS) };
}

/** The part of a tile the pointer is on: its sides for "beside it", and its middle where the tile can take what is carried. */
export function sideOf(x: number, box: { left: number; width: number }, middle: boolean, rtl = false): "before" | "after" | "middle" {
  const at = box.width > 0 ? (x - box.left) / box.width : .5, along = rtl ? 1 - at : at;
  if (middle && along > .26 && along < .74) return "middle";
  return along < .5 ? "before" : "after";
}

function overAt(c: TileCarry, x: number, y: number): TileOver | null {
  const hit = document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-tile], [data-tile-panel], [data-tiles], [data-space]");
  if (!hit?.closest(".sidebar")) return null;
  const d = hit.dataset, rtl = getComputedStyle(hit).direction === "rtl";
  if (d.space !== undefined) {
    if (c.kind !== "space") return d.space === c.from && d.space === spacesNow().active ? null : { on: "space", id: d.space, side: "into" };
    if (d.space === c.id) return null;
    return { on: "space", id: d.space, side: sideOf(x, hit.getBoundingClientRect(), false, rtl) as TileSide };
  }
  if (c.kind === "space") return null;
  if (d.tile !== undefined) {
    if (d.tile === c.id) return null;
    const folder = d.tileKind === "folder";
    // A folder goes in no folder, and a tile inside an open one only makes room beside it.
    if (c.kind === "folder" && d.tileIn) return null;
    const side = sideOf(x, hit.getBoundingClientRect(), c.kind === "app" && !d.tileIn, rtl);
    return { on: "tile", id: d.tile, in: d.tileIn, side: side === "middle" ? (folder ? "into" : "with") : side };
  }
  if (d.tilePanel !== undefined) return c.kind === "app" ? { on: "panel", id: d.tilePanel, side: "into" } : null;
  return { on: "strip", id: "", side: "end" };
}

const same = (a: TileOver | null, b: TileOver | null) => a === b || (!!a && !!b && a.on === b.on && a.id === b.id && a.in === b.in && a.side === b.side);
function say(c: TileCarry, o: TileOver | null): void {
  if (!o) return;
  const s = spacesNow();
  if (o.on === "space" && c.kind !== "space") announce(`Move to ${s.spaces.find((x) => x.id === o.id)?.name ?? "the space"}`);
  else if (o.side === "into") announce(`Put in ${foldersOf(spaceHere().items).find((f) => f.id === o.id)?.name ?? "the folder"}`);
  else if (o.side === "with") announce("Make a folder of the two");
}
function look(c: TileCarry, ev: { clientX: number; clientY: number }): void {
  carryAt.value = { x: ev.clientX, y: ev.clientY };
  const over = overAt(c, ev.clientX, ev.clientY);
  if (!same(over, carryOver.peek())) { carryOver.value = over; say(c, over); }
  if (c.kind === "app" && over?.on === "space") restOn(`space:${over.id}`, () => { goToSpace(over.id); if (carrying.peek()) look(c, { clientX: carryAt.peek().x, clientY: carryAt.peek().y }); });
  else if (c.kind === "app" && over?.on === "tile" && over.side === "into" && !folderOpen(over.id)) restOn(`folder:${over.id}`, () => setFolderOpen(over.id, true));
  else stopRest();
}
function clear(): void {
  stopRest();
  if (carrying.peek()) swipeHold.until = Date.now() + 80;
  carrying.value = null;
  carryOver.value = null;
}

/** The tile a place "after" `id` stands before: the next one that is not the carried tile. */
const following = (list: readonly string[], id: string, self: string): string | null => {
  const next = list.slice(list.indexOf(id) + 1).find((x) => x !== self);
  return next ?? null;
};
/** Do what the drop says. Exported for the tests. */
export function dropTile(c: TileCarry, o: TileOver): void {
  const items = spaceHere().items, tiles = items.map(itemId);
  if (c.kind === "space") {
    if (o.on !== "space") return;
    dropSpace(c.id, o.side === "before" ? o.id : following(spacesNow().spaces.map((x) => x.id), o.id, c.id));
    return;
  }
  if (o.on === "space") {
    // Taken to another space on the way and dropped on the button of the space in front: it stands last there.
    if (c.kind === "app" && spacesNow().active !== c.from) putApp(c.id, { kind: "place", before: null }, c.from);
    else sendTo(c.kind === "app" ? { app: c.id } : { folder: c.id }, o.id);
    return;
  }
  const place = (before: string | null) => (c.kind === "folder" ? putFolder(c.id, before) : putApp(c.id, { kind: "place", before }, c.from));
  if (o.on === "strip") { place(null); return; }
  if (c.kind === "app" && o.side === "into") { putApp(c.id, { kind: "folder", folder: o.id, before: null }, c.from); return; }
  if (c.kind === "app" && o.side === "with") { putApp(c.id, { kind: "make", with: o.id }, c.from); return; }
  const inside = o.in ? foldersOf(items).find((f) => f.id === o.in) : undefined;
  if (inside && c.kind === "app") { putApp(c.id, { kind: "folder", folder: inside.id, before: o.side === "before" ? o.id : following(inside.apps, o.id, c.id) }, c.from); return; }
  place(o.side === "before" ? o.id : following(tiles, o.id, c.id));
}

// An app's own drag, while it is over the sidebar.
tileCarry.over = (src, ev, here) => {
  if (!here) { if (carrying.peek()) clear(); return; }
  // Only an app that has a tile here, or can have one: there is no strip in the icon rail or in a window of its own.
  if (!document.querySelector(".sidebar [data-tiles]")) return;
  const c = carrying.peek() ?? { kind: "app" as const, id: src.appId, title: src.title, from: spacesNow().active };
  if (!carrying.peek()) carrying.value = c;
  look(c, ev);
};
tileCarry.end = (release) => {
  const c = carrying.peek();
  if (c && release) look(c, release);
  const o = carryOver.peek();
  clear();
  if (c && o && release) dropTile(c, o);
};

/** A press on a folder's tile or a space's button: past a few pixels it is carried. The press alone is left to the button. */
export function beginTileDrag(e: PointerEvent, c: Omit<TileCarry, "from">): void {
  if (e.button !== 0 || carrying.peek()) return;
  const { clientX: sx, clientY: sy, pointerId } = e, me: TileCarry = { ...c, from: spacesNow().active };
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < PANE_DRAG_THRESHOLD)) return;
    if (!moved && !carriesTile(e, ev)) { finish(); return; }
    if (!moved) { moved = true; carrying.value = me; announce(`Picked up ${me.title}.`); }
    look(me, ev);
  };
  const finish = (release?: PointerEvent) => {
    for (const [t, f] of on) window.removeEventListener(t, f as EventListener, true);
    window.removeEventListener("blur", blur);
    if (!moved) return;
    if (release) look(me, release);
    const o = carryOver.peek();
    clear();
    const eat = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (release && o) dropTile(me, o);
  };
  const blur = () => finish();
  const on: [string, (ev: never) => void][] = [
    ["pointermove", move],
    ["pointerup", (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(ev); }],
    ["pointercancel", (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(); }],
    ["keydown", (ev: KeyboardEvent) => { if (ev.key === "Escape" && moved) { ev.stopPropagation(); finish(); } }],
  ];
  for (const [t, f] of on) window.addEventListener(t, f as EventListener, true);
  // The window's own: caught on its way down it would also be every button and field the press takes the focus from.
  window.addEventListener("blur", blur);
}

/** What a tile draws while something is over it, or while it is carried itself. */
export function tileMarks(id: string, inFolder?: string): { "data-over"?: TileSide; "data-carried"?: "" } {
  const o = carryOver.value, c = carrying.value;
  return {
    "data-over": o?.on === "tile" && o.id === id && o.in === inFolder ? o.side : undefined,
    "data-carried": c?.id === id ? "" : undefined,
  };
}
