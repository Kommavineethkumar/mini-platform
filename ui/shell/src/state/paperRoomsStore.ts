// Passing paper on this device (labs.paper): passing a pane to another Room really moves it, with no network. The pure part is
// state/paperRooms.ts; the record and "What crossed" are state/passingPaper.ts; Rooms keep their panes in state/roomsStore.ts.
//
//  - Lend: the pane joins the other room as a live view of yours. It follows your pane's view (the room you lent from saves it,
//    and the other room reads it), it takes no input unless the lend allows editing, and it carries a band naming the room it
//    came from with "Give it back". Ending the lend, giving it back or its end time takes it out of that room at once, in this
//    window and in any other window that shows the room (the record is followed across windows).
//  - Give: the pane leaves where it is and joins the other room. Undo, from its notice, puts it back.
//  - Copy: a new pane in the other room with the view as it is now. Nothing links it to yours.
//
// Every pass is the person's own press in the pass dialog; this file never passes anything by itself. What it does unasked is
// keep the receiving side true to the record: show a pane that was passed into the room this window is in, take one out when
// its lend ends, and keep a view-only lend view only.
import { batch, effect, signal } from "@preact/signals";
import { columns, dockOf, findItem, type Mode, type ViewItem } from "./layout";
import { paneKeyOf, viewAt } from "./rooms";
import { currentRoom, currentRoomId, enterRoom, roomsState, updateRoom, UNDO_MS } from "./roomsStore";
import { closeView, deliverParams, isAuxiliaryWindow, layout, maxPanes, openView, setLayout, toast } from "./store";
import { findPlaced, placeInRoom, removeFromRoom, sourceParams } from "./paperRooms";
import { clearPlace, giveBack, settlePaper, holderMayEdit, paper, placedLive, recordPass, roomHolder, undoGiven, type PanePass, type PassMode } from "./passingPaper";
import { setLockedPanes } from "./paneLocks";

/** How a pane's source is named when it was in no room. */
export const LOOSE_NAME = "your Loose panes";

/** The lent panes this window shows now: view item id -> pass id. Only for the room this window is in. */
export const borrowed = signal<ReadonlyMap<string, string>>(new Map());

/** What this window shows of each pass in its room: pass id -> view item id. */
const held = new Map<string, string>();
/** Passes whose pane this window showed and the person then closed here: never put back by this window. */
const gone = new Set<string>();
/** The owner's view params a lend last followed, as JSON: pass id -> text. */
const followed = new Map<string, string>();
let expiry: ReturnType<typeof setTimeout> | undefined;

const fail = (message: string) => ({ ok: false as const, message });
const json = (v: unknown) => { try { return JSON.stringify(v ?? null); } catch { return "null"; } };

export interface RoomPassInput {
  /** The view item id of the pane on screen (the dialog's `pane.key`). */
  itemId: string;
  /** The pane's name, as the log shows it. */
  title: string;
  mode: PassMode;
  roomId: string;
  canEdit?: boolean;
  until?: number;
  keepCopy?: boolean;
}

/**
 * Pass a pane on screen to another room, on the person's press: placed in that room's arrangement, recorded in "What crossed",
 * and for a give taken off the screen with an Undo. Refused (nothing changes) when the room is gone, is the one this window is
 * in, is full, or the record refuses it (a pane already lent, or given away).
 */
