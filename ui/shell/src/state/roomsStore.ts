// Rooms, the shell's side (ROOMS-SPEC.md 3.6 and 4.5): the rooms of the active workspace, the room this window is in,
// autosave, the "you keep opening this split" detector, and the actions the sidebar and the palette call.
// The pure model is state/rooms.ts.
//
// Storage: `localStorage["mini.rooms.v1." + workspace]`, written 600 ms after the last change (like the workspace
// layout) or at once when the window is hidden or goes away, followed across windows with the `storage` event. The room this window is in lives in memory and in
// `sessionStorage["mini.rooms.cur"]`, so two windows can sit in different rooms.
import { batch, computed, effect, signal } from "@preact/signals";
import { callFrame, frameById } from "../frame/bridge";
import { announce } from "./announce";
import { MIN_PANE, applyWidths, columns, dockOf, resizePair, weights, type Mode, type ShellLayout } from "./layout";
import {
  MAX_ROOMS, addMember, addRoom, arrangementSig, creditArrangement, deleteRoom, dismissSuggestion, emptyRooms, isRoomOnScreen, moveRoom, newRoomId, noteArrangement, orderedRooms, placeExactly,
  PANE_KEYS, isPrivate, kinEntries, kinGraph, kinAnnouncement, kinThreadListed, mergeRooms, panesShowing, parseRooms, refKey, roomRefs, roomsRead, putRoom, removeMember, renameRoom, restoreRoom, roomFromArrangement, roomLayout, serializeRooms, shouldSuggest, suggestionText, syncRoom, tabsToRestore, unpinRoom, viewAt, visitRoom,
  snapWeight, zoomRoom, type KinRelative, type PaneKey, type Room, type RoomOrigin, type RoomsState,
} from "./rooms";
import { bundleEnv, suggestName } from "./savedLayouts";
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { audienceContext } from "./audience";
import { glanceAudience } from "./glanceSafeStore";
import { noteSeenTitles } from "./kinSeen";
import { labKin } from "./labs";
import { restoreRoomTabs } from "./roomTabs";
import { appName, entries, sidebarLayoutEntries } from "./sidebar";
import { keepDamaged } from "./keepDamaged";
import { keyOf, type SbEntry } from "./sidebarModel";
import { activeWorkspaceId, apps, focusView, focusedId, itemTitle, layout, maxPanes, recordLayout, replaceLayout, setLayout, tabletMode, toast } from "./store";
import { paneCountWords } from "./tabletRooms";
import { toolbarStates } from "./toolbar";

export const ROOMS_KEY = "mini.rooms.v1";
export const CURRENT_KEY = "mini.rooms.cur";
/** Autosave and storage writes wait this long after the last change. */
export const SAVE_DELAY = 600;
/** How long the Undo of a delete stays up. */
export const UNDO_MS = 10_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const session = typeof sessionStorage === "undefined" ? undefined : sessionStorage;
export const roomsKey = (ws: string) => `${ROOMS_KEY}.${ws || "default"}`;

