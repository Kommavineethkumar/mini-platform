// "Open its board" on an event: Canvas opens this workspace's or project's board at a frame for the meeting, and makes that frame
// the first time. Everything is in what the view is opened with; Canvas decides, and nothing comes back. Offered only for an event
// that everyone on that board can see too, so never for an Only me event beside a team's schedule (App.tsx), and only while Canvas
// is here and says that its Labs switch for this is on. Pure apart from the client that is handed in.
import type { MeetingFacts, NotesClient } from "./meetingNotes";

export const CANVAS_APP = "dev.mini.canvas";
export const BOARD_READY = "canvas.meeting.ready.v1";
/** What to talk about goes along up to this length. Canvas makes sticky notes of the first few lines. */
const AGENDA_CHARS = 4000;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** Whether Canvas would open one. It is told nothing about the event. */
export async function boardReady(client: NotesClient): Promise<boolean> {
  try {
    const list = rec(await client.actions())?.actions;
    if (!Array.isArray(list) || !list.some((a) => rec(a)?.id === BOARD_READY)) return false;
    return rec(await client.invoke(BOARD_READY, {}))?.on === true;
  } catch { return false; }
}

/** What Canvas is opened with: the event as it is saved. `topics` are the points under What to talk about; without any, the event's notes. */
export const boardParams = (f: MeetingFacts, topics: readonly string[], now: number) => ({
  meeting: {
    v: 1, key: f.key, ...(f.series ? { series: f.series } : {}), title: f.title, start: f.start, end: f.end,
    ...(topics.length || f.agenda ? { agenda: (topics.length ? topics.join("\n") : f.agenda ?? "").slice(0, AGENDA_CHARS) } : {}),
  },
  at: now,
});
