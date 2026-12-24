// "Bring up in a meeting…": what the list asks Schedule, how it reads the answer, what it hands to Notes, and the words around
// it. Pure; bringUp.tsx draws it. One place for Board and Check-ins, so both ask, say and undo the same way.
//
// Schedule says which meetings come next (`schedule.meetings.next.v1`, answered to those two apps and to the person). Notes
// keeps the line (`notes.meeting.add.v1`): on the meeting's "To bring up" list, in the person's own notes on this device.
//
// The person can put it on the meeting's shared agenda instead (`schedule.agenda.add.v1`), when the meeting is on the team's
// schedule. That is never the first choice the menu offers, and it says who will read which words before the press.

export const NEXT_MEETINGS = "schedule.meetings.next.v1";
export const BRING_UP = "notes.meeting.add.v1";
export const BRING_UP_UNDO = "notes.meeting.undo.v1";
/** The other place for the same words, only when the person chooses it: the agenda of a meeting on the team's schedule. */
export const AGENDA_ADD = "schedule.agenda.add.v1";
export const AGENDA_UNDO = "schedule.agenda.undo.v1";

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

const lists = (listing: unknown, wanted: readonly string[]): boolean => {
  const { actions } = rec(listing);
  if (!Array.isArray(actions)) return false;
  const here = new Set(actions.map((a) => rec(a).id));
  return wanted.every((id) => here.has(id));
};
/** Whether Schedule and Notes are here and can do it, from the host's list of actions. */
export const canBringUp = (listing: unknown): boolean => lists(listing, [NEXT_MEETINGS, BRING_UP, BRING_UP_UNDO]);
/** Whether this Schedule can put it on a shared agenda too. */
export const canShareIt = (listing: unknown): boolean => lists(listing, [AGENDA_ADD, AGENDA_UNDO]);

/** `shared`: it is on the team's schedule, so it has an agenda everyone who can open it sees. */
export interface ComingMeeting { key: string; series?: string; title: string; start: number; end: number; others: boolean; shared?: true }

/** How many meetings are offered. */
const MOST = 5;
const isKey = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 300;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && Math.abs(x) < 8.64e15;

/** The meetings in Schedule's answer that are not over, in its order; null when it is not an answer. */
export function readComing(out: unknown, now: number): ComingMeeting[] | null {
  const { meetings } = rec(out);
  if (!Array.isArray(meetings)) return null;
  return meetings.flatMap((m): ComingMeeting[] => {
    const { key, series, title, start, end, others, shared } = rec(m);
    if (!isKey(key) || (series !== undefined && !isKey(series)) || !isTime(start) || !isTime(end) || end <= Math.max(start, now)) return [];
    const words = typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    return [{ key, ...(series !== undefined ? { series } : {}), title: words || "An event", start, end, others: others === true, ...(shared === true ? { shared: true as const } : {}) }];
  }).slice(0, MOST);
}

/** What is brought up: the words, and where they are from, so that the line can say it and be found again. */
export interface BringUpThing { text: string; from: { app: string; label: string; params?: Record<string, string> } }

/** Exactly what is sent to Notes. */
export const bringUpInput = (m: ComingMeeting, t: BringUpThing, workspace: string | undefined) => ({
  key: m.key, ...(m.series !== undefined ? { series: m.series } : {}), title: m.title, start: m.start, end: m.end, text: t.text, from: t.from,
  ...(workspace !== undefined ? { expectedWorkspace: workspace } : {}),
});

/** Exactly what is sent to Schedule for the shared agenda: the meeting's key, the words, and for Board the task they are of. */
export const agendaInput = (m: ComingMeeting, t: BringUpThing, workspace: string | undefined) => ({
  key: m.key, text: t.text, ...(t.from.params?.task !== undefined ? { task: t.from.params.task } : {}), ...(workspace !== undefined ? { expectedWorkspace: workspace } : {}),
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
/** What the menu says before the words go where others read them. */
export const everyoneSees = (text: string): string => {
  const words = text.replace(/\s+/g, " ").trim();
  return `Everyone who can open the meeting sees “${words.length > 80 ? `${words.slice(0, 79).replace(/[\uD800-\uDBFF]$/, "").trim()}…` : words}” with your name.`;
};
const REFUSED = new Set(["request_denied", "denied_by_rule", "capability_not_granted", "forbidden"]);
export const NOT_ALLOWED = "Your settings do not let this app add to your notes.";
export const NOT_ALLOWED_AGENDA = "Your settings do not let this app add to an agenda.";

/** What a press came to: what Mini answered (`invoke`), as one sentence and, when a line was added, what Undo takes back. */
export type BroughtUp = { said: string; undo?: string } | { failed: string };
export function readBroughtUp(answer: unknown, meeting: string): BroughtUp {
  const { status, output, error } = rec(answer);
  if (status === "pending") return { said: "It waits for your approval in Mini." };
  const { id, added } = rec(output);
  if (status === "ok" && typeof id === "string") return added === false ? { said: `Already on the list for ${meeting}` } : { said: `Added to ${meeting}`, undo: id };
  return { failed: failureSaid(error, "That was not added. Try again.") };
}
/** The same for the shared agenda. Schedule answers why not in its own plain sentence. */
export function readPutOn(answer: unknown, meeting: string): BroughtUp {
  const { status, output, error } = rec(answer);
  if (status === "pending") return { said: "It waits for your approval in Mini." };
  const { id, added, there, message } = rec(output);
  if (status === "ok" && added === true && typeof id === "string") return { said: `On the agenda of ${meeting}`, undo: id };
  if (status === "ok" && there === true) return { said: `Already on the agenda of ${meeting}` };
  return { failed: failureSaid(status === "ok" ? { message } : error, "That was not added. Try again.", NOT_ALLOWED_AGENDA) };
}
/** Why something did not work, in the other app's own sentence when it gave one. */
export function failureSaid(error: unknown, otherwise: string, denied = NOT_ALLOWED): string {
  const { code, message } = rec(error);
  if (REFUSED.has(String(code))) return denied;
  return typeof message === "string" && message.trim() && message.length <= 200 ? message.trim() : otherwise;
}
/** What Undo came to. */
export function readTakenBack(answer: unknown, shared = false): string {
  const { status, output, error } = rec(answer), { removed, message } = rec(output);
  if (status === "ok" && removed === true) return shared ? "Taken off the agenda" : "Taken off the list";
  if (status === "ok" && typeof message === "string" && message.trim()) return message.trim().slice(0, 200);
  return shared ? failureSaid(error, "Could not undo that. Open the meeting in Schedule instead.", NOT_ALLOWED_AGENDA) : failureSaid(error, "Could not undo that. Open the notes of the meeting instead.");
}