export function passToRoom(i: RoomPassInput, now = Date.now()): { ok: true; pass: PanePass } | { ok: false; message: string } {
  const target = roomsState.peek().rooms.find((r) => r.id === i.roomId);
  if (!target) return fail("That room is no longer here.");
  if (target.id === currentRoomId.peek()) return fail(`The pane is already in ${target.name}.`);
  const l = layout.peek();
  const item = findItem(l, i.itemId);
  if (!item) return fail("That pane is no longer open.");
  if (borrowed.peek().has(item.id)) return fail("This pane is lent to this room. Only the room it came from can pass it on.");
  const placed = placeInRoom(target, { appId: item.appId, viewId: item.viewId, params: item.params }, now);
  if (!placed.ok) return fail(placed.message);
  const cur = currentRoom.peek();
  const key = cur ? paneKeyOf(l, item.id, maxPanes.peek() as Mode) : null;
  // The same pane of this room, lent before this window last opened the room (its view has a new id since).
  const lentNow = cur && key && i.mode !== "copy" ? paper.peek().passes.find((p) => p.mode === "lend" && placedLive(p, now) && p.from?.roomId === cur.id && p.from.key === key && p.pane.appId === item.appId && p.pane.viewId === item.viewId) : undefined;
  if (lentNow) return fail(`Already lent to ${lentNow.holder.name}. End the lend first.`);
  const r = recordPass({
    pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: i.title },
    mode: i.mode, holder: roomHolder(target), canEdit: i.canEdit, until: i.until, keepCopy: i.keepCopy, params: item.params,
    place: placed.place, from: cur ? { name: cur.name, ...(key ? { roomId: cur.id, key } : {}) } : { name: LOOSE_NAME },
  }, now);
  if (!r.ok) return fail(r.message);
  updateRoom(target.id, () => placed.room);
  const what = r.pass.pane.title;
  if (i.mode === "give") {
    const back = !i.keepCopy ? takeOff(item, l) : null;
    toast(`Gave ${what} to ${target.name}.`, {
      icon: "users", action: "Undo", ttl: UNDO_MS,
      onAction: () => { if (undoGiven(r.pass.id).changed) { back?.(); reconcilePaper(); toast(`${what} is back.`, { icon: "check" }); } },
    });
  } else {
    const verb = i.mode === "lend" ? `Lent ${what} to` : `Copied ${what} into`;
    toast(`${verb} ${target.name}.`, { icon: "users", action: "Go there", onAction: () => { enterRoom(target.id); } });
  }
  reconcilePaper(now);
  return { ok: true, pass: r.pass };
}

/** Take a given pane off the screen; the function returned puts it back where it was (Undo). */
function takeOff(item: ViewItem, l: typeof layout.value): () => void {
  const key = paneKeyOf(l, item.id, maxPanes.peek() as Mode);
  closeView(item.id);
  return () => {
    const spec = { appId: item.appId, viewId: item.viewId, params: item.params, newInstance: true };
    if (key === "dock") openView({ ...spec, slot: "dock" });
    else if (key === "side") openView({ ...spec, slot: "sidebar-panel" });
    else openView({ ...spec, slot: "pane", index: key ? Number(key.slice(1)) : undefined });
  };
}

/** The band's "Give it back": the holder ends a lend on this device. */
export function giveBackHere(passId: string): boolean {
  const r = giveBack(passId);
  if (r.changed) {
    const p = paper.peek().passes.find((x) => x.id === passId);
    reconcilePaper();
    if (p) toast(`Gave ${p.pane.title} back to ${p.from?.name ?? "its owner"}.`, { icon: "check" });
  } else toast(r.message, { icon: "info" });
  return r.changed;
}

/**
 * Keep this window true to the record: a pass whose lend ended (or whose give was undone) leaves its room and this screen; a
 * pane passed into the room this window is in shows here; a lend follows its owner's pane and stays view only unless it may
 * be edited. Safe to call any time; it changes nothing when everything already matches.
 */
