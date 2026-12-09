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
// Round three: the owner's pane wears a dashed "Lent to" strip while it is lent (`lentOut`), with "Ask for it back" and End lend;
// the holder sees an ask on their band and answers it with their own press (`askedHere` for a given pane); and a lend can go to
// another window that is in no Room (each window says on this device whether it is in a room, `PRESENCE_KEY`). A lend follows
// the owner's pane through the room it was lent from or, when the owner's window shows the pane, through `LIVE_KEY`.
//
// Every pass is the person's own press in the pass dialog; this file never passes anything by itself. What it does unasked is
// keep the receiving side true to the record: show a pane that was passed into the room this window is in, take one out when
// its lend ends, and keep a view-only lend view only.
import { batch, effect, signal } from "@preact/signals";
import { columns, dockOf, findItem, type Mode, type ViewItem } from "./layout";
import { paneKeyOf, viewAt, type PaneKey } from "./rooms";
import { currentRoom, currentRoomId, enterRoom, roomsState, updateRoom, UNDO_MS } from "./roomsStore";
import { closeView, deliverParams, isAuxiliaryWindow, layout, maxPanes, openView, peerWindows, setLayout, toast } from "./store";
import { cleanPassedParams, findPlaced, placeInRoom, removeFromRoom, sourceParams } from "./paperRooms";
import {
  askForBack, askPending, clearPlace, giveBack, holderSees, isActiveLend, keepForNow, recordGiveBack, settlePaper, holderMayEdit, paper, placedLive, recordPass, roomHolder,
  undoGiven, windowHolder, type PanePass, type PanePlace, type PassMode,
} from "./passingPaper";
import { selfWindowId, type RuntimePeer } from "./runtimeBus";
import { setLockedPanes } from "./paneLocks";
import { PREVIEW } from "./packPreview";

/** How a pane's source is named when it was in no room. */
export const LOOSE_NAME = "your Loose panes";

/** The lent panes this window shows now: view item id -> pass id. Only for the room this window is in. */
export const borrowed = signal<ReadonlyMap<string, string>>(new Map());

/** The owner's panes this window shows that are lent now: view item id -> pass id (the dashed "Lent to" strip). */
export const lentOut = signal<ReadonlyMap<string, string>>(new Map());
/** Given panes this window shows whose giver asked for them back: view item id -> pass id. */
export const askedHere = signal<ReadonlyMap<string, string>>(new Map());

/** Each window of this Mini on this device says here whether it is in a room: window id -> { room, at }. */
export const PRESENCE_KEY = "mini.passingPaper.windows.v1";
/** The owner's view params of lends whose pane a window shows: pass id -> { params, at }. */
export const LIVE_KEY = "mini.passingPaper.live.v1";
/** In this window only: which view shows each lend made to this window, so a reload does not open it twice. */
const WIN_HELD_KEY = "mini.passingPaper.winHeld";
const MAX_PRESENCE = 24;

/** What this window shows of each pass in its room (or, for a lend to this window, on its screen): pass id -> view item id. */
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
  const g = paper.peek().passes.find((x) => x.id === passId);
  if (g?.mode === "give") return giveBackGiven(g);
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
  let next = Infinity;
  for (const p of s.passes) {
    if (p.mode === "lend" && p.until !== undefined && holderSees(p, now)) next = Math.min(next, p.until);
    if (p.place) placeHere(p.id, p.place, placedLive(p, now), roomId, now, true);
    if (p.back) placeHere(`${p.id}:back`, p.back, true, roomId, now, false);
    if (p.window) windowHere(p, roomId, now);
    if (p.mode === "lend" && holderSees(p, now)) follow(p);
  }
  publish(now);
  clearTimeout(expiry);
  expiry = next < Infinity ? setTimeout(() => reconcilePaper(), Math.min(Math.max(0, next - now) + 20, 86_400_000)) : undefined;
}

