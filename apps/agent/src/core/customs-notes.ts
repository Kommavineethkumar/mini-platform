// Customs (labs, moonshots.html#customs), round thirty-five: walls on what a run writes into Notes.
//
// The hub's run "reads Atlas, then reaches for Birch", and its demo is Atlas's price landing in Birch's brief. Rounds one to
// thirty-four walled the Agent's own memory and a chat's own turns, but a note a run wrote into the Notes app was shared:
// a run in Client Atlas could fetch the Atlas portal and write "400 seats at 12% off" into a Notes note, and a later run in
// Client Birch, in any chat, could search Notes and read it. Notes carries no Room (it is not told which Room a window is in).
//
// So the Agent keeps where each Notes note it wrote was written, in the record Stream already keeps for the same purpose
// (`stream:rooms`, core/stream/rooms.ts: a note's id and Room, nothing added to the note or to Notes). A run in a Room that
// creates or changes a note records it there. A run in another Room (or the hallway, or a run no Agent window started):
// - never gets such a note in what Notes returns (a list, a search, the trash, a widget): it is taken out, and the run is
//   told how many stayed in which Room, never their text or ids;
// - cannot read, change, delete, restore or list the revisions of such a note by its id: the call is not sent at all, so a
//   run on one side cannot act on the other.
// Each such stop is a "Kept at the border" chip (kind `notes`) with "Ask in <Room> instead"; nothing is brought across,
// since the note belongs to Notes, not to the Agent, and the person can open it themselves.
//
// This only narrows what a run reads or changes; nothing here widens it. A run with no Room (the lab off) is never walled
// and records nothing. Notes the person writes in Notes itself carry no Room and stay shared, as before.
import { isHallway, type RoomTag } from "./memory/rooms";
import type { CustomsStop } from "./memory/customs";
import { ROOMS_KEY, addNoteRoom, readNoteRooms, roomsByNote, walledFrom, type NoteRooms } from "./stream/rooms";
import { updateKv } from "./store";
import type { KvStore } from "./types";

/** The Notes app, whose actions these walls cover (and no other app's). */
export const NOTES_APP = "dev.mini.notes";

/** The Room a stop names when the record could not be read; such a stop gets no chip (there is no Room to ask in). */
export const UNKNOWN_ROOM = "_unknown";

/** A Notes action that names one note by `input.id` and reads or changes it. */
const BY_ID = /^notes\.(get|update|delete|restore|revisions\.list|revisions\.restore)\.v\d+$/;
/** A Notes action that writes a note's text: the note is then kept in the Room of the run that wrote it. */
const WRITES = /^notes\.(create|update|revisions\.restore)\.v\d+$/;
const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** How deep an output is looked through for notes: a list, a widget's items, a note in a field. */
const MAX_DEPTH = 4;

/** Is this a Notes action the walls cover? Only the Notes app's own `notes.*` actions. */
export function isNotesAction(action: { id: string; appId?: string }): boolean {
  return action.appId === NOTES_APP && action.id.startsWith("notes.");
}

/**
 * Where each note was written, from the Agent's own storage. `undefined` when the record cannot be read: the caller then
 * holds back what Notes returns (a run that cannot tell reads less, never more).
 */
export async function readNotesRooms(kv: Pick<KvStore, "get">): Promise<NoteRooms | undefined> {
  try {
    return roomsByNote(readNoteRooms(await kv.get<unknown>(ROOMS_KEY)));
  } catch {
    return undefined;
  }
}

/** The stop for `count` notes kept in `room`, named by the first of them. */
function notesStop(room: string, roomName: string | undefined, itemId: string, count: number): CustomsStop {
  return { room, ...(roomName ? { roomName } : {}), itemId, kind: "notes", count: Math.max(1, Math.min(count, 9999)) };
}

/** The note a by-id call names, when it is one this wall covers. */
function idOf(actionId: string, input: unknown): string | undefined {
  if (!BY_ID.test(actionId) || !input || typeof input !== "object") return undefined;
  const id = (input as { id?: unknown }).id;
  return typeof id === "string" && NOTE_ID.test(id) ? id : undefined;
}

/**
 * Before a Notes call is sent: the stop when it names a note written in another Room than `here`. The call must then not be
 * sent. `rooms` undefined (the record could not be read) stops any by-id call, with no Room named.
 */
