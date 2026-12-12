// "Kept about this" in a team workspace or project: the team room's notes (the room "notes", collab.ts), which is what the
// Notes view lists there. The room is opened as the "Save to Notes" sheet opens it (capture/CaptureView.tsx), with no
// presence, so looking something up does not show the person as here to their team. The panel only reads it: the rows are
// sorted into sections in the panel (about/match.ts), and nothing of the room is written, stored or handed to the worker.
import { useEffect, useState } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import { mini } from "@mini/sdk";
import { NOTES_ROOM, scopeName, type NotesArrangement, type NotesRoom } from "../collab";
import type { Note } from "../core";
import { ROOM_OPTS, collabApi } from "../ui/collabApi";

/** The team room's notes as they are now, and what the team is called; null outside a team scope or before the room opens. */
export interface TeamNotes { name: string; notes: Note[] }

/** Opens the room while the panel is in a team workspace or project; follows its changes and the context. */
export function useTeamNotes(): TeamNotes | null {
  const [team, setTeam] = useState<TeamNotes | null>(null);
  const [gen, setGen] = useState(0);
  useEffect(() => mini.on("context", () => setGen((n) => n + 1)), []);
  useEffect(() => {
    setTeam(null);
    const c = collabApi();
    if (!c) return;
    let scope: CollabScope;
    try { scope = c.scope(); } catch { return; }
    if (scope.kind === "personal") return;
    let room: NotesRoom | null = null, gone = false, off = () => {};
    const show = (r: NotesRoom) => setTeam({ name: scopeName(r.scope), notes: r.entries().map((e) => e.value) });
    void c.room<Note, NotesArrangement>(NOTES_ROOM, { ...ROOM_OPTS, presenceMs: 0 }).then((r) => {
      if (gone || r.scope.kind === "personal") { r.close(); return; }
      room = r;
      off = r.subscribe("change", () => show(r));
      show(r);
    }, () => { /* the room could not be opened: the panel shows Notes' own sections only */ });
    return () => { gone = true; off(); room?.close(); };
  }, [gen]);
  return team;
}
