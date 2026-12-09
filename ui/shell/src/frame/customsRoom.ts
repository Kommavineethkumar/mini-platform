// Customs (labs, moonshots.html#customs): while the lab is on, the Agent hears which Room this window is in, so the notes
// a run saves are tagged with that Room and a run in one Room cannot read another's (apps/agent core/memory/rooms.ts).
// Outside every Room it hears the hallway, where a run reads only what belongs to no Room.
// No other app is told, and with the lab off nothing is sent at all. The frame posts `room` in `init` and on every change
// (AppFrame); this file only decides what to send.
import { computed } from "@preact/signals";
import type { RoomContext } from "@mini/types";
import { AGENT_APP, labCustoms } from "../state/labs";
import { currentRoom } from "../state/roomsStore";

/**
 * The hallway as the Agent hears it: the lab is on and the window is in no Room. The Agent then reads only what belongs to
 * no Room, so nothing kept in a Room can be carried out through the hallway into another one (CONTRACT § 5).
 */
export const HALLWAY: RoomContext = Object.freeze({ id: "", name: "", hallway: true }) as RoomContext;

/** The window's Room as the Agent should hear it: null with the lab off, the hallway outside every Room. */
export const customsRoom = computed<RoomContext | null>(() => {
  if (!labCustoms.value) return null;
  const r = currentRoom.value;
  return r ? { id: r.id, name: r.name } : HALLWAY;
});

/** What a frame of `appId` should hear: only the Agent is told, and only while the lab is on. */
export function roomFor(appId: string, room: RoomContext | null = customsRoom.value): RoomContext | null {
  return appId === AGENT_APP ? room : null;
}

/** The wire form a frame was last sent, to tell a change from a repeat ("" is "never sent, or nothing"). */
export const roomWire = (r: RoomContext | null): string => (r ? (r.hallway ? "hallway" : `${r.id}\u0000${r.name}`) : "");
