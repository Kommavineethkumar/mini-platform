// The notes of one meeting, for a button: asked of Notes when the button shows and when the schedule is back in view, made on the
// press when there are none yet, and opened. One place for the event's dialog and the strip at the top (TakeNotes.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { DAY_GONE, NOTES_APP, comesAlong, findNotes, refusedSaid, startNotes, type MeetingFacts, type MeetingId, type NotesClient, type NotesFound } from "./meetingNotes";

export const notesClient: NotesClient = {
  invoke: (action, input) => mini.call(action, input) as Promise<unknown>,
  actions: () => mini.cap<unknown>("actions.invoke", "list", {}),
};

/** Whoever shows the notes of a meeting, told when a line was put on its list from beside them (OpenWithLine.tsx). */
const watching = new Set<() => void>();
export const listChanged = (): void => { for (const ask of watching) ask(); };

export interface MeetingNotesUse {
  meeting: MeetingId;
  /** The saved event, read at the press; null when it does not happen that day any more. */
  facts: () => MeetingFacts | null;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
}

export function useMeetingNotes({ meeting, facts, current }: MeetingNotesUse): {
  /** Null until Notes has said it is here: then nothing is drawn. */
  found: NotesFound | null; busy: boolean; failure: string | null; press: () => Promise<void>; open: (noteId: string) => void;
} {
  const [found, setFound] = useState<NotesFound | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const working = useRef(false), live = useRef(true), asks = useRef(0);
  const { key, series, start } = meeting;
  const here = useRef(current); here.current = current;

  useEffect(() => {
    live.current = true;
    const ask = () => {
      const n = ++asks.current;
      void findNotes(notesClient, { key, ...(series ? { series } : {}), start }).then((f) => { if (live.current && n === asks.current && !working.current && here.current()) setFound(f); });
    };
    ask();
    watching.add(ask);
    // Back from Notes: a to-do may be ticked, or the note in Trash.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live.current = false; watching.delete(ask); off(); };
  }, [key, series, start]);

  const open = (noteId: string) => { if (here.current()) mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId } }); };
  const press = async () => {
    const f = facts();
    if (working.current || !found || !here.current()) return;
    if (!f) { setFailure(DAY_GONE); return; }
    working.current = true; setBusy(true); setFailure(null);
    const last = found.last;
    try {
      const made = await startNotes(notesClient, f, comesAlong(found), mini.context?.workspace);
      if (!live.current || !here.current()) return;
      asks.current++;
      setFound({ note: { noteId: made.noteId, openTodos: made.moved }, ...(last ? { last: { ...last, openTodos: Math.max(0, last.openTodos - made.moved) } } : {}), ...(found.bring ? { bring: found.bring } : {}) });
      open(made.noteId);
    } catch (e) { if (live.current && here.current()) setFailure(refusedSaid(e)); }
    finally { working.current = false; if (live.current) setBusy(false); }
  };
  return { found, busy, failure, press, open };
}
