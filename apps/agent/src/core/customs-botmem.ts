// Customs (labs, moonshots.html#customs), round sixty-one: walls on a bot's working memory.
//
// The hub's wall is on what the agent remembers. A bot keeps a working memory of its own (`bot-mem:<id>`, the
// `<bot_state>` block and the bot_state_* tools), outside the notes, the chat's turns and the apps that earlier rounds
// walled. So a bot the person talked to in Client Atlas could save "atlas_quote: 400 seats at 12% off" there, and the
// next run of the same bot, in Client Birch, in the hallway or on its schedule, read it in `<bot_state>` before its first
// turn: one client's words carried into another's work through the bot's own memory.
//
// Now a value a run writes in a Room is tagged with that Room on the entry itself (`BotMemoryEntry.room`, `bot-state.ts`).
// A run in another Room, the hallway or the background (which keeps to the hallway, round twenty-six) never gets it: not
// in `<bot_state>`, not from bot_state_list or bot_state_get. It is told only how many keys stayed in which Room, and the
// person sees the usual Kept at the border chip with Ask in that Room instead, never a bring. Values written with no Room,
// in the hallway or by the person stay shared; the Room that wrote a value reads it as before; a run with no Room (the
// lab off) reads everything, as before.
//
// Round sixty-three: a key keeps one value per Room and one shared value (`bot-state.ts` `botMemorySlots`), so a run that
// sets or deletes a key another Room also uses touches only its own value (or the shared one it reads), never the value
// kept behind the wall. A run in a Room reads its own value first, else the shared one. A value the person edits keeps
// its tag.
// The bot's seen-lists hold ids it has handled, not words, and stay shared so a bot never handles the same thing twice.
// This only narrows what a run reads; nothing here widens it.
import { SEALED_BOTMEM_ROOM, botMemorySlots, readableSlot } from "./bot-state";
import type { CustomsStop } from "./memory/customs";
import { isHallway } from "./memory/rooms";
import type { BotMemoryDoc } from "./types";

/** The stop's item id for walled bot memory: never a key's name, which a run in that Room chose and may carry words. */
export const BOTMEM_ITEM = "botmem";

/** How many keys of a bot's memory one other Room keeps from this run. */
export interface BotMemWall {
  room: string;
  roomName?: string;
  count: number;
}

/**
 * What a run in `room` may read of a bot's memory, and what stays at the border, per Room. With no Room (the lab off)
 * everything, as before. The seen-lists are kept whole.
 */
export function botMemoryFor(doc: BotMemoryDoc, room: string | undefined): { doc: BotMemoryDoc; walled: BotMemWall[] } {
  if (!room) return { doc, walled: [] };
  const keys: BotMemoryDoc["keys"] = {};
  const walls = new Map<string, BotMemWall>();
  for (const [k, e] of Object.entries(doc.keys)) {
    // The value this run reads (its own Room's, else the shared one), without the other Rooms' values of the same key.
    const read = readableSlot(e, room);
    if (read) {
      keys[k] = read;
      continue;
    }
    // Every value of this key sits in another Room: each of those Rooms keeps one key from this run.
    for (const s of botMemorySlots(e)) {
      const id = s.room ?? SEALED_BOTMEM_ROOM;
      const w = walls.get(id) ?? { room: id, count: 0 };
      if (!w.roomName && s.roomName) w.roomName = s.roomName;
      w.count++;
      walls.set(id, w);
    }
  }
  return { doc: { ...doc, keys }, walled: [...walls.values()] };
}

/** The wall on one key for a run in `room`, or none when it may read it (or the key is not there). */
export function walledKey(doc: BotMemoryDoc, key: string, room: string | undefined): BotMemWall | undefined {
  const e = Object.hasOwn(doc.keys, key) ? doc.keys[key] : undefined;
  if (!room || !e || readableSlot(e, room)) return undefined;
  return { room: e.room ?? SEALED_BOTMEM_ROOM, ...(e.roomName ? { roomName: e.roomName } : {}), count: 1 };
}

const where = (w: Pick<BotMemWall, "roomName">) => (w.roomName ? `another room (${w.roomName})` : "another room");

/** What the model is told in place of walled keys: counts and Room names, never a key or a value. Empty when nothing. */
export function botMemCustomsNote(walled: readonly BotMemWall[], room: string | undefined): string {
  if (!walled.length) return "";
  const lines = walled.map((w) => `${w.count === 1 ? "1 key" : `${w.count} keys`} of this bot's memory ${w.count === 1 ? "was" : "were"} written in ${where(w)} and ${w.count === 1 ? "stays" : "stay"} there.`);
  const ask = isHallway(room) ? "A run outside their rooms reads only what belongs to no room; if the task needs them, suggest the person ask in that room." : "If the task needs them, suggest the person ask in that room.";
  return `Customs: ${lines.join(" ")} ${ask}`;
}

/** The answer to bot_state_get for a key kept in another Room. */
export function walledKeyAnswer(key: string, w: BotMemWall): string {
  return `${key} was written in ${where(w)} and stays there. Customs: you cannot read it here; if the task needs it, suggest the person ask in that room.`;
}

/** The run's stop for one other Room's walled keys (the chip's "Kept at the border"). An unreadable tag shows no chip. */
export function botMemStop(w: BotMemWall): CustomsStop | undefined {
  if (w.room === SEALED_BOTMEM_ROOM) return undefined;
  return { room: w.room, ...(w.roomName ? { roomName: w.roomName } : {}), itemId: BOTMEM_ITEM, kind: "botmem", count: Math.max(1, Math.min(w.count, 9999)) };
}

/** The step's one line for such a stop. */
export function botMemWords(w: BotMemWall): string {
  return `${w.count === 1 ? "a key of the bot's memory" : `${w.count} keys of the bot's memory`} from ${w.roomName ?? "another room"}`;
}