/** Rooms that do not read are copied aside before a save goes over them. Throws when there is no room for the copy. */
const keepUnread = (ws: string) => keepDamaged(roomsKey(ws), roomsRead, "your saved rooms");
/** What was stored when this window last read or wrote it, and those words: another window's change is measured from it. */
let stored: { raw: string | null; state: RoomsState } = { raw: null, state: emptyRooms() };
function look(ws: string): { raw: string | null; state: RoomsState } {
  try { keepUnread(ws); } catch { /* storage is off, or no room for the copy: `flushRooms` does not write over it */ }
  try {
    const raw = local?.getItem(roomsKey(ws)) ?? null;
    return { raw, state: parseRooms(raw) };
  } catch { return { raw: null, state: emptyRooms() }; }
}
/** The rooms of the workspace that is open, or opening. */
function read(ws: string): RoomsState { stored = look(ws); return stored.state; }
/** What another window saved since this one last looked, laid under the change made here that is not written yet. */
function takeInOther(ws: string): void {
  try {
    const raw = local?.getItem(roomsKey(ws)) ?? null;
    // Taken off this device, or not read whole: nothing in it says what the other window meant to leave out.
    if (raw === stored.raw || raw === null || !roomsRead(JSON.parse(raw))) return;
  } catch { return; }
  const was = stored.state, theirs = read(ws);
  roomsState.value = mergeRooms(was, roomsState.peek(), theirs);
}
function readCurrent(ws: string): string | null {
  try {
    const v = JSON.parse(session?.getItem(CURRENT_KEY) ?? "null") as { ws?: unknown; id?: unknown } | null;
    return v && v.ws === ws && typeof v.id === "string" ? v.id : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- signals

let loadedWs = activeWorkspaceId.peek();
/** The active workspace's rooms. */
export const roomsState = signal<RoomsState>(read(loadedWs));
/** The room this window is in, or null (Loose). */
export const currentRoomId = signal<string | null>(readCurrent(loadedWs));
/** The rooms in list order. */
export const rooms = computed(() => orderedRooms(roomsState.value.rooms));
export const currentRoom = computed<Room | null>(() => roomsState.value.rooms.find((r) => r.id === currentRoomId.value) ?? null);
/**
 * The rows Rooms works from: the sidebar's rows, with the kin apps published (`from`) only while the Kin lab is on. With it
 * off no row carries `from`, so nothing is drawn and nothing new is stored on a room.
 */
export const roomEntries = computed(() => kinEntries(entries.value, labKin.value) as SbEntry[]);
export const roomLayoutEntries = computed(() => sidebarLayoutEntries.value === entries.value
  ? roomEntries.value : kinEntries(sidebarLayoutEntries.value, labKin.value) as SbEntry[]);
/** Omit horizontal tabs before counting kin. A saved room can still reference those open tabs. */
export const hiddenKinKeys = computed(() => {
  if (sidebarLayoutEntries.value.length === entries.value.length) return undefined;
  const visible = new Set(sidebarLayoutEntries.value);
  return new Set(entries.value.filter(e => !visible.has(e)).map(keyOf));
});
/**
 * Kin, round one hundred and eighty-six (state/kinSeen.ts): the last title of each row seen while the lab is on and only the
 * person is looking, by key, so a relative that has gone since is still called by it on a pulled thread and in a row's mark.
 * In memory only: nothing is stored or sent, it is let go when the lab is turned off or the workspace changes, and a private
 * row (its own mark, or its app's) is never noted.
 */
export const kinSeen = signal<ReadonlyMap<string, string>>(new Map());
/** Nobody else may be looking: Mini is not locked, not Presenting, and Glance-safe says it is just you. */
const onlyYou = () => { const a = audienceContext.value; return !a.locked && !a.presenting && glanceAudience.value === "you"; };
/** The workspace the notes are for; undefined while the lab is off, so the one on hand when it is switched on is taken as is. */
let kinSeenWs: string | undefined = activeWorkspaceId.peek();
effect(() => {
  // With the lab off nothing else is read (no rows, apps, workspace or audience), so the lab costs nothing.
  if (!labKin.value) {
    kinSeenWs = undefined;
    if (kinSeen.peek().size) kinSeen.value = new Map();
    return;
  }
  const ws = activeWorkspaceId.value;
  if (kinSeenWs === undefined) kinSeenWs = ws;
  if (ws !== kinSeenWs) {
    // The rows on hand may still be the last workspace's, so nothing is noted until they change.
    kinSeenWs = ws;
    if (kinSeen.peek().size) kinSeen.value = new Map();
    return;
  }
  // While someone else may see the screen, titles may be stand-ins (Glance-safe, a redacted row): note nothing.
  if (!onlyYou()) return;
  const rows = roomEntries.value;
  // A store value that is not a list (a host answer gone wrong, a test's stand-in) is read as no apps.
  const list = apps.value;
  const byId = new Map(Array.isArray(list) ? list.map((a) => [a.id, a] as const) : []);
  const next = noteSeenTitles(kinSeen.peek(), rows, (e) => isPrivate(e) || rowIsPrivate(sidebarRowsPrivate(byId.get(e.appId)?.manifest), e));
  if (next !== kinSeen.peek()) kinSeen.value = next;
});
/** The names `kinGraph` may give a relative that has gone: none while the lab is off or someone else may be looking. */
export const kinSeenNames = computed<ReadonlyMap<string, string> | undefined>(() => (labKin.value && onlyYou() ? kinSeen.value : undefined));
/** "You keep opening Browser beside Editor." when a split is worth saving, else null. */
export const suggestion = signal<string | null>(null);
/** Set while `enterRoom` applies a room, so the transition is not autosaved into it (E5). */
let applying = false;
/** Panes of the current room still being put back to the tab they had (state/roomTabs.ts): autosave keeps what the room knows. */
let restoring: Set<PaneKey> = new Set();
/** Set while a miniature grip is dragged: autosave waits for the release (E4). */
export const roomResizing = signal(false);

// ---------------------------------------------------------------- persistence

let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writeWs = loadedWs;
let saidFull = false;
/** Write the pending change now. */
export function flushRooms() {
  if (!writeTimer) return;
  clearTimeout(writeTimer);
  writeTimer = undefined;
  try {
    keepUnread(writeWs);
    takeInOther(writeWs);
    const raw = serializeRooms(roomsState.peek());
    local?.setItem(roomsKey(writeWs), raw);
    stored = { raw, state: roomsState.peek() };
    saidFull = false;
  } catch { // private mode or full: rooms keep working in memory
    if (!saidFull) toast("This change to your rooms is not saved, because Mini's storage on this device is full.", { icon: "warn" });
    saidFull = true;
  }
}
/** The rooms of a workspace, also of one that is not open. */
export const roomsIn = (ws: string): readonly Room[] => (roomsKey(ws) === roomsKey(loadedWs) ? roomsState.peek() : look(ws).state).rooms;
/**
 * Puts rooms from a kept copy (state/keptCopies.ts) after the ones here. What a room of now holds stays its own: a tab or a note is
 * in one room. Throws, with nothing changed, when they cannot be saved.
 */
export function addRooms(ws: string, back: readonly Room[]): void {
  const open = roomsKey(ws) === roomsKey(loadedWs);
  if (open) flushRooms();
  const now = open ? roomsState.peek() : look(ws).state, held = new Set(now.rooms.flatMap(roomRefs).map(refKey));
  const next = { ...now, rooms: [...now.rooms, ...back.map((r) => ({ ...r, members: r.members.filter((m) => !held.has(refKey(m))) }))] };
  keepUnread(ws);
  const raw = serializeRooms(next);
  localStorage.setItem(roomsKey(ws), raw);
  if (open) { stored = { raw, state: next }; roomsState.value = next; }
}
function commit(next: RoomsState) {
  if (next === roomsState.peek()) return;
  roomsState.value = next;
  writeWs = loadedWs;
  // One write at most SAVE_DELAY after the first change: later changes ride along (the write reads the state then),
  // so the detector settling on the same arrangement can't keep pushing the write back.
  if (!writeTimer) writeTimer = setTimeout(flushRooms, SAVE_DELAY);
}
function setCurrent(id: string | null) {
  currentRoomId.value = id;
  try { session?.setItem(CURRENT_KEY, JSON.stringify({ ws: loadedWs, id })); } catch { /* private mode */ }
}

if (typeof window !== "undefined") {
  // Another window saved: follow it. A change made here that is not written yet is laid together with it, and written in its time.
  window.addEventListener("storage", (e) => {
    if (e.key !== roomsKey(loadedWs)) return;
    if (writeTimer) takeInOther(loadedWs); else roomsState.value = read(loadedWs);
    if (currentRoomId.peek() && !roomsState.peek().rooms.some((r) => r.id === currentRoomId.peek())) setCurrent(null); // deleted elsewhere (E9)
  });
  window.addEventListener("pagehide", saveRoomsNow);
  // A window that is hidden may never say pagehide (a desktop window closed while hidden, a tab the system drops).
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveRoomsNow(); });
}
/** The window is going away: what is on screen goes into the room it is in when its autosave was still waiting, then everything is written. */
function saveRoomsNow() {
  // As the autosave does (`settle`): only the window with the focus writes layout changes, and never in the middle of a drag.
  if (autoTimer && !roomResizing.peek() && document.hasFocus()) saveCurrentRoom();
  flushRooms();
}

