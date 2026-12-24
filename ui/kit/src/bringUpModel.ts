// "Bring up in a meeting…": what the list asks Schedule, how it reads the answer, what it hands to Notes, and the words around
// it. Pure; bringUp.tsx draws it. One place for Board and Check-ins, so both ask, say and undo the same way.
//
// Schedule says which meetings come next (`schedule.meetings.next.v1`, answered to those two apps and to the person). Notes
// keeps the line (`notes.meeting.add.v1`): on the meeting's "To bring up" list, in the person's own notes on this device.

export const NEXT_MEETINGS = "schedule.meetings.next.v1";
export const BRING_UP = "notes.meeting.add.v1";
export const BRING_UP_UNDO = "notes.meeting.undo.v1";

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

/** Whether Schedule and Notes are here and can do it, from the host's list of actions. */
export function canBringUp(listing: unknown): boolean {
  const { actions } = rec(listing);
  if (!Array.isArray(actions)) return false;
  const here = new Set(actions.map((a) => rec(a).id));
  return [NEXT_MEETINGS, BRING_UP, BRING_UP_UNDO].every((id) => here.has(id));
}

export interface ComingMeeting { key: string; series?: string; title: string; start: number; end: number; others: boolean }

/** How many meetings are offered. */
const MOST = 5;
const isKey = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 300;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && Math.abs(x) < 8.64e15;

/** The meetings in Schedule's answer that are not over, in its order; null when it is not an answer. */
export function readComing(out: unknown, now: number): ComingMeeting[] | null {
  const { meetings } = rec(out);
  if (!Array.isArray(meetings)) return null;
  return meetings.flatMap((m): ComingMeeting[] => {
    const { key, series, title, start, end, others } = rec(m);
    if (!isKey(key) || (series !== undefined && !isKey(series)) || !isTime(start) || !isTime(end) || end <= Math.max(start, now)) return [];
    const words = typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    return [{ key, ...(series !== undefined ? { series } : {}), title: words || "An event", start, end, others: others === true }];
  }).slice(0, MOST);
}

/** What is brought up: the words, and where they are from, so that the line can say it and be found again. */
export interface BringUpThing { text: string; from: { app: string; label: string; params?: Record<string, string> } }

/** Exactly what is sent to Notes. */
export const bringUpInput = (m: ComingMeeting, t: BringUpThing, workspace: string | undefined) => ({
  key: m.key, ...(m.series !== undefined ? { series: m.series } : {}), title: m.title, start: m.start, end: m.end, text: t.text, from: t.from,
  ...(workspace !== undefined ? { expectedWorkspace: workspace } : {}),
});

const dayStart = (ts: number): number => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** "now", "today 3:00 PM", "tomorrow 9:00 AM", "Fri 2:00 PM", or "Fri, Jan 9, 2:00 PM" a week or more away. */
export function whenSaid(m: Pick<ComingMeeting, "start">, now: number, locale?: string): string {
  if (m.start <= now) return "now";
  const time = new Date(m.start).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }).replace(/[\u2009\u202f\u00a0]/g, " ");
  const away = Math.round((dayStart(m.start) - dayStart(now)) / 86_400_000);
  if (away === 0) return `today ${time}`;
  if (away === 1) return `tomorrow ${time}`;
  const day = new Date(m.start).toLocaleDateString(locale, away < 7 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" });
  return away < 7 ? `${day} ${time}` : `${day}, ${time}`;
}
/** "Design review, today 3:00 PM". */
export const meetingSaid = (m: ComingMeeting, now: number, locale?: string): string => `${m.title}, ${whenSaid(m, now, locale)}`;

export const ONLY_YOU = "It goes in your own notes for the meeting. Only you see it.";
const REFUSED = new Set(["request_denied", "denied_by_rule", "capability_not_granted", "forbidden"]);
export const NOT_ALLOWED = "Your settings do not let this app add to your notes.";

/** What a press came to: what Mini answered (`invoke`), as one sentence and, when a line was added, what Undo takes back. */
export type BroughtUp = { said: string; undo?: string } | { failed: string };
export function readBroughtUp(answer: unknown, meeting: string): BroughtUp {
  const { status, output, error } = rec(answer);
  if (status === "pending") return { said: "It waits for your approval in Mini." };
  const { id, added } = rec(output);
  if (status === "ok" && typeof id === "string") return added === false ? { said: `Already on the list for ${meeting}` } : { said: `Added to ${meeting}`, undo: id };
  return { failed: failureSaid(error, "That was not added. Try again.") };
}
/** Why something did not work, in the other app's own sentence when it gave one. */
export function failureSaid(error: unknown, otherwise: string): string {
  const { code, message } = rec(error);
  if (REFUSED.has(String(code))) return NOT_ALLOWED;
  return typeof message === "string" && message.trim() && message.length <= 200 ? message.trim() : otherwise;
}
/** What Undo came to. */
export function readTakenBack(answer: unknown): string {
  const { status, output, error } = rec(answer), { removed, message } = rec(output);
  if (status === "ok" && removed === true) return "Taken off the list";
  if (status === "ok" && typeof message === "string" && message.trim()) return message.trim().slice(0, 200);
  return failureSaid(error, "Could not undo that. Open the notes of the meeting instead.");
}
