// Rooms in the palette (ROOMS-SPEC.md 4.8): palette-only in v1, no new chords. Spread into frame/commands.ts.
import type { Mode } from "../state/layout";
import { driftShown, driftSortPref, setDriftSort } from "../state/driftStore";
import { labKin } from "../state/labs";
import type { LooseThread } from "../state/kinLoose";
import type { KinStackPlan } from "../state/kinStack";
import { frontEntryOf, kinGraph, kinThreadListed, type KinRelative } from "../state/rooms";
import { currentRoom, hideKin, kinShowsAll, kinShown, leaveRoom, roomEntries, rooms, roomsFlat, roomsState, saveAsRoom, setRoomsFlat, stepRoom, toggleKin } from "../state/roomsStore";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { looseOfferLabel, looseOfferNow } from "./sidebar/kinLoose";
import { stackLabel, stackPlanFor, stackTabs } from "./sidebar/kinStack";
import { focusedId, layout, maxPanes, paletteOpen, sidebarSheet, sidebarShown } from "../state/store";

const hasPanes = () => layout.value.items.some((i) => i.slot === "pane" || i.slot === "dock");
const close = () => { paletteOpen.value = false; };

/**
 * Kin (labs.kin, ROOMS-SPEC.md 3.8): the row the focused pane shows, when it has kin to show in the sidebar (Rooms, or the
 * default Thread + Lens). Null with the lab off, in another sidebar layout, or when that row has no relatives.
 */
export const kinLayout = (): boolean => sidebarLayout.value === "rooms" || sidebarLayout.value === "thread";
function kinFront(): { key: string; entry: SbEntry; list: KinRelative[] } | null {
  if (!labKin.value || !kinLayout()) return null;
  const live = roomEntries.value;
  const front = frontEntryOf(layout.value, focusedId.value, live, maxPanes.value as Mode);
  if (!front) return null;
  const key = keyOf(front);
  // While this row's thread is pulled, what it lists now (all of it after "Show all"), so the palette's stack gathers the same.
  const list = kinThreadListed(kinGraph(live, roomsState.value.rooms), key, kinShowsAll(key)).list;
  return list.length ? { key, entry: front, list } : null;
}
export function kinTarget(): string | null {
  return kinFront()?.key ?? null;
}
/**
 * "Stack N tabs from this thread": what the pulled thread's own "Stack N tabs" would gather for the tab in front, without
 * pulling the thread first. Null when it is not offered (the lab off, another layout, a private tab, no kin, fewer than two
 * tabs that can stack).
 */
export function kinStackTarget(): KinStackPlan | null {
  const f = kinFront();
  return f ? stackPlanFor(f.entry, f.list) : null;
}
/**
 * "Stack 3 tabs from the … thread": the largest set of loose tabs that came from one another (kinLoose.tsx `looseOfferNow`),
 * in any sidebar layout. Null when it is not offered, or when "Stack N tabs from this thread" would gather the same tabs.
 */
export function kinLooseTarget(): LooseThread | null {
  const t = looseOfferNow();
  if (!t) return null;
  const front = kinStackTarget();
  if (!front) return t;
  const ids = new Set(front.tabs.map((x) => x.id));
  return ids.size === t.tabs.length && t.tabs.every((x) => ids.has(x.id)) ? null : t;
}
/** "Show kin for this tab": the sidebar comes into view (as a sheet when it is hidden) and the row's thread is listed. */
function showKinForFront() {
  close();
  const k = kinTarget();
  if (!k || kinShown.peek() === k) return;
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  toggleKin(k);
}

export const ROOMS_COMMANDS: Record<string, () => void> = {
  "rooms.save": () => { close(); if (sidebarLayout.value !== "rooms") setSidebarLayout("rooms", "window"); saveAsRoom(); },
  "rooms.next": () => { close(); stepRoom(1); },
  "rooms.previous": () => { close(); stepRoom(-1); },
  "rooms.leave": () => { close(); leaveRoom(); },
  "rooms.use": () => { close(); setSidebarLayout("rooms", "window"); },
  "rooms.classic": () => { close(); setSidebarLayout("thread", "window"); },
  "rooms.kin": showKinForFront,
  "rooms.kinHide": () => { close(); hideKin(); },
  "rooms.kinStack": () => { close(); const p = kinStackTarget(); if (p) void stackTabs(p); },
  "rooms.kinLoose": () => { close(); const t = kinLooseTarget(); if (t) void stackTabs(t); },
  // Rooms that drift (labs.drift): the Room list's order, kept on this device.
  // Flow TAB-18: every room's tabs in one list, newest first (the sidebar comes into view as a sheet when hidden), or rooms again.
  "rooms.allTabs": () => { close(); if (!sidebarShown.peek()) sidebarSheet.value = true; setRoomsFlat(true); },
  "rooms.showRooms": () => { close(); setRoomsFlat(false); },
  "rooms.orderPull": () => { close(); setDriftSort("pull"); },
  "rooms.orderRecent": () => { close(); setDriftSort("recent"); },
};

