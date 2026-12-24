// "Open its board" on an event (meetingBoard.ts), as a button for the event dialog to place: opens Canvas at the frame of this event.
// It is not offered until Canvas has said that it is here and that its switch for this is on. App.tsx asks for it for shared events
// and for those of a personal workspace only: an Only me event beside a team's schedule must not go on a board that others see.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { boardParams, boardReady, CANVAS_APP } from "./meetingBoard";
import { DAY_GONE } from "./meetingNotes";
import { notesClient, type MeetingNotesUse } from "./useMeetingNotes";

/** `use`: the meeting, or null where it has no board. `topics`: the points under What to talk about, read at the press. */
export function useItsBoard(use: MeetingNotesUse | null, topics: () => string[]): {
  ready: boolean; /** Canvas has answered, or is not asked. */ asked: boolean; failure: string | null; press: () => void;
} {
  const [ready, setReady] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const now = useRef(use); now.current = use;
  const key = use?.meeting.key;
  useEffect(() => {
    if (key === undefined) return;
    let live = true;
    const ask = () => { void boardReady(notesClient).then((r) => { if (live && now.current?.current()) setReady(r); }); };
    ask();
    // Back from Canvas or from Settings: the switch may have changed.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; off(); };
  }, [key]);

  const press = () => {
    const f = use?.facts();
    if (!use?.current()) return;
    if (!f) { setFailure(DAY_GONE); return; }
    setFailure(null);
    try { mini.ui.openView({ app: CANVAS_APP, view: "main", params: boardParams(f, topics(), Date.now()) }); } catch { setFailure("Canvas could not be opened. Try again in a moment."); }
  };
  return { ready: !!use && ready === true, asked: !use || ready !== null, failure, press };
}