export function reconcilePaper(now = Date.now()): void {
  if (isAuxiliaryWindow) return;
  settlePaper(now);
  const s = paper.peek();
  const roomId = currentRoomId.peek();
  const maxCols = maxPanes.peek() as Mode;
  let next = Infinity;
  for (const p of s.passes) {
    const place = p.place;
    if (!place) continue;
    if (!placedLive(p, now)) {
      const id = held.get(p.id);
      held.delete(p.id); followed.delete(p.id);
      if (id !== undefined && findItem(layout.peek(), id)) closeView(id);
      if (!place.cleared) { updateRoom(place.roomId, (r) => removeFromRoom(r, place, now)); clearPlace(p.id); }
      continue;
    }
    if (p.mode === "lend" && p.until !== undefined) next = Math.min(next, p.until);
    if (place.roomId !== roomId) { held.delete(p.id); followed.delete(p.id); continue; }
    const l = layout.peek();
    const shown = held.get(p.id);
    // Off this screen (closed here, or a zoom or a re-entry gave it a new view): look for it again, but never put back by
    // this window a pane the person closed here.
    if (shown !== undefined && !findItem(l, shown)) { held.delete(p.id); followed.delete(p.id); gone.add(p.id); }
    if (!held.has(p.id)) {
      const room = roomsState.peek().rooms.find((r) => r.id === roomId);
      const key = room ? findPlaced(room, place) : null;
      if (!key) continue;
      const at = viewAt(l, key, maxCols);
      // A zoomed room shows one pane alone, in the first column.
      const same = l.items.filter((x) => x.appId === place.appId && x.viewId === place.viewId);
      const v = at && at.appId === place.appId && at.viewId === place.viewId ? at : room?.zoom && same.length === 1 ? same[0] : undefined;
      if (v) held.set(p.id, v.id);
      else if (gone.has(p.id)) continue;
      // Never over a pane of the person's: only into an empty column, a new one, or an empty dock.
      else if (key === "dock" ? !dockOf(l) : key.startsWith("c") && Number(key.slice(1)) < maxCols && (columns(l).length < l.mode || l.mode < Math.min(3, maxCols))) {
        // Passed in while this window shows the room (another window pressed Hand across): put it on screen here too.
        const params = room ? sourceParams(room, { key, appId: place.appId, viewId: place.viewId })?.params : undefined;
        const id = openView({ appId: place.appId, viewId: place.viewId, params, newInstance: true, ...(key === "dock" ? { slot: "dock" as const } : { slot: "pane" as const, column: Number(key.slice(1)), placement: "beside" as const }) });
        if (id) held.set(p.id, id); else gone.add(p.id);
      }
    }
    if (p.mode === "lend") follow(p);
  }
  publish(now);
  clearTimeout(expiry);
  expiry = next < Infinity ? setTimeout(() => reconcilePaper(), Math.min(Math.max(0, next - now) + 20, 86_400_000)) : undefined;
}

/** A lend shows its owner's pane: when the room it was lent from saves a new view of it, the lent pane takes it too. */
function follow(p: PanePass): void {
  const id = held.get(p.id);
  const from = p.from;
  if (!id || !from?.roomId || !from.key || !p.place) return;
  const owner = roomsState.peek().rooms.find((r) => r.id === from.roomId);
  const src = owner && sourceParams(owner, { key: from.key, appId: p.place.appId, viewId: p.place.viewId });
  if (!src) return;
  const text = json(src.params);
  const last = followed.get(p.id);
  followed.set(p.id, text);
  if (last === undefined || last === text) return;
  const l = layout.peek();
  const item = findItem(l, id);
  if (!item || json(item.params) === text) return;
  setLayout({ ...l, items: l.items.map((x) => (x.id === id ? { ...x, params: src.params } : x)) });
  deliverParams(id, src.params);
}

function publish(now: number): void {
  const map = new Map<string, string>();
  const locked = new Set<string>();
  const byId = new Map(paper.peek().passes.map((p) => [p.id, p]));
  for (const [passId, id] of held) {
    const p = byId.get(passId);
    if (!p || p.mode !== "lend") continue;
    map.set(id, passId);
    if (!holderMayEdit(p, now)) locked.add(id);
  }
  const before = borrowed.peek();
  batch(() => {
    if (before.size !== map.size || [...map].some(([k, v]) => before.get(k) !== v)) borrowed.value = map;
    setLockedPanes(locked);
  });
}

// Follow the record, the room this window is in, the rooms and the screen. The work runs a moment later, outside the effect,
// since it may change the screen it reads.
let queued: ReturnType<typeof setTimeout> | undefined;
effect(() => {
  void paper.value; void currentRoomId.value; void roomsState.value; void layout.value;
  clearTimeout(queued);
  queued = setTimeout(() => { queued = undefined; reconcilePaper(); }, 0);
});

/** Tests only: forget what this window shows. */
export function __resetPaperRoomsForTests(): void {
  held.clear(); gone.clear(); followed.clear();
  clearTimeout(expiry); expiry = undefined;
  clearTimeout(queued); queued = undefined;
  borrowed.value = new Map();
  setLockedPanes(new Set());
}