/**
 * One pane a pass put in a room (`hid` is the pass id, or the pass id and ":back" for a give that went back): out of the room
 * and off this screen once it is no longer live; on this screen while this window shows that room.
 */
function placeHere(hid: string, place: PanePlace, live: boolean, roomId: string | null, now: number, forward: boolean): void {
  const maxCols = maxPanes.peek() as Mode;
  if (!live) {
    const id = held.get(hid);
    held.delete(hid); followed.delete(hid);
    if (id !== undefined && findItem(layout.peek(), id)) closeView(id);
    if (forward && !place.cleared) { updateRoom(place.roomId, (r) => removeFromRoom(r, place, now)); clearPlace(hid); }
    return;
  }
  if (place.roomId !== roomId) { held.delete(hid); followed.delete(hid); return; }
  const l = layout.peek();
  const shown = held.get(hid);
  // Off this screen (closed here, or a zoom or a re-entry gave it a new view): look for it again, but never put back by
  // this window a pane the person closed here.
  if (shown !== undefined && !findItem(l, shown)) { held.delete(hid); followed.delete(hid); gone.add(hid); }
  if (held.has(hid)) return;
  const room = roomsState.peek().rooms.find((r) => r.id === roomId);
  const key = room ? findPlaced(room, place) : null;
  if (!key) return;
  const at = viewAt(l, key, maxCols);
  // A zoomed room shows one pane alone, in the first column.
  const same = l.items.filter((x) => x.appId === place.appId && x.viewId === place.viewId);
  const v = at && at.appId === place.appId && at.viewId === place.viewId ? at : room?.zoom && same.length === 1 ? same[0] : undefined;
  if (v) { held.set(hid, v.id); return; }
  if (gone.has(hid)) return;
  // Never over a pane of the person's: only into an empty column, a new one, or an empty dock.
  if (key === "dock" ? !dockOf(l) : key.startsWith("c") && Number(key.slice(1)) < maxCols && (columns(l).length < l.mode || l.mode < Math.min(3, maxCols))) {
    // Passed in while this window shows the room (another window pressed Hand across): put it on screen here too.
    const params = room ? sourceParams(room, { key, appId: place.appId, viewId: place.viewId })?.params : undefined;
    const id = openView({ appId: place.appId, viewId: place.viewId, params, newInstance: true, ...(key === "dock" ? { slot: "dock" as const } : { slot: "pane" as const, column: Number(key.slice(1)), placement: "beside" as const }) });
    if (id) held.set(hid, id); else gone.add(hid);
  }
}

/**
 * A lend to a window: shown on that window's screen beside its panes while the lend lasts and the window is in no room; taken
 * off once it ends. Never over a pane of the person's: when the window has no free column it waits.
 */
function windowHere(p: PanePass, roomId: string | null, now: number): void {
  const w = p.window!;
  const hid = p.id;
  if (!holderSees(p, now)) {
    const id = held.get(hid);
    held.delete(hid); followed.delete(hid); winHeld(hid, null);
    if (id !== undefined && findItem(layout.peek(), id)) closeView(id);
    return;
  }
  if (w.windowId !== selfWindowId() || roomId !== null) { held.delete(hid); followed.delete(hid); return; }
  const l = layout.peek();
  const before = held.get(hid);
  const shown = before ?? winHeld(hid);
  if (shown !== undefined && findItem(l, shown)) { held.set(hid, shown); return; }
  if (shown !== undefined) { held.delete(hid); followed.delete(hid); winHeld(hid, null); if (before !== undefined) gone.add(hid); }
  if (gone.has(hid)) return;
  const maxCols = maxPanes.peek() as Mode;
  if (columns(l).length >= Math.min(3, maxCols)) return;
  const id = openView({ appId: w.appId, viewId: w.viewId, params: ownerParams(p), newInstance: true, slot: "pane", placement: "beside" });
  if (id) { held.set(hid, id); winHeld(hid, id); } else gone.add(hid);
}