// A workspace switch loads that workspace's rooms. It never enters a room: the current room is the one the restored
// layout already shows, if any (E11, E12).
effect(() => {
  const ws = activeWorkspaceId.value;
  if (ws === loadedWs) return;
  flushRooms();
  loadedWs = ws;
  restoring = new Set();
  batch(() => { roomsState.value = read(ws); currentRoomId.value = null; suggestion.value = null; });
});

// ---------------------------------------------------------------- autosave and the detector

/** The tab a view's own toolbar says it shows (null: none, or a private one), or undefined when it has no toolbar. */
const activeTabOf = (viewId: string): string | null | undefined => {
  const bar = toolbarStates.peek()[viewId];
  return bar ? (bar.private ? null : bar.tabId) : undefined;
};
const live = () => ({ maxCols: maxPanes.peek() as Mode, now: Date.now(), activeTab: activeTabOf, restoring });
let autoTimer: ReturnType<typeof setTimeout> | undefined;
let lastSig = "";
let lastSigAt = 0;

/** Take what is on screen into the current room now (leaving it, or a window closing). */
export function saveCurrentRoom() {
  const r = currentRoom.peek();
  if (!r || applying) return;
  const l = layout.peek();
  // Never autosave an empty screen into a room (E6).
  if (!columns(l).length && !dockOf(l)) return;
  commit(putRoom(roomsState.peek(), syncRoom(r, l, roomEntries.peek(), live(), focusedId.peek())));
}

