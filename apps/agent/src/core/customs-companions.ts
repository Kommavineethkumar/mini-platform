// Customs (labs, moonshots.html#customs), round fifty-five: Stream companions answer a note from the Room it was written in.
//
// Round twenty-six put every run that no Agent window starts in the hallway, and LABS-BUILT.md left one default open:
// "Stream's companions in the hallway still reach every entry". A companion is a bot the Agent wakes itself, for each new
// note, with the note's text as its trigger payload. So a note the person jotted in Client Atlas ("400 seats at 12% off")
// was handed to a run in the hallway. That run's turns are kept in no Room, and a companion's turns stay in its own chat:
// the next note it answered, from Client Birch or the hallway, was read with Atlas's words still in its history, and anyone
// who opened the companion's chat in Birch read them too. The wall had a door in the background.
//
// Now, with the lab on, a companion woken by the Agent itself (its sweep, the Stream box, or the person's own replay)
// answers a note that Stream's record (`stream:rooms`) places in a Room from inside that Room: the run carries the Room,
// so the payload, the reply and every turn it adds are kept there, and runs elsewhere read them only as "kept in another
// room". A note in no Room is answered from the hallway as before. A record that cannot be read seals the run in a Room
// of its own that no other run reads. The Room comes only from the Agent's own record, keyed by the note the Agent itself
// handed over: a firing another app asks for keeps to the hallway whatever its payload names, so no caller can name a Room.
//
// This only narrows what later runs read; the companion itself is still limited to the Notes reads it was made with, and
// in the note's Room those reads hold back what is kept in other Rooms. With the lab off nothing changes.
import { customsLabOn } from "./customs-lab";
import { UNKNOWN_ROOM, readNotesRooms } from "./customs-notes";
import { cleanRoom, type RoomTag } from "./memory/rooms";
import { isCompanion, readPayload } from "./stream/companions";
import type { Conversation, KvStore } from "./types";

/** The Room a companion's run is sealed in when the record of where notes were written cannot be read. */
export const SEALED_ROOM: RoomTag = { id: UNKNOWN_ROOM };

/**
 * The Room a companion's run answers its note from, or `undefined` for the usual background Room (the hallway while the lab
 * is on). Only for a companion (`isCompanion`), only for a firing that is the Agent's own or the person's (`own`: not someone
 * else's work), and only for a payload that names a note. With the lab on: the Room Stream recorded for that note, none
 * for a note in no Room, and `SEALED_ROOM` when the record cannot be read.
 */
export async function companionEntryRoom(kv: Pick<KvStore, "get">, bot: Pick<Conversation, "bot" | "botTriggers"> | undefined, payload: unknown, own: boolean): Promise<RoomTag | undefined> {
  if (!own || !isCompanion(bot)) return undefined;
  const entry = readPayload(payload);
  if (!entry) return undefined;
  if (!(await customsLabOn(kv))) return undefined;
  const rooms = await readNotesRooms(kv);
  if (!rooms) return SEALED_ROOM;
  const r = rooms.get(entry.noteId);
  return r ? cleanRoom({ id: r.room, name: r.roomName }) ?? SEALED_ROOM : undefined;
}
