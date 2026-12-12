// Labs · Stream: a stream per Room. Notes carry no Room (the shell tells only the Agent which Room its window is in, and only
// with Customs on), so Stream keeps its own record: when the box posts while the window is in a Room, the new note's id and
// that Room go into the Agent's storage under `stream:rooms`. That is the smallest addition that says where a note was
// written; nothing is added to the note or to Notes. A note with no record (written elsewhere, or outside a Room) is shared.
//
// Two things read the record:
// - "This room": the stream shows only the entries written in the window's Room. "All rooms" shows every entry, as before.
// - Customs: in a Room, an entry written in another Room is walled. What companions point back at (Echoes) and the "came up
//   again" lines under an entry only reach the shared entries and this Room's, as a run in a Room reads only shared memory and
//   its own. With no Room (the lab off, or the window in no Room) nothing is walled, as before.
// Pure; no I/O.
import { cleanRoom, type RoomTag } from "../memory/rooms";

export const ROOMS_KEY = "stream:rooms";
/** The most notes the record keeps; the oldest go first. */
export const MAX_NOTE_ROOMS = 1000;

/** Where one note was written. */
export interface NoteRoom {
  noteId: string;
  room: string;
  roomName?: string;
  at: number;
}

const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** The record as stored, checked: anything malformed is dropped, never a throw. One per note, the latest kept. */
export function readNoteRooms(raw: unknown): NoteRoom[] {
  if (!Array.isArray(raw)) return [];
  const byNote = new Map<string, NoteRoom>();
  for (const v of raw) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const tag = cleanRoom({ id: r.room, name: r.roomName });
    if (typeof r.noteId !== "string" || !NOTE_ID.test(r.noteId) || !tag) continue;
    const at = typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0;
    const prev = byNote.get(r.noteId);
    if (prev && prev.at > at) continue;
    byNote.set(r.noteId, { noteId: r.noteId, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), at });
  }
  return [...byNote.values()].sort((a, b) => a.at - b.at).slice(-MAX_NOTE_ROOMS);
}

/** The record with one note's Room added (or replaced), within `max`. */
export function addNoteRoom(list: readonly NoteRoom[], noteId: string, room: RoomTag, at: number, max = MAX_NOTE_ROOMS): NoteRoom[] {
  const tag = cleanRoom(room);
  if (!tag || !NOTE_ID.test(noteId)) return [...list];
  const next = list.filter((r) => r.noteId !== noteId);
  next.push({ noteId, room: tag.id, ...(tag.name ? { roomName: tag.name } : {}), at });
  return next.slice(-max);
}

export type NoteRooms = ReadonlyMap<string, NoteRoom>;

/** The record by note id. */
export const roomsByNote = (list: readonly NoteRoom[]): Map<string, NoteRoom> => new Map(list.map((r) => [r.noteId, r]));

/** Was this note written in the Room `here`? Never, with no Room. */
export const madeIn = (noteId: string, rooms: NoteRooms, here: string | undefined): boolean => !!here && rooms.get(noteId)?.room === here;

/** Is this note walled from the Room `here`: written in another Room? Never with no Room, and never for a shared note. */
export function walledFrom(noteId: string, rooms: NoteRooms, here: string | undefined): boolean {
  if (!here) return false;
  const r = rooms.get(noteId);
  return !!r && r.room !== here;
}

/** The entries the stream shows: every one, or (`thisRoom`, in a Room) only those written in it. */
export function inRoomView<T extends { id: string }>(entries: readonly T[], rooms: NoteRooms, here: string | undefined, thisRoom: boolean): T[] {
  if (!here || !thisRoom) return [...entries];
  return entries.filter((e) => madeIn(e.id, rooms, here));
}

/**
 * The entries companions' words may reach in the Room `here`: the shared ones and this Room's. The same map back when nothing
 * is walled, so what is worked out from it is kept.
 */
export function companionReach<T>(entries: ReadonlyMap<string, T>, rooms: NoteRooms, here: string | undefined): ReadonlyMap<string, T> {
  if (!here || ![...entries.keys()].some((id) => walledFrom(id, rooms, here))) return entries;
  return new Map([...entries].filter(([id]) => !walledFrom(id, rooms, here)));
}