function settle() {
  autoTimer = undefined;
  if (applying || roomResizing.peek()) return;
  const l = layout.peek();
  const maxCols = maxPanes.peek() as Mode;
  const now = Date.now();
  const s = roomsState.peek();
  const cur = currentRoom.peek();
  if (cur) {
    // Only the focused window writes layout changes (3.6); an unfocused one leaves the room alone.
    if (typeof document === "undefined" || document.hasFocus()) saveCurrentRoom();
  } else {
    // Loose: if the screen shows a room (a reload, a workspace restore), that room is current again (E12).
    const match = s.rooms.find((r) => isRoomOnScreen(r, l, maxCols));
    if (match) setCurrent(match.id);
  }
  // The detector: count the arrangement once each time it settles, and credit the previous one with its time on screen.
  const sig = arrangementSig(l, maxCols);
  let next = roomsState.peek();
  if (lastSig && lastSig !== sig) next = creditArrangement(next, lastSig, now - lastSigAt);
  if (sig !== lastSig) { next = noteArrangement(next, l, maxCols, now); lastSig = sig; lastSigAt = now; }
  commit(next);
  refreshSuggestion();
}
function refreshSuggestion() {
  const l = layout.peek();
  const maxCols = maxPanes.peek() as Mode;
  const now = Date.now();
  let s = roomsState.peek();
  if (lastSig) { s = creditArrangement(s, lastSig, now - lastSigAt); lastSigAt = now; if (s !== roomsState.peek()) commit(s); }
  suggestion.value = !currentRoomId.peek() && shouldSuggest(s, l, maxCols, now) ? suggestionText(l, appName, maxCols) : null;
}
/**
 * The detector and autosave start on first use, not at import: the sidebar's rows (`entries`) read the installed apps,
 * which other modules may still be loading, and a person who never uses Rooms pays nothing for them. First use is the
 * Rooms list drawing, any room action, or saved rooms being there when the shell starts (armed after load).
 */
let armed = false;
export function armRooms() {
  if (armed) return;
  armed = true;
  effect(() => {
    // Re-arm on any change to what is on screen, the focus or the rows the panes hold.
    void layout.value; void focusedId.value; void roomEntries.value; void roomResizing.value;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(settle, SAVE_DELAY);
  });
  // The ten-minute rule needs time to pass with nothing changing: look again every minute.
  if (typeof window !== "undefined") setInterval(() => { if (!applying) refreshSuggestion(); }, 60_000);
}
if (typeof window !== "undefined" && (roomsState.peek().rooms.length || currentRoomId.peek())) setTimeout(armRooms, 0);

// ---------------------------------------------------------------- actions

const NAME_OF = (r: Room) => `“${r.name}”`;

/**
 * The room's arrangement is on screen: bring back the tab each pane was on. A later visit (or leaving) ends this one: its
 * set is replaced, so whatever is still running finds it is no longer current and stops.
 */
