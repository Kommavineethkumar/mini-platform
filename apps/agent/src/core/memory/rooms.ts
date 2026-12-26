// Customs, first step (moonshots.html#customs, BUILD.md "Next build queue" row 5): a note the agent writes during a run
// that has a Room is tagged with that Room, and a run in a Room reads only the shared notes (no tag) and its own Room's.
// No wall yet: nothing stops a run at a border and no customs note crosses. This is only the tag and the read filter.
//
// The Room reaches a run only when the shell's Customs lab is on (core setting `labs.customs`): the shell tells the Agent
// which Room its window is in, and the Agent puts it on the run's context. A run with no Room reads and writes exactly as
// before, and an item stored before this existed has no tag, so it reads as shared.
// Pure; no I/O.
import type { MemoryContext, MemoryItem } from "./types";

/** A Room as the run knows it: the shell's id (`rm_` and 8 characters) and the name it had when the run started. */
export interface RoomTag {
  id: string;
  name?: string;
}

export const MAX_ROOM_ID = 64;
export const MAX_ROOM_NAME = 80;

/** A Room id as the shell makes them, or anything close enough: letters, digits, `_` and `-`, at most 64. */
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A Room from untrusted input (a bridge message, a stored run). Anything malformed is no Room. */
export function cleanRoom(raw: unknown): RoomTag | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { id?: unknown; name?: unknown };
  if (typeof r.id !== "string" || !ROOM_ID.test(r.id)) return undefined;
  // eslint-disable-next-line no-control-regex
  const name = typeof r.name === "string" ? r.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_ROOM_NAME) : "";
  return name ? { id: r.id, name } : { id: r.id };
}

/**
 * The hallway (round twenty-four): the Customs lab is on and the window is in no Room. The shell says so with
 * `{ hallway: true }` (CONTRACT § 5), and a run there carries this id as its Room. It reads only what belongs to no Room
 * (`inRoom`, `walledHistory`), so a note, result, reply or message kept in Client Birch cannot be carried out through the
 * hallway into a note or a reply that Client Atlas then reads. What it writes stays shared (`roomTag`, `writeRoom`): the
 * hallway saw nothing kept in a Room, so its words can go anywhere. Nothing is ever brought into the hallway, since every
 * Room reads it; the person asks in the other Room instead. A shell Room id is `rm_` and 8 characters, so this never
 * names a real Room.
 */
export const HALLWAY = "_hallway";

/** Why nothing is brought into the hallway: every Room reads what is kept there. */
export const HALLWAY_REFUSAL = "Nothing is brought in outside your rooms, since every room reads what is kept there. Ask in that room instead.";

/** Is this the hallway's id? */
export const isHallway = (room: string | undefined | null): boolean => room === HALLWAY;

/** The hallway as a run's Room. */
export const HALLWAY_ROOM: RoomTag = Object.freeze({ id: HALLWAY }) as RoomTag;

/**
 * The Room the shell told this window (`mini.room`): a Room, the hallway, or none (the lab off, an older shell). Untrusted.
 * Only nothing at all (null, the lab off) means no wall. The shell sends a payload only while the lab is on, so one this
 * cannot read (an id that is not a Room's, a Room that claims the hallway's id) is the hallway: the run then reads only
 * what belongs to no Room, where reading it as "no Room told" would open every Room's memory to it.
 */
export function roomFromShell(raw: unknown): RoomTag | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = cleanRoom(raw);
  return r && !isHallway(r.id) ? r : HALLWAY_ROOM;
}

/** The Room a run's words are kept in: its Room, or none in the hallway (shared, like a run with no Room). */
export function writeRoom(room: RoomTag | undefined): RoomTag | undefined {
  return room && !isHallway(room.id) ? room : undefined;
}

/** The Room on a run's context (`{ room, roomName }`, as `RunOptions.context` carries it), or none. */
export function roomOfContext(context: unknown): RoomTag | undefined {
  if (!context || typeof context !== "object") return undefined;
  const c = context as { room?: unknown; roomName?: unknown };
  return cleanRoom({ id: c.room, name: c.roomName });
}

/** The memory context's fields for a Room: none when there is no Room, so a run without one is unchanged. */
export function roomFields(room: RoomTag | undefined): Pick<MemoryContext, "room" | "roomName"> {
  return room ? { room: room.id, ...(room.name ? { roomName: room.name } : {}) } : {};
}

/** The tag a new item takes from where it was written. No Room in the context, no tag. */
export function roomTag(ctx: Pick<MemoryContext, "room" | "roomName"> | undefined): Pick<MemoryItem, "room" | "roomName"> {
  // The hallway writes shared notes: it read nothing kept in a Room.
  const r = writeRoom(cleanRoom({ id: ctx?.room, name: ctx?.roomName }));
  return r ? { room: r.id, ...(r.name ? { roomName: r.name } : {}) } : {};
}

/**
 * May a run in `room` read this item? With no Room, everything (as before). In a Room: the shared items (no tag, which
 * includes everything stored before tags existed) and that Room's own. In the hallway: the shared items only.
 */
export function inRoom(item: Pick<MemoryItem, "room">, room: string | undefined): boolean {
  if (!room) return true;
  // The hallway: only the shared items.
  if (isHallway(room)) return !item.room;
  return !item.room || item.room === room;
}

/** The items a run in `room` may read. */
export function forRoom<T extends Pick<MemoryItem, "room">>(items: readonly T[], room: string | undefined): T[] {
  return room ? items.filter((i) => inRoom(i, room)) : [...items];
}

/**
 * Is this item in exactly the compartment `room` names (both shared, or both the same Room)? A tidy pass works on one
 * compartment at a time, so it never merges a Room's note into a shared one or into another Room's.
 */
export function sameRoom(item: Pick<MemoryItem, "room">, room: string | undefined): boolean {
  // The hallway's compartment is the shared one.
  return (item.room || undefined) === ((isHallway(room) ? undefined : room) || undefined);
}

/** What the Memory sheet shows for a tagged item: the Room's name, or a plain word when the name was not known. */
export function roomWords(item: Pick<MemoryItem, "room" | "roomName">): string | undefined {
  if (!item.room) return undefined;
  return item.roomName ? `Room: ${item.roomName}` : "In one room";
}
