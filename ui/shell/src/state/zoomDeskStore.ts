// Zoom out to the desk, the shell's side (pure logic in state/zoomDesk.ts, drawn by frame/ZoomDesk.tsx). Only while the lab
// switch `labZoomOut` (core setting labs.zoomout) is on: the desk is open or closed, the pictures it keeps, moving a pane
// from one room to another and its one-step Undo, and zooming into a room.
//
// Undo: a move changes two rooms and, when one of them is on screen, the panes. Both go back in one step: the desk's own
// Undo (the toast, the desk's button, ⌘Z on the desk) and the shell's "Undo layout change" both undo the whole move,
// because the store calls `layoutUndoTaps` before it puts the panes back.
//
// Pictures: kept in memory only, never written anywhere, at most PICTURE_LIMIT, never for a private pane, dropped when Mini
// locks, when Presenting or Glance-safe hides the screen, when the lab goes off and when the workspace changes.
import { batch, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow, presenting, shieldFromGlance } from "./audience";
import { paneFacts } from "./deskTapeStore";
import { labZoomOut } from "./labs";
import type { LayoutHistory } from "./layoutHistory";
import { paneKeyOf, roomFromArrangement, type Room } from "./rooms";
import { currentRoom, currentRoomId, enterRoom, roomEntries, rooms, roomsState, saveAsRoom, saveCurrentRoom, setRoomsState, showOnScreen } from "./roomsStore";
import { appName } from "./sidebar";
import { activeWorkspaceId, focusedId, layout, layoutHistory, layoutUndoTaps, maxPanes, toast, undoLayoutStep } from "./store";
import { findItem, type Mode } from "./layout";
import {
  MAX_DESK_COLS, SCREEN_ID, deskCards, movePane, pictureKey, picturesForPanes, restoreRooms, type DeskCard, type DeskKey, type PagePicture, type Rect,
} from "./zoomDesk";

/** The most pictures kept at once (each is a whole page). The oldest goes first. */
export const PICTURE_LIMIT = 12;

/** The desk is up. */
export const deskOpen = signal(false);
/** One picture: when it was taken and what it shows (`pictureOf`), so a pane that has since become another app is not drawn with it. */
export interface DeskPicture { src: string; at: number; of: string }
/** Pictures of panes by `pictureKey(room, pane)`. Memory only. */
export const deskPictures = signal<Record<string, DeskPicture>>({});
/** What a picture shows: the app and its view. */
export const pictureOf = (p: { appId: string; viewId: string }): string => `${p.appId}/${p.viewId}`;
/** The picture to draw for a pane of a card: one taken of the app and view that pane holds now, or none. */
export function pictureFor(pics: Record<string, DeskPicture>, roomId: string, p: { key: DeskKey; appId: string; viewId: string }): DeskPicture | undefined {
  const pic = pics[pictureKey(roomId, p.key)];
  return pic && pic.of === pictureOf(p) ? pic : undefined;
}
/** A pane picked up with the keyboard (M), waiting for a room to drop it in (Enter) or Escape. */
export const deskCarry = signal<{ from: string; key: DeskKey } | null>(null);
/** Pictures may not be shown or kept now (locked, Presenting, someone beside you). */
export const picturesHidden = () => lockedNow.value || presenting.value || shieldFromGlance.value;

// ---------------------------------------------------------------- open and close

/** Zoom out. Does nothing with the lab off or while Mini is locked. */
export function openDesk(): boolean {
  if (!labZoomOut.peek() || lockedNow.peek()) return false;
  saveCurrentRoom(); // the room on screen is drawn as it is now
  batch(() => { deskOpen.value = true; deskCarry.value = null; });
  const n = deskCardsNow().length;
  announce(`Zoomed out to the desk: ${n} ${n === 1 ? "room" : "rooms"}. Arrows move between rooms, Enter zooms in, M moves a pane, Escape goes back.`);
  return true;
}
/** Back in, to the window as it is. */
export function closeDesk() {
  if (!deskOpen.peek()) return;
  batch(() => { deskOpen.value = false; deskCarry.value = null; });
}
export function toggleDesk() { if (deskOpen.peek()) closeDesk(); else openDesk(); }

/** Zoom into a card: enter that room (one undo step, as Rooms does), or for the room on screen just go back in. */
export function zoomInto(id: string): boolean {
  if (id === SCREEN_ID || id === currentRoomId.peek()) { closeDesk(); return true; }
  const ok = enterRoom(id);
  if (ok) closeDesk();
  return ok;
}

