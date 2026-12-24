// "Put it on the shared agenda" as an action (schedule.agenda.add.v1): a task on Board or a blocker in Check-ins becomes one
// point in a team meeting's "What to talk about" (talk.ts), with the person's name on it, and schedule.agenda.undo.v1 takes that
// one point back. The room write needs the open screen, so App.tsx binds the two, like Join; the decisions here are plain functions.
//
// Everyone who can open the meeting sees the point, so it is answered only to Mini's own two apps whose menu says so before the
// press, and to the person; never to another app and never to an assistant working for either (nextMeetings.ts `mayAskNext`).
import { waitForScreen } from "./joinAction";
import { addDays, dayFromKey, expandEvents, type Stored } from "./model";
import { mayAskNext } from "./nextMeetings";
import { BOARD_APP, isTaskId, type Asker } from "./about";
import { AGENDA_MAX, POINT_MAX, cut, isRecord, type Meeting } from "./talk";
import type { TalkRoomView } from "./TalkView";

export const AGENDA_ADD = "schedule.agenda.add.v1";
export const AGENDA_UNDO = "schedule.agenda.undo.v1";

/** What an add came to. `there`: those words are open on that agenda already. Otherwise `message` says why not, in plain words. */
export interface AgendaAnswer { added: boolean; id?: string; there?: true; message?: string }
export interface AgendaUndone { removed: boolean; message?: string }

const NOT_FOR_YOU = "Only you, or the app you are in, can change an agenda.";
const NOTHING = "Say which meeting and what to talk about.";
const NO_AGENDA = "There is no shared agenda here. A team's schedule has one.";
const NO_MEETING = "That meeting is no longer on the schedule.";
const OVER = "That meeting is over.";
const FULL = `That agenda is full. One meeting holds ${AGENDA_MAX} points.`;
const NO_ROLE = "Your role can see the agenda here, but not add to it.";
const ELSEWHERE = "You are in another workspace now, so nothing was changed.";
const NOT_ADDED = "That was not added. Try again.";
const NOT_UNDONE = "Could not take that off the agenda. Try again.";
const CHANGED_SINCE = "That point changed after it was added, so it was left on the agenda.";
const GONE = "That point is no longer on the agenda.";
const OPENING = "Schedule is still opening. Try again in a moment.";

/** One point's words. Longer ones end in "…", as a task's title can be longer than a point. */
const words = (text: unknown): string => (typeof text === "string" ? cut(text, POINT_MAX) : "");
const KEY = /^(.{1,200}?)(?:@(\d{4}-\d{2}-\d{2}))?$/;

/** The time of the event a key names (nextMeetings.ts), while it is there and not over; or why not. */
function meetingOf(stored: readonly Stored[], key: string, now: number): Meeting | string {
  const [, id = "", day] = KEY.exec(key) ?? [];
  // An Only me event is nobody else's, so it has no shared agenda.
  if (id.startsWith("me:")) return NO_AGENDA;
  const s = stored.find((e) => !e.private && e.id === id), from = day ? dayFromKey(day) : s?.value.start;
  if (!s || from === null || from === undefined) return NO_MEETING;
  const o = expandEvents([s], { start: from, end: addDays(from, 1) }).find((x) => (day ? x.day === day : !x.repeating));
  if (!o) return NO_MEETING;
  return o.value.end <= now ? OVER : { event: s.id, day: o.day, start: o.value.start, end: o.value.end };
}

/** What the open schedule gives: the agenda's room, the events, and where the page is. */
export interface AgendaScreen { talk: Pick<TalkRoomView, "state" | "readOnly" | "offer" | "takeBack">; reading: boolean; stored: readonly Stored[]; workspace: string | undefined; now: number }

/** Why nothing can be written here, or null. */
function refused(input: Record<string, unknown>, { talk, workspace }: AgendaScreen, otherwise: string): string | null {
  if (typeof input.expectedWorkspace === "string" && input.expectedWorkspace !== workspace) return ELSEWHERE;
  return talk.state === "off" ? NO_AGENDA : talk.state === "failed" ? otherwise : talk.readOnly ? NO_ROLE : null;
}

/** Adds the words to the meeting's agenda, once. Null while the screen is still reading. `app` is who the host says is asking. */
export async function offerAsked(input: unknown, app: string | null, s: AgendaScreen): Promise<AgendaAnswer | null> {
  if (!isRecord(input) || typeof input.key !== "string" || !words(input.text)) return { added: false, message: NOTHING };
  if (s.reading || s.talk.state === "opening") return null;
  const no = refused(input, s, NOT_ADDED), meeting = no ?? meetingOf(s.stored, input.key, s.now);
  if (typeof meeting === "string") return { added: false, message: meeting };
  // Only Board says that a point is about one of its tasks.
  const r = await s.talk.offer(meeting, words(input.text), app === BOARD_APP && isTaskId(input.task) ? input.task : undefined);
  return r === "full" ? { added: false, message: FULL } : r === "there" ? { added: false, there: true } : { added: true, id: r.id };
}

/** Takes that point back, only while it reads as it was added: with other words, a tick or an outcome it stays. */
export async function unofferAsked(input: unknown, s: AgendaScreen): Promise<AgendaUndone | null> {
  if (!isRecord(input) || typeof input.id !== "string" || !words(input.text)) return { removed: false, message: GONE };
  if (s.reading || s.talk.state === "opening") return null;
  const no = refused(input, s, NOT_UNDONE);
  if (no) return { removed: false, message: no };
  const r = await s.talk.takeBack(input.id, words(input.text));
  return r === "removed" ? { removed: true } : { removed: false, message: r === "gone" ? GONE : CHANGED_SINCE };
}

// ------------------------------------------------------------------ the screen

export interface Agenda { add: (input: unknown, app: string | null) => Promise<AgendaAnswer | null>; undo: (input: unknown) => Promise<AgendaUndone | null> }
let bound: Agenda | null = null;
/** What App binds while an open schedule is on screen; each answers null while it is not ready. */
export const bindAgenda = (agenda: Agenda | null): void => { bound = agenda; };

const appOf = (actor: Asker | undefined): string | null => (actor?.kind === "app" ? actor.appId ?? null : null);
/** The shared schedule and the agenda beside it are both read from the team first, which takes longer than this person's own. */
const WAIT_MS = 10_000;

/** Answers the action once the screen is ready. It never throws, and a failure is one plain sentence. */
export async function runAgendaAdd(input: unknown, actor: Asker | undefined, task?: string, waitMs = WAIT_MS, pollMs = 50): Promise<AgendaAnswer> {
  if (!mayAskNext(actor, task)) return { added: false, message: NOT_FOR_YOU };
  const waited = await waitForScreen(() => (bound ? bound.add(input, appOf(actor)) : Promise.resolve(null)), waitMs, pollMs);
  return "answer" in waited ? waited.answer : { added: false, message: "failed" in waited ? NOT_ADDED : OPENING };
}
export async function runAgendaUndo(input: unknown, actor: Asker | undefined, task?: string, waitMs = WAIT_MS, pollMs = 50): Promise<AgendaUndone> {
  if (!mayAskNext(actor, task)) return { removed: false, message: NOT_FOR_YOU };
  const waited = await waitForScreen(() => (bound ? bound.undo(input) : Promise.resolve(null)), waitMs, pollMs);
  return "answer" in waited ? waited.answer : { removed: false, message: "failed" in waited ? NOT_UNDONE : OPENING };
}
