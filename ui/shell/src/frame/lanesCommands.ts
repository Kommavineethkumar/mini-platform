// Lanes in the palette (labs.lanes; state/lanesStore.ts): show the room you are in as lanes or as a list, open one of its
// lanes (its items side by side), and add a lane. commands.ts lists these with the saved layouts and hands the `lanes:`
// prefix to `runLanesCommand`. With the lab off, or outside a room, there are no rows and the names do nothing.
import { labLanes } from "../state/labs";
import { MAX_LANES } from "../state/lanes";
import { addLaneTo, currentLanes, openLane, paneLanesMode, setLanesShown, setPaneLanes } from "../state/lanesStore";
import { currentRoom } from "../state/roomsStore";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { paletteOpen, sidebarSheet, sidebarShown } from "../state/store";
import { sidebarCommand } from "./sidebar/commands";

export const LANES_PREFIX = "lanes:open:";
export const LANES_SHOW = "lanes:show";
export const LANES_LIST = "lanes:list";
export const LANES_ADD = "lanes:add";
/** Lanes by pane (flow TAB-19): one lane per pane, zipped into one timeline, or the list again. */
export const LANES_PANES = "lanes:panes";
export const LANES_ZIP = "lanes:zip";
export const LANES_PANES_OFF = "lanes:panesOff";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const KEYS = ["lanes", "lane", "room", "reading", "doing", "waiting", "kanban", "sort", "group"];

/** The sidebar shows Rooms (as a sheet when it is hidden), so the lanes are in view. */
function showRooms() {
  if (sidebarLayout.peek() !== "rooms") setSidebarLayout("rooms", "window");
  if (!sidebarShown.peek()) sidebarSheet.value = true;
}

/** The palette's Lanes rows now (none with the lab off or outside a room). */
export function lanesPaletteCommands(): Row[] {
  const room = currentRoom.value;
  if (!labLanes.value || !room) return [];
  const on = !!room.lanes?.on;
  const rows: Row[] = [];
  if (!on) rows.push({ name: LANES_SHOW, title: "Show this room as lanes", sub: `Sort what ${room.name} holds into lanes like Reading, Doing and Waiting`, icon: "kanban", keywords: KEYS, available: () => !!currentRoom.value && labLanes.value });
  else {
    rows.push({ name: LANES_LIST, title: "Show this room as a list", sub: "The lanes are kept for next time", icon: "list", keywords: [...KEYS, "list"], available: () => !!currentRoom.value && labLanes.value });
    for (const g of currentLanes.value?.groups ?? []) {
      if (!g.rows.length) continue;
      rows.push({
        name: `${LANES_PREFIX}${g.lane.id}`, title: `Open lane: ${g.lane.name}`, sub: `Put its ${g.rows.length} ${g.rows.length === 1 ? "item" : "items"} side by side`, icon: "beside",
        keywords: [...KEYS, "open", "side by side", ...g.lane.name.toLowerCase().split(/\s+/)], available: () => labLanes.value,
      });
    }
    if ((room.lanes?.lanes.length ?? 0) < MAX_LANES) rows.push({ name: LANES_ADD, title: "Add a lane", sub: `A new lane in ${room.name}`, icon: "plus", keywords: [...KEYS, "add", "new"], available: () => labLanes.value });
  }
  if (!on) {
    const by = paneLanesMode.value;
    const PK = [...KEYS, "pane", "panes", "trail", "split"];
    if (by !== "lanes") rows.push({ name: LANES_PANES, title: "Show this room by pane", sub: "One lane per pane, each its own trail, newest first", icon: "columns", keywords: [...PK, "unzip"], available: () => !!currentRoom.value && labLanes.value });
    if (by !== "zip") rows.push({ name: LANES_ZIP, title: "Zip the pane lanes", sub: "One timeline, newest first, each row marked with its pane", icon: "list", keywords: [...PK, "zip", "merge", "timeline"], available: () => !!currentRoom.value && labLanes.value });
    if (by !== "off") rows.push({ name: LANES_PANES_OFF, title: "Show this room as a list", sub: "Not by pane", icon: "list", keywords: [...PK, "list"], available: () => !!currentRoom.value && labLanes.value });
  }
  return rows;
}

/** Run a Lanes row. False for a name that is not one (or with the lab off, or outside a room). */
export function runLanesCommand(name: string): boolean {
  const room = currentRoom.peek();
  if (!labLanes.peek() || !room) return false;
  if (name === LANES_SHOW || name === LANES_LIST) {
    paletteOpen.value = false;
    if (name === LANES_SHOW) showRooms();
    setLanesShown(room.id, name === LANES_SHOW);
    return true;
  }
  if (name === LANES_ADD) { paletteOpen.value = false; showRooms(); addLaneTo(room.id); return true; }
  if (name === LANES_PANES || name === LANES_ZIP || name === LANES_PANES_OFF) {
    paletteOpen.value = false;
    if (name !== LANES_PANES_OFF) showRooms();
    setPaneLanes(name === LANES_PANES ? "lanes" : name === LANES_ZIP ? "zip" : "off");
    return true;
  }
  if (!name.startsWith(LANES_PREFIX)) return false;
  const id = name.slice(LANES_PREFIX.length);
  if (!room.lanes?.lanes.some((l) => l.id === id)) return false;
  paletteOpen.value = false;
  openLane(room.id, id, (e) => sidebarCommand(e, "activate"));
  return true;
}
