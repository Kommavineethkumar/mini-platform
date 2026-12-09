// Customs (labs, moonshots.html#customs): while the lab is on, the Agent hears which Room this window is in, so the notes
// a run saves are tagged with that Room and a run in one Room cannot read another's (apps/agent core/memory/rooms.ts).
// No other app is told, and with the lab off nothing is sent at all. The frame posts `room` in `init` and on every change
// (AppFrame); this file only decides what to send.
import { computed } from "@preact/signals";
import type { RoomContext } from "@mini/types";
import { AGENT_APP, labCustoms } from "../state/labs";
import { currentRoom } from "../state/roomsStore";

/** The window's Room as the Agent should hear it: null with the lab off or outside a Room. */
export const customsRoom = computed<RoomContext | null>(() => {
  if (!labCustoms.value) return null;
  const r = currentRoom.value;
  return r ? { id: r.id, name: r.name } : null;
});

/** What a frame of `appId` should hear: only the Agent is told, and only while the lab is on. */
export function roomFor(appId: string, room: RoomContext | null = customsRoom.value): RoomContext | null {
  return appId === AGENT_APP ? room : null;
}

/** The wire form a frame was last sent, to tell a change from a repeat ("" is "never sent, or nothing"). */
export const roomWire = (r: RoomContext | null): string => (r ? `${r.id}\u0000${r.name}` : "");