export function notesCallStop(rooms: NoteRooms | undefined, actionId: string, input: unknown, here: RoomTag | undefined): CustomsStop | undefined {
  if (!here) return undefined;
  const id = idOf(actionId, input);
  if (!id) return undefined;
  if (!rooms) return notesStop(UNKNOWN_ROOM, undefined, id, 1);
  const r = rooms.get(id);
  if (!r || !walledFrom(id, rooms, here.id)) return undefined;
  return notesStop(r.room, r.roomName, id, 1);
}

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** What a Notes result held back, per other Room. */
export interface NotesKept {
  output: unknown;
  stops: CustomsStop[];
}

/**
 * After a Notes call returns: the output with every note written in another Room than `here` taken out (from any list, a
 * widget's items, or a note in a field; a result that is itself such a note becomes `{ customs }`), and one stop per Room
 * it kept. With no Room nothing changes; with `rooms` undefined every note-shaped item is held back.
 */
export function wallNotesOutput(rooms: NoteRooms | undefined, output: unknown, here: RoomTag | undefined): NotesKept {
  if (!here) return { output, stops: [] };
  const kept = new Map<string, { roomName?: string; first: string; count: number }>();
  const walled = (v: unknown): boolean => {
    if (!plain(v) || typeof v.id !== "string" || !NOTE_ID.test(v.id)) return false;
    const id = v.id;
    if (rooms && !walledFrom(id, rooms, here.id)) return false;
    // A record that cannot be read holds back only what looks like a note (it has text or a title), not every id.
    if (!rooms && typeof v.text !== "string" && typeof v.title !== "string") return false;
    const r = rooms?.get(id);
    const key = r?.room ?? UNKNOWN_ROOM;
    const k = kept.get(key);
    if (k) k.count++;
    else kept.set(key, { ...(r?.roomName ? { roomName: r.roomName } : {}), first: id, count: 1 });
    return true;
  };
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) return v;
    if (Array.isArray(v)) return v.filter((x) => !walled(x)).map((x) => walk(x, depth + 1));
    if (!plain(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (walled(x)) continue;
      out[k] = walk(x, depth + 1);
    }
    return out;
  };
  const top = walled(output);
  const next = top ? { customs: "This note is kept in another room." } : walk(output, 0);
  const stops = [...kept.entries()].map(([room, k]) => notesStop(room, k.roomName, k.first, k.count));
  return { output: stops.length ? next : output, stops };
}

/**
 * What the run reads in place of what stayed out. Names the Room (the person's own) and how many, never a note. The same in
 * a Room and in the hallway: a Notes note is never brought across, so the one way is to ask in that Room.
 */
export function notesCustomsNote(stop: Pick<CustomsStop, "room" | "roomName" | "count">, o: { refused?: boolean } = {}): string {
  if (stop.room === UNKNOWN_ROOM) {
    return o.refused
      ? "Mini could not tell which room this note was written in, so the call was not made."
      : "Mini could not tell which room these notes were written in, so they were held back.";
  }
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  const n = Math.max(1, stop.count ?? 1);
  const what = o.refused
    ? `This note was written in ${where} and stays there, so the call was not made.`
    : `${n === 1 ? "1 note" : `${n} notes`} written in ${where} ${n === 1 ? "was" : "were"} left out of this result.`;
  return `${what} Do not try to reach it another way; suggest the person ask in that room.`;
}

/**
 * After a Notes write succeeds in a Room: record that the note was written there, so other Rooms are walled from it. Not in
 * the hallway (a run there read only what belongs to no Room, so what it writes stays shared) and not with no Room.
 * Returns the note id recorded, if any. Never throws.
 */
export async function recordNoteWrite(kv: KvStore, actionId: string, input: unknown, output: unknown, here: RoomTag | undefined, at: number): Promise<string | undefined> {
  if (!here || isHallway(here.id) || !WRITES.test(actionId)) return undefined;
  const fromOut = plain(output) ? (typeof output.id === "string" ? output.id : plain(output.note) && typeof output.note.id === "string" ? output.note.id : undefined) : undefined;
  const fromIn = plain(input) && typeof input.id === "string" ? input.id : undefined;
  const id = actionId.startsWith("notes.create.") ? fromOut : (fromIn ?? fromOut);
  if (!id || !NOTE_ID.test(id)) return undefined;
  try {
    await updateKv<unknown>(kv, ROOMS_KEY, (cur) => addNoteRoom(readNoteRooms(cur), id, here, at));
    return id;
  } catch {
    return undefined;
  }
}
