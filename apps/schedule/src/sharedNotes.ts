// "Shared notes" on an event of a team's schedule: Notes opens the one note this team has for the meeting, and makes it the first
// time. Everything is in what the view is opened with; Notes decides, and nothing comes back. Offered only for an event that
// everyone in this place can see, so never for an Only me event (App.tsx), and only while Notes is here and says that this is a
// team's place for it too. Pure apart from the client that is handed in.
import { NOTES_APP, type MeetingFacts, type MeetingId, type NotesClient } from "./meetingNotes";
import type { Person } from "./model";

export const TEAM_NOTES = "notes.meeting.team.v1";
/** What to talk about goes along up to this length, as in a note of one's own. */
const AGENDA_CHARS = 4000;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** Whether this team can share notes here, and whether it has some for this meeting already. Null: no button. */
export async function findShared(client: NotesClient, m: MeetingId): Promise<{ started: boolean } | null> {
  try {
    const list = rec(await client.actions())?.actions;
    if (!Array.isArray(list) || !list.some((a) => rec(a)?.id === TEAM_NOTES)) return null;
    const out = rec(await client.invoke(TEAM_NOTES, { key: m.key }));
    return out?.team === true ? { started: typeof out.noteId === "string" } : null;
  } catch { return null; }
}

export interface Place { workspace?: string | undefined; project?: string | undefined }
/**
 * What Notes is opened with: the event as it is saved, which everyone here can read. `points` are the open ones under What to talk
 * about; without any, the event's notes. The note is for everyone, so the person who presses is named with the others.
 */
export const sharedNotesView = (f: MeetingFacts, me: Person, points: readonly string[], place: Place, now: number) => ({
  app: NOTES_APP, view: "main",
  params: {
    teamMeeting: {
      v: 1, at: now, workspace: place.workspace, ...(place.project !== undefined ? { project: place.project } : {}),
      key: f.key, ...(f.series ? { series: f.series } : {}), title: f.title, start: f.start, end: f.end, dayText: f.dayText, timeText: f.timeText,
      ...(f.people.length ? { people: [me.name, ...f.people].filter(Boolean) } : {}),
      ...(points.length || f.agenda ? { agenda: (points.length ? points.join("\n") : f.agenda ?? "").slice(0, AGENDA_CHARS) } : {}),
    },
  },
});