/** "Save as room" on the screen card: the screen becomes a room on the desk. */
export function saveScreenFromDesk(): Room | null {
  const r = saveAsRoom();
  if (r) moveKeys(SCREEN_ID, r.id);
  return r;
}

// ---------------------------------------------------------------- what is on the desk

/** The screen as a room, for the card that stands for it while no room is current. Null for an empty screen. */
export function screenRoom(now = Date.now()): Room | null {
  const l = layout.peek();
  if (!l.items.some((i) => i.slot !== "sidebar-panel")) return null;
  return roomFromArrangement(l, roomEntries.peek(), { maxCols: maxPanes.peek() as Mode, now }, { id: SCREEN_ID, name: "On screen now", origin: "save", focusedId: focusedId.peek() });
}

/** Every card, in the Rooms list's order (read it in a component to follow changes). */
export function deskCardsNow(): DeskCard[] {
  const cur = currentRoom.value ? currentRoomId.value : null;
  void layout.value; // the screen card follows the panes
  return deskCards(rooms.value, cur, cur ? null : screenRoom());
}

// ---------------------------------------------------------------- pictures

function keepPictures(add: Record<string, { src: string; of: string }>, now: number) {
  if (!Object.keys(add).length) return;
  const next = { ...deskPictures.peek() };
  for (const [k, p] of Object.entries(add)) next[k] = { src: p.src, at: now, of: p.of };
  const keys = Object.keys(next).sort((a, b) => next[b]!.at - next[a]!.at);
  for (const k of keys.slice(PICTURE_LIMIT)) delete next[k];
  deskPictures.value = next;
}
function moveKeys(fromRoom: string, toRoom: string) {
  const cur = deskPictures.peek();
  const next: typeof cur = {};
  let changed = false;
  for (const [k, v] of Object.entries(cur)) {
    if (k.startsWith(`${fromRoom}|`)) { next[`${toRoom}|${k.slice(fromRoom.length + 1)}`] = v; changed = true; } else next[k] = v;
  }
  if (changed) deskPictures.value = next;
}
export function forgetPictures() { if (Object.keys(deskPictures.peek()).length) deskPictures.value = {}; }

/**
 * Keep the pictures the desktop took of the pages on screen (state/occlusion.ts `snapshots`) as pictures of the room on
 * screen: each picture goes to the pane it covers. `panes`: the panes on screen and where they are. Private panes are
 * skipped; nothing is kept while pictures are hidden.
 */
export function takePictures(pages: readonly PagePicture[], panes: readonly (Rect & { id: string })[], now = Date.now()): number {
  if (!labZoomOut.peek() || lockedNow.peek() || presenting.peek() || shieldFromGlance.peek() || !pages.length) return 0;
  const l = layout.peek();
  const room = currentRoom.peek()?.id ?? SCREEN_ID;
  const byView = picturesForPanes(pages, panes);
  const add: Record<string, { src: string; of: string }> = {};
  for (const [id, src] of Object.entries(byView)) {
    const item = findItem(l, id);
    if (!item || paneFacts(item, l).private) continue;
    const key = paneKeyOf(l, id, maxPanes.peek() as Mode);
    if (key && key !== "side") add[pictureKey(room, key)] = { src, of: pictureOf(item) };
  }
  keepPictures(add, now);
  return Object.keys(add).length;
}

// ---------------------------------------------------------------- moving a pane between rooms

interface Move { token: number; before: Room[]; step: LayoutHistory | null; label: string; screen: boolean; current: string | null }
let lastMove: Move | null = null;
let moveSeq = 0;
/** For the desk's Undo button. */
export const canUndoDeskMove = signal(false);

function setLast(m: Move | null) { lastMove = m; canUndoDeskMove.value = !!m; }

/**
 * Move the pane at `key` of the card `fromId` into the card `toId` (rooms, or the screen card). The two rooms change in
 * one write; when one of them is on screen the panes follow in the same step. A toast says what moved, with an Undo.
 */
