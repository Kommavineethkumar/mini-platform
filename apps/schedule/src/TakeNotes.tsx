// "Take notes" in the event dialog (meetingNotes.ts): one quiet button near the times, "Open notes" once there are some, and
// one line about last time for a repeating event. Nothing is drawn until Notes has said it is here. Beside it, of the same rank,
// "Open its board" (itsBoard.ts), once Canvas has said that it is here and on.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { boardParams, boardReady, CANVAS_APP } from "./itsBoard";
import { NOTES_APP, comesAlong, findNotes, lastSaid, refusedSaid, startNotes, type MeetingFacts, type MeetingId, type NotesClient, type NotesFound } from "./meetingNotes";

const client: NotesClient = {
  invoke: (action, input) => mini.call(action, input) as Promise<unknown>,
  actions: () => mini.cap<unknown>("actions.invoke", "list", {}),
};

export function TakeNotes({ meeting, facts, topics, shared, changed, current }: {
  meeting: MeetingId;
  /** The saved event, read at the press; null when it does not happen that day any more. */
  facts: () => MeetingFacts | null;
  /** The points under What to talk about, read at the press. Left out for an event that must not go on a board others see. */
  topics?: (() => string[]) | undefined;
  /** Other people see the event, so it is worth saying that they don't see the notes. */
  shared: boolean;
  /** The form holds changes that are not saved. The notes are about the event as it is saved. */
  changed: boolean;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
}) {
  const [found, setFound] = useState<NotesFound | null>(null);
  const [board, setBoard] = useState(false), mayBoard = !!topics;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const working = useRef(false), live = useRef(true), asks = useRef(0);
  const lastId = useId(), aboutId = useId(), dayId = useId();
  const { key, series, start } = meeting;
  const here = useRef(current); here.current = current;

  useEffect(() => {
    live.current = true;
    const ask = () => {
      const n = ++asks.current;
      void findNotes(client, { key, ...(series ? { series } : {}), start }).then((f) => { if (live.current && n === asks.current && !working.current && here.current()) setFound(f); });
      if (mayBoard) void boardReady(client).then((ready) => { if (live.current && here.current()) setBoard(ready); });
    };
    ask();
    // Back from Notes: a to-do may be ticked, or the note in Trash.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live.current = false; off(); };
  }, [key, series, start, mayBoard]);

  const withBoard = board && mayBoard;
  if (!found && !withBoard) return null;
  const open = (noteId: string) => mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId } });
  const last = found?.last, brings = !!found && comesAlong(found), missed = "This event does not happen on that day any more. Close it and look at the schedule again.";

  const press = async () => {
    const f = facts();
    if (working.current || !here.current()) return;
    if (!f) { setFailure(missed); return; }
    working.current = true; setBusy(true); setFailure(null);
    try {
      const made = await startNotes(client, f, brings, mini.context?.workspace);
      if (!live.current || !here.current()) return;
      asks.current++;
      setFound({ note: { noteId: made.noteId, openTodos: made.moved }, ...(last ? { last: { ...last, openTodos: Math.max(0, last.openTodos - made.moved) } } : {}) });
      open(made.noteId);
    } catch (e) { if (live.current && here.current()) setFailure(refusedSaid(e)); }
    finally { working.current = false; if (live.current) setBusy(false); }
  };

  const openBoard = () => {
    const f = facts();
    if (!topics || !here.current()) return;
    if (!f) { setFailure(missed); return; }
    setFailure(null);
    try { mini.ui.openView({ app: CANVAS_APP, view: "main", params: boardParams(f, topics(), Date.now()) }); } catch { setFailure("Canvas could not be opened. Try again in a moment."); }
  };

  // The form shows a series' first day, so a repeating event says which day this is for.
  const day = series ? `For ${new Date(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}.` : "";
  const more = [shared && found ? "Only you see these notes." : "", changed && (withBoard || !found?.note) ? "Uses the event as it was last saved." : ""].filter(Boolean).join(" ");
  const about = !!day || !!more;
  return (
    <div class="meeting-notes">
      <div class="mn-row">
        {found && <Button type="button" size="sm" icon="note" busy={busy} onClick={() => void press()}
          title={found.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes"}
          describedBy={[about ? aboutId : "", brings ? lastId : ""].filter(Boolean).join(" ") || undefined}>{found.note ? "Open notes" : "Take notes"}</Button>}
        {withBoard && <Button type="button" size="sm" icon="lay1" onClick={openBoard} title="Open the frame for this event on the board in Canvas" describedBy={day ? dayId : undefined}>Open its board</Button>}
        {about && <span class="mn-said" id={aboutId}>{day && <span id={dayId}>{day}</span>}{day && more ? " " : ""}{more}</span>}
      </div>
      {found && last && (
        <div class="mn-row">
          <span class="mn-said" id={lastId}>{lastSaid(found)}</span>
          <Button type="button" size="sm" kind="ghost" label="Open last time's notes" onClick={() => { if (here.current()) open(last.noteId); }}>Open</Button>
        </div>
      )}
      {failure && <p class="mn-said" role="alert">{failure}</p>}
    </div>
  );
}