/** Read (`id` left out) or write (`null` forgets) which view shows a lend made to this window, kept for this window only. */
function winHeld(passId: string, id?: string | null): string | undefined {
  let map: Record<string, string> = {};
  try { map = JSON.parse(sessionStorage.getItem(WIN_HELD_KEY) ?? "{}") as Record<string, string>; } catch { map = {}; }
  if (id === undefined) return typeof map[passId] === "string" ? map[passId] : undefined;
  if (id === null) delete map[passId]; else map[passId] = id;
  try { sessionStorage.setItem(WIN_HELD_KEY, JSON.stringify(map)); } catch { /* private mode */ }
  return undefined;
}

function readMap(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}
function writeMap(key: string, map: Record<string, unknown>): void {
  if (PREVIEW) return; // a pack preview shares the person's storage and is no window to lend to
  try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* storage full or blocked */ }
}

interface Live { params: unknown; at: number }
const liveOf = (v: unknown): Live | undefined =>
  v && typeof v === "object" && typeof (v as Live).at === "number" ? { params: (v as Live).params ?? undefined, at: (v as Live).at } : undefined;

/**
 * The owner's view params for a lend, whichever is newer: what a window showing the owner's pane last wrote, or what the room it
 * was lent from keeps (a window that left the room stops writing, and the room's later saves win).
 */
function ownerParams(p: PanePass): unknown {
  const live = liveOf(readMap(LIVE_KEY)[p.id]);
  const from = p.from;
  const at = p.place ?? p.window;
  const owner = from?.roomId && from.key && at ? roomsState.peek().rooms.find((r) => r.id === from.roomId) : undefined;
  const src = owner && from?.key && at ? sourceParams(owner, { key: from.key, appId: at.appId, viewId: at.viewId }) : undefined;
  if (live && (!src || !owner || live.at > owner.updatedAt)) return live.params;
  return src?.params;
}

/** A lend shows its owner's pane: when the owner's view of it changes, the lent pane takes it too. */
function follow(p: PanePass): void {
  const id = held.get(p.id);
  if (!id) return;
  const params = ownerParams(p);
  const text = json(params);
  const last = followed.get(p.id);
  followed.set(p.id, text);
  if (last === undefined || last === text) return;
  const l = layout.peek();
  const item = findItem(l, id);
  if (!item || json(item.params) === text) return;
  setLayout({ ...l, items: l.items.map((x) => (x.id === id ? { ...x, params } : x)) });
  deliverParams(id, params);
}

function publish(now: number): void {
  const map = new Map<string, string>();
  const asked = new Map<string, string>();
  const locked = new Set<string>();
  const passes = paper.peek().passes;
  const byId = new Map(passes.map((p) => [p.id, p]));
  for (const [hid, id] of held) {
    const p = byId.get(hid);
    if (!p) continue;
    if (p.mode === "give" && askPending(p, now)) asked.set(id, hid);
    if (p.mode !== "lend") continue;
    map.set(id, hid);
    if (!holderMayEdit(p, now)) locked.add(id);
  }
  // The owner's side: an active lend whose pane this window shows (the same view, or the same pane of the room it came from).
  const l = layout.peek();
  const roomId = currentRoomId.peek();
  const mine = new Set(held.values());
  const out = new Map<string, string>();
  const live = readMap(LIVE_KEY);
  let liveChanged = false;
  for (const p of passes) {
    if (!isActiveLend(p, now)) { if (p.id in live) { delete live[p.id]; liveChanged = true; } continue; }
    const same = (v: { appId: string; viewId: string } | undefined) => !!v && v.appId === p.pane.appId && v.viewId === p.pane.viewId;
    let v = findItem(l, p.pane.key);
    if (!same(v) && roomId && p.from?.roomId === roomId && p.from.key) v = viewAt(l, p.from.key as PaneKey, maxPanes.peek() as Mode);
    if (!v || !same(v) || mine.has(v.id) || out.has(v.id)) continue;
    out.set(v.id, p.id);
    // Tell the holder's window what the owner's pane shows now (only for a lend that went somewhere on this device).
    if (p.place || p.window) {
      const params = cleanPassedParams(v.params);
      const was = liveOf(live[p.id]);
      if (!was || json(was.params) !== json(params)) { live[p.id] = { params: params ?? null, at: now }; liveChanged = true; }
    }
  }
  if (liveChanged) writeMap(LIVE_KEY, live);
  const same = (a: ReadonlyMap<string, string>, b: Map<string, string>) => a.size === b.size && [...b].every(([k, v]) => a.get(k) === v);
  batch(() => {
    if (!same(borrowed.peek(), map)) borrowed.value = map;
    if (!same(askedHere.peek(), asked)) askedHere.value = asked;
    if (!same(lentOut.peek(), out)) lentOut.value = out;
    setLockedPanes(locked);
  });
}

