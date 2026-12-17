// Lanes (labs.lanes), the shell's side: show the room you are in as lanes, move its items between lanes, name, add and
// remove lanes, and open a lane (its items side by side). The pure model is state/lanes.ts; the lanes are kept on the room
// itself (`Room.lanes`) through roomsStore's `updateRoom`, so they are saved with the room on this device, follow it across
// windows and go when it is deleted. Every change can be undone: from the toast for ten seconds, and only while the
// lanes are still as that change left them, so an Undo never steps back a later change.
//
// Nothing here opens or closes anything. Moving an item changes only which lane it is listed in. Opening a lane puts views
// that are already open side by side through `replaceLayout` (one step of Undo layout change; views that leave the screen
// stay open as hidden columns), and a Browser tab that shares a view with another item of the lane moves into a view of its
// own, as Kin's "Open beside" does. With the lab off every action does nothing and Rooms draws as it always did.
import { computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { findItem, type Mode, type ViewItem } from "./layout";
import { sameLayout } from "./layoutHistory";
import { BROWSER_APP } from "./labs";
import { labLanes } from "./labSignals";
import {
  addLane, laneBeside, laneOf, moveLane, moveToLane, newLanes, openedWords, pickSideBySide, removeLane, renameLane, showLanes, sideBySideLayout, sortIntoLanes,
  MAX_LANES, type LaneGroup, type RoomLanes,
} from "./lanes";
import { peekLanes, peekName, type PeekItem, type RoomPeek } from "./lanesPeek";
import { addMember, isPrivate, refKey, roomOfEntry, roomRows, type Room } from "./rooms";
import { currentRoom, enterRoom, roomEntries, roomLayoutEntries, roomsState, setRoomsState, updateRoom } from "./roomsStore";
import { appName } from "./sidebar";
import { horizontalTabApps } from "./toolbar";
import { keyOf, pilesOf, type SbEntry } from "./sidebarModel";
import { tabAdoptParams } from "./tabDrop";
import { paneItemFor } from "./pair";
import { activeWorkspaceId, focusView, layout, layoutHistory, maxPanes, newItemId, replaceLayout, toast, undoLayout } from "./store";

/** How long a toast's Undo stays up. */
export const LANES_UNDO_MS = 10_000;

/** A room's lanes, or a fresh set when it has none yet. */
export const lanesFor = (r: Room): RoomLanes => r.lanes ?? newLanes(false);
/** Is this room shown as lanes now: the lab is on and the person turned lanes on for it. */
export const showsLanes = (r: Room | null | undefined): boolean => !!r && labLanes.value && !!r.lanes?.on;
/** The current room's items in its lanes, or null when it is not shown as lanes. */
export const currentLanes = computed<{ room: Room; groups: LaneGroup[] } | null>(() => {
  const room = currentRoom.value;
  if (!room || !showsLanes(room)) return null;
  const live = roomLayoutEntries.value;
  return { room, groups: sortIntoLanes(lanesFor(room), roomRows(room, live, pilesOf(live, appName).piles)) };
});

const roomById = (id: string) => roomsState.peek().rooms.find((r) => r.id === id);

/**
 * Change a room's lanes. `f` gets the lanes as they are (a fresh set when the room has none) and returns them changed, or the
 * same object to change nothing. With `undo`, a toast offers to put the lanes back as they were. True when they changed.
 */
function change(roomId: string, f: (l: RoomLanes) => RoomLanes, o: { words?: string; undo?: string; icon?: string } = {}): boolean {
  if (!labLanes.peek()) return false;
  const room = roomById(roomId);
  if (!room) return false;
  const before = room.lanes;
  const cur = lanesFor(room);
  const next = f(cur);
  if (next === cur) return false;
  if (!updateRoom(roomId, (r) => ({ ...r, lanes: next, updatedAt: Math.max(Date.now(), r.updatedAt) }))) return false;
  const after = roomById(roomId)?.lanes;
  if (o.words) announce(o.words);
  if (o.undo) {
    toast(o.undo, {
      action: "Undo", ttl: LANES_UNDO_MS, icon: o.icon ?? "columns", undo: true,
      onAction: () => {
        if (!labLanes.peek()) return; // The lab was turned off since: a toast still on screen must not change a room.
        // Only while the lanes are still the ones this change made.
        if (roomById(roomId)?.lanes !== after) { announce("The lanes changed since, so nothing was put back."); return; }
        updateRoom(roomId, (r) => {
          const { lanes: _l, ...rest } = r;
          return { ...(before ? { ...rest, lanes: before } : rest), updatedAt: Math.max(Date.now(), r.updatedAt) };
        });
        announce("Lanes put back as they were.");
      },
    });
  }
  return true;
}

/** Show a room as lanes, or as its usual list again. The lanes and where each item sits are kept either way. */
export function setLanesShown(roomId: string, on: boolean): boolean {
  const name = roomById(roomId)?.name ?? "Room";
  return change(roomId, (l) => showLanes(l, on), { words: on ? `${name} shown as lanes` : `${name} shown as a list` });
}
export function toggleLanes(roomId: string): boolean {
  const room = roomById(roomId);
  return !!room && setLanesShown(roomId, !room.lanes?.on);
}

/**
 * Move an item to a lane: before `beforeKey` (an item shown in that lane), or at its end. `shown` is the lane's items as
 * shown, so the order the person saw is kept. A private row is never placed: it stays in the first lane.
 */
export function moveItemToLane(roomId: string, e: SbEntry, laneId: string, beforeKey: string | null = null, shown: readonly string[] = []): boolean {
  const room = roomById(roomId);
  if (!room || !labLanes.peek()) return false;
  if (isPrivate(e)) { announce("Private tabs stay where they are: they are never kept in rooms."); return false; }
  const lanes = lanesFor(room);
  const from = laneOf(lanes, keyOf(e));
  const to = lanes.lanes.find((l) => l.id === laneId);
  if (!to) return false;
  const words = from?.id === to.id ? `Moved ${e.title} within ${to.name}.` : `Moved ${e.title} to ${to.name}.`;
  return change(roomId, (l) => moveToLane(l, keyOf(e), laneId, beforeKey, shown), { words, undo: from?.id === to.id ? undefined : words });
}

/** The keyboard move (Alt+Up, Alt+Down): the item goes to the end of the lane above or below. */
export function stepItemLane(roomId: string, e: SbEntry, dir: -1 | 1): boolean {
  const room = roomById(roomId);
  if (!room || !labLanes.peek()) return false;
  const to = laneBeside(lanesFor(room), keyOf(e), dir);
  if (!to) { announce(dir < 0 ? `${e.title} is already in the first lane.` : `${e.title} is already in the last lane.`); return false; }
  return moveItemToLane(roomId, e, to.id);
}

/** Alt+Left, Alt+Right: one place earlier or later within its lane. `shown` is that lane's items as shown. */
export function stepItemWithin(roomId: string, e: SbEntry, dir: -1 | 1, shown: readonly string[]): boolean {
  const room = roomById(roomId);
  if (!room || !labLanes.peek()) return false;
  const k = keyOf(e);
  const at = shown.indexOf(k);
  const lane = laneOf(lanesFor(room), k);
  if (at < 0 || !lane) return false;
  if ((dir < 0 && at === 0) || (dir > 0 && at === shown.length - 1)) { announce(dir < 0 ? `${e.title} is already first in ${lane.name}.` : `${e.title} is already last in ${lane.name}.`); return false; }
  const before = (dir < 0 ? shown[at - 1] : shown[at + 2]) ?? null;
  return moveItemToLane(roomId, e, lane.id, before, shown);
}

export function renameLaneTo(roomId: string, laneId: string, name: string): boolean {
  return change(roomId, (l) => renameLane(l, laneId, name), { words: `Lane renamed to ${name.trim()}` });
}

/** A new lane at the end. Returns its id, or null when the room has the most lanes. */
export function addLaneTo(roomId: string): string | null {
  const room = roomById(roomId);
  if (!room) return null;
  const out = addLane(lanesFor(room));
  if (!out) { announce(`A room has at most ${MAX_LANES} lanes.`); return null; }
  const name = out.lanes.lanes.find((l) => l.id === out.id)?.name ?? "Lane";
  return change(roomId, () => out.lanes, { words: `Added ${name}` }) ? out.id : null;
}

/** Remove a lane: its items go back to the first lane, with Undo. */
export function removeLaneWithUndo(roomId: string, laneId: string): boolean {
  const room = roomById(roomId);
  const lanes = room ? lanesFor(room) : null;
  const lane = lanes?.lanes.find((l) => l.id === laneId);
  if (!lane || !lanes) return false;
  if (lanes.lanes.length <= 1) { announce("A room shown as lanes keeps at least one lane."); return false; }
  const first = lanes.lanes.find((l) => l.id !== laneId);
  const words = `Removed ${lane.name}. Its items are in ${first?.name ?? "the first lane"}.`;
  return change(roomId, (l) => removeLane(l, laneId), { words, undo: words, icon: "trash" });
}

export function moveLaneBy(roomId: string, laneId: string, dir: -1 | 1): boolean {
  const room = roomById(roomId);
  const lane = room ? lanesFor(room).lanes.find((l) => l.id === laneId) : undefined;
  return !!lane && change(roomId, (l) => moveLane(l, laneId, dir), { words: `Moved ${lane.name} ${dir < 0 ? "up" : "down"}` });
}

// ---------------------------------------------------------------- open a lane: its items side by side

const isBrowserTab = (e: SbEntry) => e.kind === "tab" && e.appId === BROWSER_APP;

/** The view that would show `e` beside the others: its own view when that is free, else the app's view (pair.ts). */
function viewFor(e: SbEntry, taken: ReadonlySet<string>): ViewItem | null {
  const l = layout.peek();
  const own = e.ownerInstance ? findItem(l, e.ownerInstance) : undefined;
  if (own && own.appId === e.appId && !taken.has(own.id)) return own;
  if (isBrowserTab(e)) {
    // A tab whose view already shows another item of the lane moves into a new Browser view (as Kin's "Open beside").
    return { id: newItemId(), appId: BROWSER_APP, viewId: "main", slot: "pane", params: tabAdoptParams({ tabId: e.id, sourceInstance: e.ownerInstance ?? "" }) };
  }
  const v = paneItemFor(e.appId);
  return v && !taken.has(v.id) ? v : null;
}

/**
 * Open a lane: put its first items (as many as the window has panes for) side by side and front each in its view.
 * When Open makes an arrangement step of its own, the toast offers Undo for ten seconds. False when nothing could be shown.
 */
export function openLane(roomId: string, laneId: string, activate: (e: SbEntry) => unknown = () => undefined): boolean {
  if (!labLanes.peek()) return false;
  const now = currentLanes.peek();
  if (!now || now.room.id !== roomId) return false;
  const group = now.groups.find((g) => g.lane.id === laneId);
  if (!group) return false;
  const rows = group.rows.map((r) => r.entry);
  if (!rows.length) { announce(`${group.lane.name} is empty.`); return false; }
  const { shown, left } = pickSideBySide(rows, maxPanes.peek() as Mode, viewFor);
  const lead = shown[0];
  if (!lead) { announce(`Nothing in ${group.lane.name} can be put on screen here.`); return false; }
  const workspace = activeWorkspaceId.peek();
  const before = layout.peek();
  const historyBefore = layoutHistory.peek();
  const next = sideBySideLayout(before, shown.map((s) => s.view));
  if (!sameLayout(before, next)) replaceLayout(next, [], lead.view.id);
  const after = layout.peek();
  const mark = layoutHistory.peek();
  // A tab moving into a new view is shown by the view itself; everything else is brought to the front of its view.
  for (const s of shown) if (!(isBrowserTab(s.entry) && s.view.id !== s.entry.ownerInstance)) void activate(s.entry);
  focusView(lead.view.id);
  const words = openedWords(group.lane.name, shown.map((s) => s.entry), left);
  announce(words);
  // Focusing the same panes (or a layout already at the top of history) did not create an Undo of its own.
  if (sameLayout(before, after) || mark === historyBefore || mark.past.at(-1) !== before) {
    toast(words, { icon: "columns" });
    return true;
  }
  toast(words, {
    action: "Undo", ttl: LANES_UNDO_MS, icon: "columns", undo: true,
    onAction: () => {
      if (!labLanes.peek() || activeWorkspaceId.peek() !== workspace) return;
      if (currentRoom.peek()?.id !== roomId || layoutHistory.peek() !== mark || !sameLayout(layout.peek(), after)) {
        announce("The panes changed since, so nothing was put back.");
        return;
      }
      if (undoLayout()) announce("Panes put back as they were.");
    },
  });
  return true;
}

// ---------------------------------------------------------------- a hallway tab dropped onto a lane

/**
 * A tab from outside the room (the hallway, or another room's row) dropped onto one of its lanes: it goes into the room and
 * that lane in one move, the same as dropping it on the room and then moving it to the lane, in one write and one toast whose
 * Undo takes both back. Before `beforeKey` (an item shown in the lane) or at its end; `shown` is the lane's items as shown.
 * A private tab is refused, as Rooms refuses it. An item already in the room just changes lane.
 */
export function dropIntoLane(roomId: string, e: SbEntry, laneId: string, beforeKey: string | null = null, shown: readonly string[] = []): boolean {
  if (!labLanes.peek()) return false;
  if (isPrivate(e)) { announce("Private tabs are not kept in rooms"); return false; }
  const s0 = roomsState.peek();
  const room = s0.rooms.find((r) => r.id === roomId);
  const lane = room ? lanesFor(room).lanes.find((l) => l.id === laneId) : undefined;
  if (!room || !lane) return false;
  const k = keyOf(e);
  // Already one of the room's items: only the lane changes.
  if (roomOfEntry(s0.rooms, e)?.id === roomId) return moveItemToLane(roomId, e, laneId, beforeKey, shown);
  const now = Date.now();
  const s1 = addMember(s0, roomId, e, now);
  if (!s1.rooms.find((r) => r.id === roomId)?.members.some((m) => refKey(m) === k)) return false;
  const lanesBefore = room.lanes;
  const lanesAfter = moveToLane(lanesFor(room), k, laneId, beforeKey, shown);
  const s2 = { ...s1, rooms: s1.rooms.map((r) => (r.id === roomId ? { ...r, lanes: lanesAfter, updatedAt: Math.max(now, r.updatedAt) } : r)) };
  // The room it was taken out of, if any (a row from another room), to put back with Undo while that room is unchanged.
  const fromBefore = s0.rooms.find((r) => r.id !== roomId && s1.rooms.find((x) => x.id === r.id) !== r) ?? null;
  const fromAfter = fromBefore ? s2.rooms.find((r) => r.id === fromBefore.id) ?? null : null;
  setRoomsState(s2);
  const words = `Moved ${e.title} to ${room.name}, ${lane.name}.`;
  announce(words);
  toast(words, {
    action: "Undo", ttl: LANES_UNDO_MS, icon: "columns", undo: true,
    onAction: () => {
      if (!labLanes.peek()) return;
      const cur = roomById(roomId);
      // Only while the room's lanes are still the ones this drop made and the tab is still in the room.
      if (!cur || cur.lanes !== lanesAfter || !cur.members.some((m) => refKey(m) === k)) { announce("The room changed since, so nothing was put back."); return; }
      const st = roomsState.peek();
      setRoomsState({
        ...st,
        rooms: st.rooms.map((r) => {
          if (r.id === roomId) {
            const { lanes: _l, ...rest } = r;
            const back = { ...rest, members: r.members.filter((m) => refKey(m) !== k), updatedAt: Math.max(Date.now(), r.updatedAt) };
            return lanesBefore ? { ...back, lanes: lanesBefore } : back;
          }
          return fromBefore && r.id === fromBefore.id && r === fromAfter ? fromBefore : r;
        }),
      });
      announce(fromBefore ? `${e.title} is back in ${fromBefore.name}.` : `${e.title} is back in the hallway.`);
    },
  });
  return true;
}

// ---------------------------------------------------------------- a room you are not in, as lanes (read only)

/** Room ids are local to a workspace; the read-only preview belongs to the workspace that opened it. */
const peekTarget = signal<{ room: string; workspace: string } | null>(null);
export const lanesPeek = computed(() => {
  const target = peekTarget.value;
  return target && target.workspace === activeWorkspaceId.value ? target.room : null;
});
/** The previewed room and its items, or null (lab off, no such room, or it is the room you are in). */
export const peekedLanes = computed<{ room: Room; peek: RoomPeek } | null>(() => {
  const id = lanesPeek.value;
  if (!id || !labLanes.value) return null;
  const room = roomsState.value.rooms.find((r) => r.id === id);
  if (!room || room.id === currentRoom.value?.id) return null;
  const live = roomEntries.value;
  return { room, peek: peekLanes(room, live, pilesOf(live, appName).piles, horizontalTabApps.value) };
});
// A workspace switch, disabling the lab, entering the room shown, or deleting it closes the preview.
effect(() => {
  const target = peekTarget.value;
  if (target && (target.workspace !== activeWorkspaceId.value || !labLanes.value ||
    currentRoom.value?.id === target.room || !roomsState.value.rooms.some((r) => r.id === target.room))) hidePeek();
});

/** Show a room you are not in as lanes (read only), or hide it when it is already shown. True when it is shown now. */
export function togglePeek(roomId: string): boolean {
  if (!labLanes.peek()) return false;
  if (lanesPeek.peek() === roomId) { hidePeek(); return false; }
  const room = roomById(roomId);
  if (!room) return false;
  if (room.id === currentRoom.peek()?.id) { announce(`You are in ${room.name}: its lanes are above.`); return false; }
  peekTarget.value = { room: roomId, workspace: activeWorkspaceId.peek() };
  const p = peekedLanes.peek()?.peek;
  announce(p ? `${room.name} as lanes, read only: ${p.open} open, ${p.closed} not open` : `${room.name} as lanes, read only`);
  return true;
}
export function hidePeek() { peekTarget.value = null; }

/**
 * Open an item from a room you are not in: enter that room first (its arrangement comes back on screen as you left it),
 * then bring the item to the front. An item that is not open now cannot be brought up: the room is entered and that is
 * said. False when the room could not be entered.
 */
export function openPeekItem(roomId: string, item: PeekItem, activate: (e: SbEntry) => unknown = () => undefined): boolean {
  if (!labLanes.peek()) return false;
  const room = roomById(roomId);
  if (!room || !enterRoom(roomId)) return false;
  hidePeek();
  const e = item.entry ? roomEntries.peek().find((x) => keyOf(x) === item.key) : undefined;
  if (e) void activate(e);
  else announce(`${peekName(item)} is not open now. Entered ${room.name}.`);
  return true;
}

// ---------------------------------------------------------------- Lanes by pane (flow TAB-19)

/** How the room you are in is drawn by pane: not at all, one lane per pane, or zipped into one timeline. Per window. */
export type PaneLanesMode = "off" | "lanes" | "zip";
export const paneLanesMode = signal<PaneLanesMode>("off");
/** Show the room by pane (or as the list again), or zip and unzip its pane lanes. Says which, politely. */
export function setPaneLanes(mode: PaneLanesMode) {
  if (paneLanesMode.peek() === mode) return;
  paneLanesMode.value = mode;
  announce(mode === "off" ? "Showing the room as a list" : mode === "zip" ? "Lanes zipped into one timeline, newest first" : "One lane per pane");
}
// Turning the lab off puts the list back.
effect(() => { if (!labLanes.value) paneLanesMode.value = "off"; });

