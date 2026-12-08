// Rooms in the palette (ROOMS-SPEC.md 4.8): palette-only in v1, no new chords. Spread into frame/commands.ts.
import { currentRoom, leaveRoom, rooms, saveAsRoom, stepRoom } from "../state/roomsStore";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { layout, paletteOpen } from "../state/store";

const hasPanes = () => layout.value.items.some((i) => i.slot === "pane" || i.slot === "dock");
const close = () => { paletteOpen.value = false; };

export const ROOMS_COMMANDS: Record<string, () => void> = {
  "rooms.save": () => { close(); if (sidebarLayout.value !== "rooms") setSidebarLayout("rooms", "window"); saveAsRoom(); },
  "rooms.next": () => { close(); stepRoom(1); },
  "rooms.previous": () => { close(); stepRoom(-1); },
  "rooms.leave": () => { close(); leaveRoom(); },
  "rooms.use": () => { close(); setSidebarLayout("rooms", "window"); },
  "rooms.classic": () => { close(); setSidebarLayout("thread", "window"); },
};

export const ROOMS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: "rooms.save", title: "Save as room", sub: "Keep the panes on screen as a room you can come back to in one click", keywords: ["room", "rooms", "save", "split", "arrangement", "panes", "space", "scene"], icon: "plus", available: () => hasPanes() },
  { name: "rooms.next", title: "Next room", sub: "Put the next room's panes on screen", keywords: ["room", "rooms", "next", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.previous", title: "Previous room", sub: "Put the previous room's panes on screen", keywords: ["room", "rooms", "previous", "back", "switch", "go"], icon: "columns", available: () => rooms.value.length > 1 || (rooms.value.length === 1 && !currentRoom.value) },
  { name: "rooms.leave", title: "Leave this room", sub: "Keep the panes on screen without a room", keywords: ["room", "rooms", "leave", "loose"], icon: "columns", available: () => !!currentRoom.value },
  { name: "rooms.use", title: "Show Rooms in the sidebar", sub: "Your pane arrangements as tiny screens", keywords: ["room", "rooms", "sidebar", "layout", "spaces"], icon: "columns", available: () => sidebarLayout.value !== "rooms" },
  { name: "rooms.classic", title: "Back to Classic sidebar", sub: "Thread + Lens: today's stacks on a timeline", keywords: ["classic", "thread", "lens", "sidebar", "layout", "rooms"], icon: "branch", available: () => sidebarLayout.value === "rooms" },
];