// Follow the record, the room this window is in, the rooms and the screen. The work runs a moment later, outside the effect,
// since it may change the screen it reads.
let queued: ReturnType<typeof setTimeout> | undefined;
const queue = () => { clearTimeout(queued); queued = setTimeout(() => { queued = undefined; reconcilePaper(); }, 0); };
effect(() => {
  void paper.value; void currentRoomId.value; void roomsState.value; void layout.value;
  queue();
});
// The owner's window wrote what a lent pane shows now: follow it.
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === LIVE_KEY) queue(); });
// Say on this device whether this window is in a room, so another window can offer to lend to it only while it is in none.
effect(() => { const room = currentRoomId.value; if (!isAuxiliaryWindow) sayPresence(room); });

/** Write this window's line in `PRESENCE_KEY`, keeping only the newest few windows. */
export function sayPresence(room: string | null, now = Date.now()): void {
  const map = readMap(PRESENCE_KEY);
  map[selfWindowId()] = { room, at: now };
  const keep = Object.entries(map).filter(([, v]) => v && typeof v === "object" && typeof (v as { at?: unknown }).at === "number")
    .sort((a, b) => (b[1] as { at: number }).at - (a[1] as { at: number }).at).slice(0, MAX_PRESENCE);
  writeMap(PRESENCE_KEY, Object.fromEntries(keep));
}

/** A window's name in the pass dialog and on the strip. */
export function windowName(peer: Pick<RuntimePeer, "title" | "main" | "windowId">): string {
  if (peer.main || peer.windowId === "main") return "Main window";
  const t = peer.title.trim();
  return t && t !== "Window" ? `${t} window` : "Another window";
}

/** Other windows of this Mini that are open now and said they are in no room: the windows a pane can be lent to. */
export function looseWindows(peers: readonly RuntimePeer[] = peerWindows.peek()): RuntimePeer[] {
  const map = readMap(PRESENCE_KEY);
  const self = selfWindowId();
  return peers.filter((p) => {
    const v = map[p.windowId] as { room?: unknown } | undefined;
    return p.windowId !== self && !!v && typeof v === "object" && v.room === null;
  });
}

export interface WindowLendInput { itemId: string; title: string; windowId: string; canEdit?: boolean; until?: number }

/**
 * Lend a pane on screen to another window that is in no room, on the person's press. The record follows to that window through
 * the storage event, and that window shows it beside its panes. Refused when the window is closed or in a room now.
 */