export const ROOMS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: "rooms.save", title: "Save as room", sub: "Keep the panes on screen as a room you can come back to in one click", keywords: ["room", "rooms", "save", "split", "arrangement", "panes", "space", "scene"], icon: "plus", available: () => hasPanes() },
  { name: "rooms.next", title: "Next room", sub: "Put the next room's panes on screen", keywords: ["room", "rooms", "next", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.previous", title: "Previous room", sub: "Put the previous room's panes on screen", keywords: ["room", "rooms", "previous", "back", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.leave", title: "Leave this room", sub: "Keep the panes on screen without a room", keywords: ["room", "rooms", "leave", "loose"], icon: "columns", available: () => !!currentRoom.value },
  { name: "rooms.use", title: "Show Rooms in the sidebar", sub: "Your pane arrangements as tiny screens", keywords: ["room", "rooms", "sidebar", "layout", "spaces"], icon: "columns", available: () => sidebarLayout.value !== "rooms" },
  { name: "rooms.classic", title: "Back to Classic sidebar", sub: "Thread + Lens: today's stacks on a timeline", keywords: ["classic", "thread", "lens", "sidebar", "layout", "rooms"], icon: "branch", available: () => sidebarLayout.value === "rooms" },
  { name: "rooms.kin", title: "Show kin for this tab", sub: "Where the tab in front came from and what was opened from it, in the sidebar", keywords: ["kin", "thread", "related", "opened from", "where", "came from", "provenance", "tab", "rooms"], icon: "branch", available: () => { const k = kinTarget(); return !!k && kinShown.value !== k; } },
  { name: "rooms.kinHide", title: "Hide kin", sub: "Show all tabs in the sidebar again", keywords: ["kin", "thread", "related", "hide", "done", "all tabs"], icon: "branch", available: () => labKin.value && kinLayout() && kinShown.value !== null },
  { name: "rooms.kinStack", get title() { const p = kinStackTarget(); return p ? `${stackLabel(p)} from this thread` : "Stack tabs from this thread"; }, sub: "The tab in front with the tabs it came from and opened, in one new stack, with Undo", keywords: ["kin", "stack", "group", "thread", "related", "tidy", "tabs", "rooms"], icon: "layers", available: () => kinStackTarget() !== null },
  { name: "rooms.kinLoose", get title() { const t = kinLooseTarget(); return t ? looseOfferLabel(t) : "Stack loose tabs from one thread"; }, sub: "Loose tabs that came from one another, in one new stack, with Undo", keywords: ["kin", "stack", "loose", "tidy", "group", "thread", "tabs", "related"], icon: "layers", available: () => kinLooseTarget() !== null },
  { name: "rooms.allTabs", title: "All tabs of every room", sub: "Every room's tabs in one list in the sidebar, newest first", keywords: ["all tabs", "every tab", "flatten", "flat", "rooms", "list", "newest"], icon: "list", available: () => sidebarLayout.value === "rooms" && rooms.value.length > 0 && !roomsFlat.value },
  { name: "rooms.showRooms", title: "Show rooms again", sub: "Back from all tabs to the rooms in the sidebar", keywords: ["rooms", "back", "all tabs", "unflatten"], icon: "columns", available: () => sidebarLayout.value === "rooms" && roomsFlat.value },
  { name: "rooms.orderPull", title: "Order rooms by pull", sub: "Rooms that need you, or that you keep coming back to, first; each moved row says why", keywords: ["room", "rooms", "order", "sort", "pull", "drift", "needs me", "waiting", "why here"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value !== "pull" },
  { name: "rooms.orderRecent", title: "Order rooms by recency", sub: "The Room list back in the order you last visited them", keywords: ["room", "rooms", "order", "sort", "recency", "recent", "drift", "back"], icon: "columns", available: () => driftShown.value && sidebarLayout.value === "rooms" && driftSortPref.value === "pull" },
];
