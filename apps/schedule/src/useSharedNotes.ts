// "Shared notes" on an event (sharedNotes.ts), as a button for the event dialog to place. It is not offered until Notes has said
// that it is here and that this place is a team's; asked again when the schedule is back in view, since it may be started by then.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { DAY_GONE } from "./meetingNotes";
import type { Person } from "./model";
import { findShared, sharedNotesView } from "./sharedNotes";
import { notesClient, type MeetingNotesUse } from "./useMeetingNotes";

/** What the team's Schedules know of shared notes that were begun (begun.ts). */
export interface BegunMarks {
  has: (key: string) => boolean; leave: (key: string) => void;
  /** Whether this person can write here. Who can only look is offered the shared notes once there are some, never to start them. */
  mayStart: boolean;
}

/**
 * `use`: the meeting, or null where nobody else sees the event. `points`: the open ones under What to talk about, read at the press.
 * `marks`: told when notes are begun here, and asked whether a teammate began them, which Notes may not have heard yet.
 */
export function useSharedNotes(use: MeetingNotesUse | null, me: Person | undefined, points: () => string[], marks?: BegunMarks): {
  found: { started: boolean } | null; /** Notes has answered, or is not asked. */ asked: boolean; failure: string | null; press: () => void;
} {
  const [state, setState] = useState<{ found: { started: boolean } | null } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const now = useRef(use); now.current = use;
  const key = use?.meeting.key;
  useEffect(() => {
    if (key === undefined) return;
    let live = true;
    const ask = () => {
      const m = now.current?.meeting;
      if (m) void findShared(notesClient, m).then((found) => { if (live && now.current?.current()) setState({ found }); });
    };
    ask();
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; off(); };
  }, [key]);

  const found = use ? state?.found ?? null : null, started = !!found && (found.started || (key !== undefined && !!marks?.has(key)));
  const press = () => {
    if (!use?.current() || !me) return;
    const f = use.facts();
    if (!f) { setFailure(DAY_GONE); return; }
    setFailure(null);
    if (!started) marks?.leave(f.key);
    try { mini.ui.openView(sharedNotesView(f, me, points(), { workspace: mini.context?.workspace, project: mini.context?.project }, Date.now())); }
    catch { setFailure("Notes could not be opened. Try again in a moment."); }
  };
  return { found: found && (started || marks?.mayStart !== false) ? { started } : null, asked: !use || state !== null, failure, press };
}
