// "Shared notes" on an event of a team's schedule (Schedule): opens the one note this team has for that meeting, and makes it the
// first time. It is an ordinary note of the team's room: everyone who can open the team's notes reads it, and two people typing
// in it are laid together as in any other.
//
// One note a meeting. Its id follows from the event (team.ts `teamMeetingId`) and it is written with `ifSeq: 0`, "only if there
// is no such note now": when two people press at once the Portal keeps the first, and the second opens it. Offline a note that is
// not on this device is not made, since a teammate may have started it. Someone who can only read opens it once it is there.
import { useEffect, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini } from "@mini/sdk";
import { explain } from "../api";
import type { NotesRoom } from "../collab";
import type { Note } from "../core";
import { collabApi } from "../ui/collabApi";
import type { Announce } from "../ui/types";
import { teamMeetingAsk, teamMeetingId, teamMeetingText, type TeamMeeting, type TeamMeetingAsk } from "./team";

export const SAID = {
  notYet: "Nobody has started shared notes for this meeting yet. They open here once a teammate does.",
  offline: "You are offline, and the shared notes of this meeting aren't on this device. Press Shared notes again when you are back online.",
  elsewhere: "This meeting is in another workspace or project. Open it there to see its shared notes.",
  gone: "The shared notes of this meeting were deleted. Press Shared notes on the event to start new ones.",
} as const;
/** How long a room that has just been opened gets to hear from the team before it counts as offline. */
const WAIT_MS = 5000;

/** The team's note of this meeting, made when there is none and `make`. A word for why there is none otherwise. */
export async function startTeamMeeting(room: NotesRoom, m: TeamMeeting, make: boolean): Promise<{ id: string; made: boolean } | keyof typeof SAID> {
  const id = teamMeetingId(m.key);
  if (room.get(id)) return { id, made: false };
  if (room.status !== "live") return "offline";
  if (!room.capabilities.canWrite) return "notYet";
  if (!make) return "gone";
  const now = Date.now(), note: Note = { id, text: teamMeetingText(m), pinned: false, createdAt: now, updatedAt: now };
  try { await room.update(id, note, { ifSeq: 0 }); return { id, made: true }; }
  catch (e) {
    // A teammate was first. The refusal carried their note, so it is here now.
    if (e instanceof CollabConflictError && room.get(id)) return { id, made: false };
    throw e;
  }
}

/** `hear` is given what the view was opened with. `team`: the team's own room, whatever the view shows; null while there is none. */
export function useTeamMeeting({ team, personal, status, flush, open, announce, setError }: {
  team: () => NotesRoom | null;
  /** The place is known to be one without a team. */
  personal: boolean;
  /** Changes when the room opens and when it is heard from. */
  status: string;
  flush: () => Promise<boolean>;
  /** Shows a note of the team's, ready to type in when it was `made` just now, out of the person's own notes or their copy when those are up. */
  open: (id: string, made: boolean) => Promise<void>;
  announce: Announce; setError: (e: string | null) => void;
}): { hear: (params: unknown) => boolean } {
  const [ask, setAsk] = useState<{ ask: TeamMeetingAsk; until: number; switched?: true } | null>(null);
  const working = useRef(false);
  const live = useRef({ team, flush, open }); live.current = { team, flush, open };

  useEffect(() => {
    if (!ask || working.current) return;
    let over = false;
    const end = (words?: string) => { over = true; setAsk((a) => (a === ask ? null : a)); if (words) { setError(words); announce(words); } };
    const { meeting, workspace, project, fresh } = ask.ask, at = mini.context;
    if (at?.workspace !== workspace || at?.project !== project) return end(SAID.elsewhere);
    // Notes was left on the person's own notes of this very place: the team's are one switch away, asked for once.
    if (personal) {
      const c = collabApi();
      if (!c?.teamScope?.()) return end(SAID.elsewhere);
      if (!ask.switched) { setAsk({ ...ask, switched: true, until: Date.now() + WAIT_MS }); c.setMode("team"); return; }
      const late = window.setTimeout(() => end(SAID.elsewhere), Math.max(0, ask.until - Date.now()));
      return () => window.clearTimeout(late);
    }
    const go = async (last: boolean) => {
      const room = live.current.team();
      const ready = !!room && (room.status === "live" || !!room.get(teamMeetingId(meeting.key)));
      if (over || working.current || (!ready && !last)) return;
      if (!room) return end(SAID.offline);
      working.current = true;
      try {
        if (!await live.current.flush() || room !== live.current.team()) return end();
        const found = await startTeamMeeting(room, meeting, fresh);
        if (room !== live.current.team()) return end();
        if (typeof found === "string") return end(SAID[found]);
        end();
        await live.current.open(found.id, found.made);
        announce(found.made ? "Shared notes started. Everyone here can write in them." : "Shared notes opened.");
      } catch (e) { end(explain(e)); }
      finally { working.current = false; }
    };
    void go(false);
    const timer = window.setTimeout(() => void go(true), Math.max(0, ask.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [ask, status, personal]);

  return {
    hear: (params) => {
      const heard = teamMeetingAsk(params, Date.now());
      if (heard) { setError(null); setAsk({ ask: heard, until: Date.now() + WAIT_MS }); }
      return !!heard;
    },
  };
}
