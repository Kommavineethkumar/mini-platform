// "Take notes" in the event dialog (meetingNotes.ts): one quiet button near the times, "Open notes" once there are some, how
// many things are to be brought up, and one line about last time for a repeating event. Nothing is drawn until Notes has said it is here.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { NOTES_APP, bringSaid, comesAlong, findNotes, lastSaid, refusedSaid, startNotes, type MeetingFacts, type MeetingId, type NotesClient, type NotesFound } from "./meetingNotes";

const client: NotesClient = {
  invoke: (action, input) => mini.call(action, input) as Promise<unknown>,
  actions: () => mini.cap<unknown>("actions.invoke", "list", {}),
};

export function TakeNotes({ meeting, facts, shared, changed, current }: {
  meeting: MeetingId;
  /** The saved event, read at the press; null when it does not happen that day any more. */
  facts: () => MeetingFacts | null;
  /** Other people see the event, so it is worth saying that they don't see the notes. */
  shared: boolean;
  /** The form holds changes that are not saved. The notes are about the event as it is saved. */
  changed: boolean;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
}) {
  const [found, setFound] = useState<NotesFound | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const working = useRef(false), live = useRef(true), asks = useRef(0);
  const lastId = useId(), aboutId = useId(), bringId = useId();
  const { key, series, start } = meeting;
  const here = useRef(current); here.current = current;

  useEffect(() => {
    live.current = true;
    const ask = () => {
      const n = ++asks.current;
      void findNotes(client, { key, ...(series ? { series } : {}), start }).then((f) => { if (live.current && n === asks.current && !working.current && here.current()) setFound(f); });
    };
    ask();
    // Back from Notes: a to-do may be ticked, or the note in Trash.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live.current = false; off(); };
  }, [key, series, start]);

  if (!found) return null;
  const open = (noteId: string) => mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId } });
  const last = found.last, brings = comesAlong(found);

  const press = async () => {
    const f = facts();
    if (working.current || !here.current()) return;
    if (!f) { setFailure("This event does not happen on that day any more. Close it and look at the schedule again."); return; }
    working.current = true; setBusy(true); setFailure(null);
    try {
      const made = await startNotes(client, f, brings, mini.context?.workspace);
      if (!live.current || !here.current()) return;
      asks.current++;
      setFound({ note: { noteId: made.noteId, openTodos: made.moved }, ...(last ? { last: { ...last, openTodos: Math.max(0, last.openTodos - made.moved) } } : {}), ...(found.bring ? { bring: found.bring } : {}) });
      open(made.noteId);
    } catch (e) { if (live.current && here.current()) setFailure(refusedSaid(e)); }
    finally { working.current = false; if (live.current) setBusy(false); }
  };

  const bring = found.bring ? bringSaid(found, facts()?.end ?? 0, Date.now()) : "";
  // The form shows a series' first day, so a repeating event says which day these notes are for.
  const about = [
    series ? `For ${new Date(start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}.` : "",
    shared ? "Only you see these notes." : "", changed && !found.note ? "Uses the event as it was last saved." : "",
  ].filter(Boolean).join(" ");
  return (
    <div class="meeting-notes">
      <div class="mn-row">
        <Button type="button" size="sm" icon="note" busy={busy} onClick={() => void press()}
          title={found.note ? "Open the notes of this event in Notes" : "Make a note for this event in Notes"}
          describedBy={[bring ? bringId : "", about ? aboutId : "", brings ? lastId : ""].filter(Boolean).join(" ") || undefined}>{found.note ? "Open notes" : "Take notes"}</Button>
        {bring && <span class="mn-bring" id={bringId}>{bring}</span>}
        {about && <span class="mn-said" id={aboutId}>{about}</span>}
      </div>
      {last && (
        <div class="mn-row">
          <span class="mn-said" id={lastId}>{lastSaid(found)}</span>
          <Button type="button" size="sm" kind="ghost" label="Open last time's notes" onClick={() => { if (here.current()) open(last.noteId); }}>Open</Button>
        </div>
      )}
      {failure && <p class="mn-said" role="alert">{failure}</p>}
    </div>
  );
}