export function moveDeskPane(fromId: string, key: DeskKey, toId: string): boolean {
  if (!labZoomOut.peek()) return false;
  saveCurrentRoom();
  const s = roomsState.peek();
  const cur = currentRoom.peek()?.id ?? null;
  const screen = cur ? null : screenRoom();
  const get = (id: string) => (id === SCREEN_ID ? screen : s.rooms.find((r) => r.id === id) ?? null);
  const from = get(fromId);
  const to = get(toId);
  if (!from || !to) return false;
  const r = movePane(from, key, to, Date.now(), toId === SCREEN_ID ? maxPanes.peek() : MAX_DESK_COLS);
  if (!r.ok) { toast(r.reason, { icon: "warn" }); announce(r.reason); return false; }
  const before = [from, to].filter((x) => x.id !== SCREEN_ID);
  const changed = [r.from, r.to].filter((x) => x.id !== SCREEN_ID);
  const h0 = layoutHistory.peek();
  setRoomsState({ ...s, rooms: s.rooms.map((x) => changed.find((c) => c.id === x.id) ?? x) });
  // The room on screen (or the screen itself) gained or lost a pane: the panes follow, as one undo step.
  const shown = [r.from, r.to].find((x) => x.id === SCREEN_ID || x.id === cur);
  if (shown) showOnScreen(shown);
  const h = layoutHistory.peek();
  // The picture goes with the pane; the source room's other columns shifted, so its pictures are dropped.
  const pics = { ...deskPictures.peek() };
  const moved = pics[pictureKey(fromId, key)];
  for (const k of Object.keys(pics)) if (k.startsWith(`${fromId}|`) || k === pictureKey(toId, r.toKey)) delete pics[k];
  if (moved) pics[pictureKey(toId, r.toKey)] = moved;
  deskPictures.value = pics;
  const label = `Moved ${appName(r.appId)} to ${to.name}.`;
  const token = ++moveSeq;
  setLast({ token, before, step: shown && h !== h0 ? h : null, label, screen: fromId === SCREEN_ID || toId === SCREEN_ID, current: cur });
  announce(`${label} Undo available.`);
  toast(label, { action: "Undo", icon: "check", ttl: 10_000, onAction: () => { undoDeskMove(token); } });
  return true;
}

function restoreMove(m: Move) {
  const s = roomsState.peek();
  setRoomsState({ ...s, rooms: restoreRooms(s.rooms, m.before) });
  setLast(null);
  announce("Move undone.");
}

/**
 * Undo the last desk move, whole: both rooms as they were and, when the panes changed, the panes as they were. `token`
 * (from a toast) undoes only the move that toast was for.
 */
export function undoDeskMove(token?: number): boolean {
  const m = lastMove;
  if (!m || (token !== undefined && m.token !== token)) return false;
  // The tap below puts the rooms back in the same step. Through `undoLayoutStep` (Kin round one hundred and twenty-three), as
  // every Undo goes, so a step that knows the change about to be undone is its own goes first; true when it took it over.
  if (m.step && layoutHistory.peek() === m.step) { const r = undoLayoutStep(); return typeof r === "boolean" ? r : true; }
  if (m.step && m.screen) {
    // The panes changed since, and the screen is no room to put back from: undoing the room's half alone would close
    // the pane in the room and not reopen it on screen. Leave both as they are and say so.
    setLast(null);
    const why = "The panes changed after that move, so it was not undone. Nothing was closed; move the pane back from the desk.";
    toast(why, { icon: "warn" });
    announce(why);
    return false;
  }
  restoreMove(m);
  // Something else changed the panes since: the room on screen is put back as it is now stored.
  const cur = currentRoom.peek();
  if (m.step && cur && cur.id === m.current) showOnScreen(cur);
  return true;
}

// The shell's own "Undo layout change" reaching the step a desk move made undoes the rooms half too.
layoutUndoTaps.add((h) => { if (lastMove?.step && h === lastMove.step) restoreMove(lastMove); });

// ---------------------------------------------------------------- staying safe

effect(() => {
  // Locking, Presenting, someone beside you or the lab going off: the pictures go, and a lock or the lab closes the desk.
  const hide = lockedNow.value || presenting.value || shieldFromGlance.value || !labZoomOut.value;
  if (hide) forgetPictures();
  if (lockedNow.value || !labZoomOut.value) { closeDesk(); setLast(null); }
});
// A room deleted (here or in another window): its pictures go with it.
effect(() => {
  const ids = new Set(rooms.value.map((r) => r.id));
  const all = Object.entries(deskPictures.peek());
  const keep = all.filter(([k]) => { const room = k.slice(0, k.indexOf("|")); return room === SCREEN_ID || ids.has(room); });
  if (keep.length !== all.length) deskPictures.value = Object.fromEntries(keep);
});
let pictureWs = activeWorkspaceId.peek();
effect(() => {
  const ws = activeWorkspaceId.value;
  if (ws === pictureWs) return;
  pictureWs = ws;
  forgetPictures(); closeDesk(); setLast(null);
});

/** Tests only. */
export function __resetDeskForTests() {
  batch(() => { deskOpen.value = false; deskPictures.value = {}; deskCarry.value = null; });
  setLast(null);
}
