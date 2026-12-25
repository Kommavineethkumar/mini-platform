// The one note a team shares for a meeting ("Shared notes" on an event of a team's schedule): what Schedule asks for when it
// opens Notes, which entry of the team's room is that note, and the words it starts with. Pure; useTeamMeeting.tsx opens and
// makes it.
import { meetingFacts, meetingNote, meetingOf, type MeetingStartInput } from "./model";

/** What the view is opened with (`params.teamMeeting`): the event as it is saved. An event only one person sees is never among them. */
export type TeamMeeting = Pick<MeetingStartInput, "key" | "series" | "title" | "start" | "end" | "people" | "agenda" | "dayText" | "timeText">;
export interface TeamMeetingAsk {
  meeting: TeamMeeting;
  /** Where the event is. The note is made nowhere else. */
  workspace: string; project?: string;
  /** Pressed just now. A window that comes back with these params opens the note, and does not make it again. */
  fresh: boolean;
}

const FRESH_MS = 2 * 60_000;
/** How Schedule names an event that only this person sees (apps/schedule/src/meetingNotes.ts). */
const ONLY_MINE = "me:";

/** The ask among the params the view was opened with; null for none, or for one that can't be a team's. */
export function teamMeetingAsk(params: unknown, now: number): TeamMeetingAsk | null {
  const a = (params as { teamMeeting?: unknown } | null | undefined)?.teamMeeting as (Partial<TeamMeeting> & { v?: unknown; at?: unknown; workspace?: unknown; project?: unknown }) | undefined;
  if (!a || typeof a !== "object" || a.v !== 1 || typeof a.workspace !== "string" || (a.project !== undefined && typeof a.project !== "string")) return null;
  if (typeof a.key === "string" && a.key.startsWith(ONLY_MINE)) return null;
  try {
    const meeting = a as TeamMeeting;
    meetingFacts(meeting, meetingOf(a, a.start));
    const { key, series, title, start, end, people, agenda, dayText, timeText } = meeting;
    const kept = Object.fromEntries(Object.entries({ key, series, title, start, end, people, agenda, dayText, timeText }).filter(([, v]) => v !== undefined)) as unknown as TeamMeeting;
    return { meeting: kept, workspace: a.workspace, ...(a.project !== undefined ? { project: a.project } : {}), fresh: typeof a.at === "number" && Math.abs(now - a.at) < FRESH_MS };
  } catch { return null; }
}

/**
 * The one id a meeting's note can have in a team's room. It is made from the event's id and day, so everyone who presses asks
 * for the same entry, however close together they press, and it can be told without looking anything up. Four 32-bit parts, so
 * that two meetings don't meet in one note.
 */
export function teamMeetingId(key: string): string {
  const bytes = new TextEncoder().encode(key);
  const part = (seed: number): string => {
    let h = seed;
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
    // Spread the last bytes over the whole part.
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0).toString(36).padStart(7, "0");
  };
  return `n_meet${[0x811c9dc5, 0x9e3779b9, 0x2545f491, 0x6c62272e].map(part).join("")}`;
}

/** The words it starts with: the same headings as a note of one's own, so "Write a follow-up" and "Add to Board" read both. */
export const teamMeetingText = (m: TeamMeeting): string => meetingNote(meetingFacts(m, meetingOf(m, m.start)));
