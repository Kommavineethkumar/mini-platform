// Passing paper (Labs, `labs.paper`), drag it over: while a pane is lifted by its header (frame/Panes.tsx `startPaneMove`), each
// other Room's row in the Rooms sidebar (frame/sidebar/Rooms.tsx) is a drop target. Letting go there moves nothing: it opens
// "Pass this pane…" with that Room already picked, and the pass happens only on the person's press of Hand across, as from the
// pane's View options. A pane lent into this room can't be passed on, so it gets no targets; with the lab off there are none.
import { labPaper } from "../state/labs";
import type { ViewItem } from "../state/layout";
import { passDialogFor } from "../state/passingPaper";
import { borrowed } from "../state/paperRoomsStore";
import { currentRoomId, rooms } from "../state/roomsStore";
import { signal } from "@preact/signals";
import { dragging, itemTitle, layout } from "../state/store";

/** A pane's name as "Pass this pane…" shows it (frame/PassingPaper.tsx `paneName`), kept here so the sidebar need not load the dialog. */
function titleOf(item: ViewItem): string {
  const t = itemTitle(item);
  return t.title ? `${t.app}: ${t.title}` : t.app;
}

/** The drop key of a Room's row: `paper:<room id>`. Never one of the pane engine's own keys (state/layout.ts `parseDrop`). */
export const PAPER_DROP = "paper:";
export const paperDropKey = (roomId: string) => PAPER_DROP + roomId;

/** The Room whose row a lifted pane is over now, or null (set by the pane drag, so the row can light up and say what a drop does). */
export const paperHot = signal<string | null>(null);

/** The Room a drop key names, or null for any other key. */
export function paperDropRoom(key: string | null | undefined): string | null {
  return key?.startsWith(PAPER_DROP) && key.length > PAPER_DROP.length ? key.slice(PAPER_DROP.length) : null;
}

/** Whether the view with this id may be dropped on a Room to pass it: the lab is on and it is not a pane lent into this room. */
export function canPassByDrop(itemId: string | null | undefined): boolean {
  if (!labPaper.value || !itemId) return false;
  if (borrowed.value.has(itemId)) return false;
  return layout.value.items.some((i) => i.id === itemId);
}

/**
 * A Room row's drop key while a pane that can be passed is being dragged, else undefined. Read in render, so the rows follow
 * the drag. Never the room this window is in.
 */
export function paperDropFor(roomId: string): string | undefined {
  const id = dragging.value;
  if (!id || roomId === currentRoomId.value) return undefined;
  return canPassByDrop(id) ? paperDropKey(roomId) : undefined;
}

/**
 * The drop itself: opens "Pass this pane…" for the pane with the Room picked. Nothing is passed here. False (and nothing opens)
 * when the lab is off, the pane can't be passed, or the Room is gone or is the one this window is in.
 */
export function passByDrop(item: ViewItem, roomId: string): boolean {
  if (!canPassByDrop(item.id) || roomId === currentRoomId.peek()) return false;
  if (!rooms.peek().some((r) => r.id === roomId)) return false;
  passDialogFor.value = { pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: titleOf(item) }, params: item.params, to: { roomId } };
  return true;
}
