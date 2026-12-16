// Labs · Stream: a stream per Room, the view's side. Which Room each note was written in is kept in the Agent's own storage
// (`stream:rooms`, core/stream/rooms.ts): read when the view opens and again every so often (a post from another window), and
// written when the box posts while the window is in a Room. Nothing is added to the note or to Notes.
import type { Mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RoomTag } from "../../core/memory/rooms";
import { updateKv } from "../../core/store";
import { addNoteRoom, readNoteRooms, roomsByNote, ROOMS_KEY, type NoteRoom, type NoteRooms } from "../../core/stream/rooms";
import type { KvStore } from "../../core/types";

/** How often the record is read again while the view is open. */
export const NOTE_ROOMS_MS = 60_000;

export interface NoteRoomsApi {
  map: NoteRooms;
  /** Record that a note was written in `room`: shown at once, then kept. */
  record: (noteId: string, room: RoomTag) => void;
}

export function useNoteRooms(kv: KvStore, on: boolean, o: { now?: () => number; everyMs?: number; activeInterval?: Mini["activeInterval"] } = {}): NoteRoomsApi {
  const [list, setList] = useState<NoteRoom[]>([]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const clock = o.now ?? Date.now;
  const everyMs = o.everyMs ?? NOTE_ROOMS_MS;
  const every = o.activeInterval;

  useEffect(() => {
    if (!on) return;
    const read = () => void kv.get<unknown>(ROOMS_KEY).then((raw) => {
      // a record made here since this read began is kept, so a quick post is never lost from view
      if (alive.current) setList((cur) => cur.reduce((acc, r) => (acc.some((x) => x.noteId === r.noteId) ? acc : addNoteRoom(acc, r.noteId, { id: r.room, ...(r.roomName ? { name: r.roomName } : {}) }, r.at)), readNoteRooms(raw)));
    }).catch(() => undefined);
    read();
    // A parked pane keeps no timer; it reads again once when shown if a beat was missed.
    if (every) return every(read, everyMs, { resume: "overdue" });
    const t = setInterval(read, everyMs);
    return () => clearInterval(t);
  }, [kv, on, everyMs, every]);

  const record = useCallback((noteId: string, room: RoomTag) => {
    const at = clock();
    setList((cur) => addNoteRoom(cur, noteId, room, at));
    void updateKv<unknown>(kv, ROOMS_KEY, (cur) => addNoteRoom(readNoteRooms(cur), noteId, room, at)).catch(() => undefined);
  }, [kv, clock]);

  const map = useMemo(() => roomsByNote(list), [list]);
  return useMemo(() => ({ map, record }), [map, record]);
}
