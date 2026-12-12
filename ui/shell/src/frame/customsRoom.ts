// Customs (labs, moonshots.html#customs): while the lab is on, the Agent hears which Room this window is in, so the notes
// a run saves are tagged with that Room and a run in one Room cannot read another's (apps/agent core/memory/rooms.ts).
// Outside every Room it hears the hallway, where a run reads only what belongs to no Room.
// No other app is told, and with the lab off nothing is sent at all. The frame posts `room` in `init` and on every change
// (AppFrame); this file only decides what to send.
import { computed } from "@preact/signals";
import type { RoomContext, RoomPanes } from "@mini/types";
import { AGENT_APP, labCustoms } from "../state/labs";
import { roomRefs, type Room } from "../state/rooms";
import { currentRoom, roomsState } from "../state/roomsStore";
import { entries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";

/**
 * The hallway as the Agent hears it: the lab is on and the window is in no Room. The Agent then reads only what belongs to
 * no Room, so nothing kept in a Room can be carried out through the hallway into another one (CONTRACT § 5).
 */
export const HALLWAY: RoomContext = Object.freeze({ id: "", name: "", hallway: true }) as RoomContext;

/** At most this many items per Room are told (a Room holds its panes' tabs, a pile and at most 40 members). */
export const MAX_PANE_ITEMS = 400;

/**
 * Walls on panes (Customs, round forty-two): what the person put in each Room, by app and entry id only (its panes' tabs,
 * the pile it was made from and its members), so the Agent can wall a run off from a tab or a note that sits in another
 * Room: the hub's "a wall hangs on Rooms, not panes: move a pane into the other Room and it moves behind the wall". Every
 * Room is listed, the window's own too, so the record means the same whichever window wrote it. Private rows are never
 * listed. Never a title, an address or any content.
 */
export function panesOf(rooms: readonly Room[], rows: readonly Pick<SbEntry, "appId" | "id" | "group" | "private">[]): RoomPanes[] {
  const out: RoomPanes[] = [];
  const priv = new Set(rows.filter((e) => e.private).map((e) => `${e.appId}\u0000${e.id}`));
  for (const r of rooms) {
    const seen = new Set<string>();
    const items: { app: string; id: string }[] = [];
    const add = (app: string, id: string) => {
      const k = `${app}\u0000${id}`;
      if (!app || !id || seen.has(k) || priv.has(k) || items.length >= MAX_PANE_ITEMS) return;
      seen.add(k);
      items.push({ app, id });
    };
    for (const ref of roomRefs(r)) add(ref.appId, ref.id);
    if (r.stack) for (const e of rows) if (e.group && `g:${e.appId}:${e.group.id}` === r.stack) add(e.appId, e.id);
    if (items.length) out.push({ id: r.id, name: r.name, items });
  }
  return out;
}

/** The window's Room as the Agent should hear it: null with the lab off, the hallway outside every Room. */
export const customsRoom = computed<RoomContext | null>(() => {
  if (!labCustoms.value) return null;
  const r = currentRoom.value;
  const panes = panesOf(roomsState.value.rooms, entries.value);
  const base: RoomContext = r ? { id: r.id, name: r.name } : HALLWAY;
  return panes.length ? { ...base, panes } : base;
});

/** What a frame of `appId` should hear: only the Agent is told, and only while the lab is on. */
export function roomFor(appId: string, room: RoomContext | null = customsRoom.value): RoomContext | null {
  return appId === AGENT_APP ? room : null;
}

/** The wire form a frame was last sent, to tell a change from a repeat ("" is "never sent, or nothing"). */
export const roomWire = (r: RoomContext | null): string =>
  r ? `${r.hallway ? "hallway" : `${r.id}\u0000${r.name}`}${r.panes?.length ? `\u0000${JSON.stringify(r.panes)}` : ""}` : "";
