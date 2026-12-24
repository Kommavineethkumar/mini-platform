// "Open its board" beside "Take notes" in the event dialog (meetingBoard.ts): opens Canvas at the frame of this event. Nothing is drawn
// until Canvas has said that it is here and that its switch for this is on. App.tsx draws it for shared events and for those of a
// personal workspace only: an Only me event beside a team's schedule must not go on a board that others see.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { boardParams, boardReady, CANVAS_APP } from "./meetingBoard";
import { DAY_GONE } from "./meetingNotes";
import { notesClient, type MeetingNotesUse } from "./useMeetingNotes";

export function ItsBoard({ meeting, facts, current, topics, changed, alone }: MeetingNotesUse & {
  /** The points under What to talk about, read at the press. */
  topics: () => string[];
  /** The form holds changes that are not saved. The board is about the event as it is saved. */
  changed: boolean;
  /** Not in the row of "Take notes", so it makes its own. */
  alone: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const here = useRef(current); here.current = current;
  useEffect(() => {
    let live = true;
    const ask = () => { void boardReady(notesClient).then((r) => { if (live && here.current()) setReady(r); }); };
    ask();
    // Back from Canvas or from Settings: the switch may have changed.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; off(); };
  }, [meeting.key]);
  if (!ready) return null;

  const press = () => {
    const f = facts();
    if (!here.current()) return;
    if (!f) { setFailure(DAY_GONE); return; }
    setFailure(null);
    try { mini.ui.openView({ app: CANVAS_APP, view: "main", params: boardParams(f, topics(), Date.now()) }); } catch { setFailure("Canvas could not be opened. Try again in a moment."); }
  };
  // The form shows a series' first day, so a repeating event says which day this is for; "Take notes" says it for the whole row.
  const day = meeting.series ? ` for ${new Date(meeting.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}` : "";
  const all = (
    <>
      <Button type="button" size="sm" kind="ghost" icon="lay1" onClick={press}
        title={`Open the frame of this event${day} on the board in Canvas${changed ? ". Uses the event as it was last saved" : ""}`}>Open its board</Button>
      {failure && <p class="mn-said" role="alert">{failure}</p>}
    </>
  );
  return alone ? <div class="meeting-notes"><div class="mn-row">{all}</div></div> : all;
}