export function lendToWindow(i: WindowLendInput, now = Date.now()): { ok: true; pass: PanePass } | { ok: false; message: string } {
  const peer = peerWindows.peek().find((p) => p.windowId === i.windowId);
  if (!peer) return fail("That window is closed.");
  if (!looseWindows([peer]).length) return fail("That window is in a room now. Lend it to the room instead.");
  const l = layout.peek();
  const item = findItem(l, i.itemId);
  if (!item) return fail("That pane is no longer open.");
  if (borrowed.peek().has(item.id)) return fail("This pane is lent to this room. Only the room it came from can pass it on.");
  const cur = currentRoom.peek();
  const key = cur ? paneKeyOf(l, item.id, maxPanes.peek() as Mode) : null;
  const lentNow = cur && key ? paper.peek().passes.find((p) => isActiveLend(p, now) && p.from?.roomId === cur.id && p.from.key === key && p.pane.appId === item.appId && p.pane.viewId === item.viewId) : undefined;
  if (lentNow) return fail(`Already lent to ${lentNow.holder.name}. End the lend first.`);
  const name = windowName(peer);
  const r = recordPass({
    pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: i.title },
    mode: "lend", holder: windowHolder({ windowId: peer.windowId, name }), canEdit: i.canEdit, until: i.until, params: item.params,
    window: { windowId: peer.windowId, appId: item.appId, viewId: item.viewId },
    from: cur ? { name: cur.name, ...(key ? { roomId: cur.id, key } : {}) } : { name: LOOSE_NAME },
  }, now);
  if (!r.ok) return fail(r.message);
  toast(`Lent ${r.pass.pane.title} to ${name}.`, { icon: "users" });
  reconcilePaper(now);
  return { ok: true, pass: r.pass };
}

/** The owner's "Ask for it back" (the strip, or What crossed). Nothing moves until the holder answers. */
export function askBackHere(passId: string): boolean {
  const r = askForBack(passId);
  const p = paper.peek().passes.find((x) => x.id === passId);
  toast(r.changed && p ? `Asked ${p.holder.name} for ${p.pane.title} back. It stays there until they answer.` : r.changed ? "Asked for it back." : r.message, { icon: r.changed ? "users" : "info" });
  return r.changed;
}

/** The holder's "Keep it for now". */
export function keepHere(passId: string): boolean {
  const r = keepForNow(passId);
  const p = paper.peek().passes.find((x) => x.id === passId);
  if (r.changed && p) toast(p.mode === "lend" ? `Kept ${p.pane.title} for now. ${p.from?.roomId ? p.from.name : "Its owner"} can still end the lend.` : `Kept ${p.pane.title}. It is yours.`, { icon: "check" });
  else if (!r.changed) toast(r.message, { icon: "info" });
  return r.changed;
}

/** The holder hands a given pane back to the room it came from, on their own press. */
function giveBackGiven(p: PanePass): boolean {
  const src = p.from?.roomId ? roomsState.peek().rooms.find((r) => r.id === p.from!.roomId) : undefined;
  if (!src) { toast(p.from?.roomId ? `${p.from.name} is no longer here, so it cannot go back.` : "It came from no room, so there is nowhere for it to go back to.", { icon: "info" }); return false; }
  const id = held.get(p.id);
  const item = id ? findItem(layout.peek(), id) : undefined;
  const placed = placeInRoom(src, { appId: p.place?.appId ?? p.pane.appId, viewId: p.place?.viewId ?? p.pane.viewId, params: item?.params }, Date.now());
  if (!placed.ok) { toast(placed.message, { icon: "info" }); return false; }
  const r = recordGiveBack(p.id, placed.place);
  if (!r.changed) { toast(r.message, { icon: "info" }); return false; }
  updateRoom(src.id, () => placed.room);
  reconcilePaper();
  toast(`Gave ${p.pane.title} back to ${src.name}.`, { icon: "check" });
  return true;
}

/** Tests only: forget what this window shows. */
export function __resetPaperRoomsForTests(): void {
  held.clear(); gone.clear(); followed.clear();
  try { sessionStorage.removeItem(WIN_HELD_KEY); } catch { /* none */ }
  clearTimeout(expiry); expiry = undefined;
  clearTimeout(queued); queued = undefined;
  borrowed.value = new Map(); askedHere.value = new Map(); lentOut.value = new Map();
  setLockedPanes(new Set());
}