function bringTabsBack(room: Room) {
  const maxCols = maxPanes.peek() as Mode;
  const list = tabsToRestore(room, layout.peek(), maxCols);
  const mine = new Set(list.map((t) => t.key));
  restoring = mine;
  if (!list.length) return;
  const wanted = focusedId.peek();
  void restoreRoomTabs(list, {
    entries: () => roomEntries.peek(),
    onScreen: () => new Set(PANE_KEYS.flatMap((k) => viewAt(layout.peek(), k, maxPanes.peek() as Mode)?.id ?? [])),
    activeTab: activeTabOf,
    ready: (viewId) => !!frameById(viewId)?.ready,
    ask: async (viewId, tab) => {
      const frame = frameById(viewId);
      return !!frame && !(await callFrame(frame, "sidebar.activate", { id: tab }, 3_000)).error;
    },
    current: () => restoring === mine && currentRoomId.peek() === room.id,
    settled: (key) => { mine.delete(key); },
    refocus: (tookIt) => { if (wanted && tookIt !== wanted && focusedId.peek() === tookIt) focusView(wanted); },
  });
}

/**
 * Enter a room (4.5): save the room being left, then put this room's arrangement on screen in one undo step. The views
 * the old arrangement had are parked, not closed (`[]` goes to `replaceLayout`), so going back is instant.
 */
export function enterRoom(id: string): boolean {
  armRooms();
  if (applying) return false; // one switch at a time
  const room = roomsState.peek().rooms.find((r) => r.id === id);
  if (!room) return false;
  if (currentRoomId.peek() === id && isRoomOnScreen(room, layout.peek(), maxPanes.peek() as Mode)) { announce(`Already in ${room.name}`); return true; }
  saveCurrentRoom();
  const out = roomLayout(room, layout.peek(), bundleEnv());
  if (out.layout === layout.peek() && !isRoomOnScreen(room, layout.peek(), maxPanes.peek() as Mode)) {
    toast(`Nothing in ${NAME_OF(room)} can be opened here.`, { icon: "warn" });
    return false;
  }
  applying = true;
  try {
    replaceLayout(out.layout, [], out.focus);
    batch(() => { setCurrent(id); commit(visitRoom(roomsState.peek(), id, Date.now())); suggestion.value = null; });
    bringTabsBack(room);
  } finally {
    // Let the transition settle before autosave may write again.
    setTimeout(() => { applying = false; }, SAVE_DELAY + 50);
  }
  const cols = columns(out.layout);
  // Rooms on a tablet (labs.tabletrooms): a three-pane room folds to two side by side and a slide-over, and says so.
  announce(`Entered ${room.name}, ${paneCountWords(cols.length, tabletMode.peek(), cols[2] ? appName(cols[2].appId) : undefined)}`);
  if (out.skipped.length) {
    const names = out.skipped.map(appName);
    toast(`${names.join(", ")} ${names.length === 1 ? "isn't" : "aren't"} installed here. Opened the rest.`, { icon: "warn" });
  }
  return true;
}

/** Leave the room: the arrangement stays on screen, Loose (no room is current). */
export function leaveRoom() {
  saveCurrentRoom();
  restoring = new Set();
  setCurrent(null);
}

/** Save the arrangement on screen as a new room and make it current. Null when the list is full. */
export function saveAsRoom(o: { name?: string; origin?: RoomOrigin; stack?: string } = {}): Room | null {
  armRooms();
  const s = roomsState.peek();
  if (s.rooms.length >= MAX_ROOMS) {
    const oldest = [...s.rooms].sort((a, b) => a.visitedAt - b.visitedAt)[0];
    toast(`You have ${MAX_ROOMS} rooms, the most Mini keeps here. Delete one to save another${oldest ? `, like ${NAME_OF(oldest)}` : ""}.`, { icon: "warn" });
    return null;
  }
  const l = layout.peek();
  const taken = s.rooms.map((r) => r.name);
  const name = o.name?.trim() || suggestName(l, maxPanes.peek() as Mode, (i) => itemTitle(i).app, true, taken) || "Room";
  const room = roomFromArrangement(l, roomEntries.peek(), live(), { id: newRoomId(), name, origin: o.origin ?? "save", focusedId: focusedId.peek(), stack: o.stack });
  batch(() => { commit(addRoom(s, room)); setCurrent(room.id); suggestion.value = null; });
  announce(`Saved ${room.name} as a room`);
  return room;
}

/** "Save" on the suggestion. */
export const acceptSuggestion = () => saveAsRoom({ origin: "split" });
/** "Not now" on the suggestion: never for this arrangement again. */
export function dismissRoomSuggestion() {
  commit(dismissSuggestion(roomsState.peek(), layout.peek(), maxPanes.peek() as Mode, Date.now()));
  suggestion.value = null;
}

export function renameRoomTo(id: string, name: string): boolean {
  const before = roomsState.peek();
  commit(renameRoom(before, id, name, Date.now()));
  const r = roomsState.peek().rooms.find((x) => x.id === id);
  if (roomsState.peek() !== before && r) { announce(`Renamed to ${r.name}`); return true; }
  return false;
}

/** Delete with no dialog and an Undo for ten seconds. Its tabs stay open; the screen stays as it is (Loose). */
export function deleteRoomWithUndo(id: string): boolean {
  const { state, removed, index } = deleteRoom(roomsState.peek(), id);
  if (!removed) return false;
  batch(() => { commit(state); if (currentRoomId.peek() === id) setCurrent(null); });
  announce(`Deleted ${removed.name}. Undo available`);
  toast(`Deleted ${NAME_OF(removed)}.`, {
    action: "Undo", ttl: UNDO_MS, icon: "trash",
    onAction: () => { commit(restoreRoom(roomsState.peek(), removed, index)); announce(`Restored ${removed.name}`); },
  });
  return true;
}

/** Place a room in the list (drag, or Alt+Up / Alt+Down). */
export function placeRoom(id: string, to: number) { commit(moveRoom(roomsState.peek(), id, to, Date.now())); }
/** Seasons (labs.seasons): exactly these rooms at the top of the list, in this order; the rest go back to recency order. */
export function placeRooms(ids: readonly string[]) { commit(placeExactly(roomsState.peek(), ids, Date.now())); }
/** Back to recency order. */
export function unplaceRoom(id: string) { commit(unpinRoom(roomsState.peek(), id, Date.now())); }

/** Focus a pane of the current room (a cell of the big miniature). Never changes the layout. */
export function focusRoomPane(key: PaneKey) {
  const v = viewAt(layout.peek(), key, maxPanes.peek() as Mode);
  if (v) focusView(v.id);
}

/** Show one pane of the current room alone, or the whole room again (Z on a cell). */
export function toggleZoom(key: PaneKey) {
  const r = currentRoom.peek();
  if (!r) return;
  const zoom = r.zoom === key ? null : key;
  if (!zoom) saveCurrentRoom();
  commit(zoomRoom(roomsState.peek(), r.id, zoom, Date.now()));
  const room = roomsState.peek().rooms.find((x) => x.id === r.id)!;
  applying = true;
  try {
    const out = roomLayout(room, layout.peek(), bundleEnv());
    replaceLayout(out.layout, [], out.focus);
    bringTabsBack(room);
  } finally { setTimeout(() => { applying = false; }, SAVE_DELAY + 50); }
  announce(zoom ? `Showing one pane of ${room.name}` : `Showing all of ${room.name}`);
}

/**
 * Move the seam between pane `i` and `i + 1` of the screen by `df` of the stage (the miniature's grips). The real panes
 * follow at once; autosave takes the result into the room.
 */
export function resizeRoomPanes(i: number, df: number, o: { free?: boolean; stageW: number }): [number, number] | null {
  const l = layout.peek();
  const cols = columns(l);
  if (i < 0 || i + 1 >= cols.length) return null;
  const ws = weights(cols);
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const stage = Math.max(1, o.stageW);
  const px = ws.map((w) => (w / total) * stage);
  let next = resizePair(px, i, df * stage, MIN_PANE);
  if (!o.free) {
    // Snap the seam to a detent of the pair (1/4, 1/3, 1/2, 2/3, 3/4), still keeping both sides wide enough.
    const pair = next[i] + next[i + 1];
    const f = snapWeight(next[i] / pair, 0.03);
    next = resizePair(next, i, f * pair - next[i], MIN_PANE);
  }
  setLayout(applyWidths(l, next));
  const pair = next[i] + next[i + 1];
  const a = Math.round((next[i] / pair) * 100);
  return [a, 100 - a];
}
/** A grip drag starts: one undo step for the whole drag, autosave waits for the release. */
export function beginRoomResize() { recordLayout(); roomResizing.value = true; }
export function endRoomResize() { roomResizing.value = false; }

/** Put an entry in a room (dropped on its miniature, or "Move to room"), out of any other. */
export function moveEntryToRoom(e: SbEntry, roomId: string) {
  const before = roomsState.peek();
  commit(addMember(before, roomId, e, Date.now()));
  const r = roomsState.peek().rooms.find((x) => x.id === roomId);
  if (roomsState.peek() !== before && r) toast(`Moved to ${NAME_OF(r)}.`);
  else if (e.private || e.redacted) announce("Private tabs are not kept in rooms");
}
/**
 * Passing paper (labs.paper, state/paperRoomsStore.ts): change one room's saved arrangement on the person's own press (a pane
 * passed into it, or taken back out). `f` returns the room as it should be, or the same room to change nothing.
 */
export function updateRoom(id: string, f: (r: Room) => Room): boolean {
  const before = roomsState.peek();
  const r = before.rooms.find((x) => x.id === id);
  if (!r) return false;
  const next = f(r);
  if (next === r) return false;
  commit(putRoom(before, next));
  return roomsState.peek() !== before;
}

/** Take an entry out of its room: it goes to the hallway. */
export function moveEntryToHallway(e: SbEntry) { commit(removeMember(roomsState.peek(), e, Date.now())); }

/** Make a room from a stack (tab group): the arrangement on screen, with the group's tabs as members. */
export function roomFromStack(pileId: string, title: string) { return saveAsRoom({ name: title, origin: "stack", stack: pileId }); }

/**
 * Zoom out to the desk (state/zoomDeskStore.ts): replace the rooms state in one write, for a pane moved between rooms or
 * the Undo of that move. Rooms not named in the change stay as they are.
 */
export function setRoomsState(next: RoomsState) { armRooms(); commit(next); }

/**
 * Zoom out to the desk: put `room`'s arrangement on screen in one undo step without entering or visiting it (the room on
 * screen gained or lost a pane on the desk). Views it drops are parked, as when entering a room, and the transition is not
 * autosaved. False when nothing in it can open here.
 */
export function showOnScreen(room: Room): boolean {
  armRooms();
  if (applying) return false;
  const out = roomLayout(room, layout.peek(), bundleEnv());
  if (out.layout === layout.peek() && !isRoomOnScreen(room, layout.peek(), maxPanes.peek() as Mode)) return false;
  applying = true;
  try { replaceLayout(out.layout, [], out.focus); }
  finally { setTimeout(() => { applying = false; }, SAVE_DELAY + 50); }
  return true;
}

/**
 * Fork the moment (labs.fork, state/forkMomentStore.ts): add `room` and put `next` (the layout made for it) on screen as it,
 * in one undo step. The room being left is saved as it is first, and its views are parked, not closed, so it stays exactly
 * as it was. False (nothing changed) when the list is full, the id is taken or a switch is still applying.
 */
export function openNewRoom(room: Room, next: { layout: ShellLayout; focus: string | null }): boolean {
  armRooms();
  if (applying) return false;
  const s = roomsState.peek();
  if (s.rooms.length >= MAX_ROOMS || s.rooms.some((r) => r.id === room.id)) return false;
  saveCurrentRoom();
  applying = true;
  try {
    replaceLayout(next.layout, [], next.focus);
    batch(() => { commit(addRoom(roomsState.peek(), room)); setCurrent(room.id); suggestion.value = null; });
    restoring = new Set();
  } finally { setTimeout(() => { applying = false; }, SAVE_DELAY + 50); }
  const n = columns(next.layout).length;
  announce(`Entered ${room.name}, ${n} ${n === 1 ? "pane" : "panes"}`);
  return true;
}

/** For the palette's "Next room" and "Previous room". */
export function stepRoom(dir: 1 | -1): boolean {
  const list = rooms.peek();
  if (!list.length) return false;
  const at = list.findIndex((r) => r.id === currentRoomId.peek());
  // In no room yet: forwards starts at the first room and backwards at the last (not the one before it).
  const to = at < 0 ? (dir === 1 ? 0 : list.length - 1) : (at + dir + list.length) % list.length;
  const next = list[to];
  return next ? enterRoom(next.id) : false;
}

// ---------------------------------------------------------------- Kin: show a tab's thread (spec 3.8)

/** The row (`keyOf`) whose kin is shown, or null. Looking changes nothing. */
export const kinShown = signal<string | null>(null);
/**
 * The row whose pulled thread lists all of it ("Show all"), or null when it lists the capped thread. Only in memory: it
 * counts while that row's kin is shown and is let go when another row's kin is shown or kin is hidden. Nothing is stored.
 */
export const kinAllFor = signal<string | null>(null);
/** Whether the thread pulled under `key` lists all of it ("Show all" pressed). */
export const kinShowsAll = (key: string | null): boolean => key !== null && kinAllFor.value === key && kinShown.value === key;
/** Show the thread a row sits on (its kin), or put everything back when it is already shown. Does nothing with the Kin lab off. */
export function toggleKin(key: string): boolean {
  if (!labKin.peek()) return false;
  if (kinShown.peek() === key) { hideKin(); return false; }
  const graph = kinGraph(roomLayoutEntries.peek(), roomsState.peek().rooms, hiddenKinKeys.peek());
  const { list, more } = kinThreadListed(graph, key);
  if (!list.length) { announce("No related tabs"); return false; }
  batch(() => { kinAllFor.value = null; kinShown.value = key; });
  announceKin(list, more);
  return true;
}
/** Says what a pulled thread lists, and how many of its relatives are on screen (they get a ring in the big miniature). */
function announceKin(list: readonly KinRelative[], more: number) {
  const shown = panesShowing(layout.peek(), roomEntries.peek(), new Set(list.filter((r) => r.entry && !r.private).map((r) => r.key)), maxPanes.peek() as Mode).size;
  announce(`${kinAnnouncement(list, more)}${shown ? `. ${shown} on screen` : ""}`);
}
/**
 * "Show all N" (`all`) under a pulled thread lists the whole of it, up to `KIN_THREAD_ALL_MAX`; "Show fewer" lists the capped
 * thread again. Says what is listed now, as showing the thread does. Does nothing when no thread is shown or it lists everything.
 */
export function setKinAll(all: boolean): boolean {
  const key = kinShown.peek();
  if (!labKin.peek() || key === null) return false;
  if ((kinAllFor.peek() === key) === all) return false;
  const listed = kinThreadListed(kinGraph(roomLayoutEntries.peek(), roomsState.peek().rooms, hiddenKinKeys.peek()), key, all);
  if (!listed.longer) return false;
  kinAllFor.value = all ? key : null;
  announceKin(listed.list, listed.more);
  return true;
}
export function hideKin() {
  if (kinShown.peek() === null) return;
  batch(() => { kinShown.value = null; kinAllFor.value = null; });
  announce("Showing all tabs");
}
// Turning the lab off puts everything back.
effect(() => { if (!labKin.value) batch(() => { kinShown.value = null; kinAllFor.value = null; }); });

// ---------------------------------------------------------------- All tabs (flow TAB-18)

/** Rooms flattened: every tab of every room (and the hallway) in one list, newest first, instead of the rooms. Per window. */
export const roomsFlat = signal(false);
/** Show every room's tabs in one list, or the rooms again. Says which, politely. */
export function setRoomsFlat(on: boolean) {
  if (roomsFlat.peek() === on) return;
  roomsFlat.value = on;
  announce(on ? "All tabs, newest first" : "Showing rooms");
}

/** Tests only: forget timers and state between cases. */
export function __resetRoomsForTests(ws = activeWorkspaceId.peek()) {
  armRooms();
  clearTimeout(writeTimer); writeTimer = undefined;
  clearTimeout(autoTimer); autoTimer = undefined;
  applying = false; restoring = new Set(); lastSig = ""; lastSigAt = 0; loadedWs = ws;
  kinSeenWs = activeWorkspaceId.peek();
  batch(() => { roomsState.value = read(ws); currentRoomId.value = readCurrent(ws); suggestion.value = null; roomResizing.value = false; kinShown.value = null; kinAllFor.value = null; roomsFlat.value = false; kinSeen.value = new Map(); });
}
