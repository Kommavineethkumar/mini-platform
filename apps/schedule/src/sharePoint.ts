// A point put on a team event's shared list, What to talk about, from beside it: from Board's and Check-ins' "Bring up in a
// meeting…" (schedule.meeting.point.add.v1) and from "Open with Asha and Ben" in the event itself (OpenWithLine.tsx). Pure:
// useSharePoint.ts gives it the room, and TalkView.tsx shows the list. The person's own notes stay the way everybody starts with;
// this one is written only on a press that said who sees it.
//
// What it can do is narrow on purpose: one line in the person's own name, on one time of one shared event that is not over, and
// taking exactly that line back while nobody has done anything with it. Nothing on the list is read out: the answer is the line's
// own id. The list keeps words and no links, so the way back to a task stays with whoever added it.
import { waitForScreen } from "./joinAction";
import { occurrenceOn } from "./meetingNotes";
import { dayFromKey, dayKey, type Person, type ScheduleEvent } from "./model";
import { mayAskNext } from "./nextMeetings";
import { AGENDA_MAX, POINT_MAX, addOps, cut, isRecord, pointId, readTalk, removeOps, tickId, type Point, type TalkEntry, type TalkOp } from "./talk";

export const POINT_ADD = "schedule.meeting.point.add.v1", POINT_UNDO = "schedule.meeting.point.undo.v1";

/** `added: false` with an `id`: the same words are on the list already. Without one, `message` says why nothing was added. */
export interface PointAdded { added: boolean; id?: string; /** What taking it back goes by. */ version?: number; /** It is kept here, and goes out once this computer is online. */ waits?: true; message?: string }
export interface PointTaken { removed: boolean; message?: string }

const NOT_YOURS = "Only Board, Check-ins and you can add to a meeting's shared list.";
const NOT_READ = "Say which meeting, and what to talk about.";
const ELSEWHERE = "You are in another workspace now, so nothing was changed.";
const NOT_SHARED = "That event has no list that others see, so nothing was added.";
const MOVED = "That meeting was moved or deleted, so nothing was added. Choose it again.";
const OVER = "That meeting is over, so nothing was added. Choose a later one.";
const VIEWER = "Your role can see this list, but not add to it.";
const FULL = "That list is full, so nothing was added. Remove a point there first.";
const BUSY = "That is being added already.";
const OPENING = "Schedule is still opening. Try again in a moment.";
const FAILED = "That was not added. Try again.", NOT_TAKEN = "Could not take that off the list. Open the meeting in Schedule instead.";
const OFFLINE = "You are offline. It is kept here and goes on the list when you are back online.";
const GONE = "That is not on the list any more.", SINCE = "Somebody did something with it since, so it stays on the list.";

/** The part of the room of what to talk about that is used, only while the page is still where it belongs (TalkView.tsx `kept.at`). */
export interface PointRoom { mine: { readonly readOnly: boolean; entries: () => readonly TalkEntry[]; get: (id: string) => TalkEntry | undefined; batch: (ops: TalkOp[]) => Promise<void> }; self: Person; events: ReadonlyMap<string, ScheduleEvent> }
export interface PointDeps { at: () => PointRoom; now: number; newKey: () => string; /** Why a write failed, in words. */ problem: (e: unknown) => string }

interface Asked { event: string; day: string; start: number; text: string }
/** The meeting as `schedule.meetings.next.v1` names it, and the words, on one line and cut to what a point holds. */
function readAsked(input: unknown): Asked | null {
  const { key, series, start, text } = isRecord(input) ? input : {} as Record<string, unknown>;
  if (typeof key !== "string" || key.length > 300 || typeof start !== "number" || !Number.isSafeInteger(start) || typeof text !== "string") return null;
  const words = cut(text.slice(0, 4 * POINT_MAX), POINT_MAX);
  if (!words) return null;
  if (series === undefined) return { event: key, day: dayKey(start), start, text: words };
  const day = typeof series === "string" && series && key.startsWith(`${series}@`) ? key.slice(series.length + 1) : "";
  return dayFromKey(day) === null ? null : { event: series as string, day, start, text: words };
}

const same = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
/** Lines on their way: two presses that arrive together add one. */
const writing = new Set<string>();

/** Puts one line on the shared list of one time of an event. It never throws. */
export async function addPoint(input: unknown, d: PointDeps): Promise<PointAdded> {
  const no = (message: string): PointAdded => ({ added: false, message });
  const a = readAsked(input);
  if (!a) return no(NOT_READ);
  const mark = `${a.event}@${a.day} ${a.text}`;
  let began = false;
  try {
    const { mine, self, events } = d.at(), event = events.get(a.event);
    if (a.event.startsWith("me:")) return no(NOT_SHARED);
    // Exactly the time that was chosen: moved since, it is asked again rather than guessed.
    const on = event && occurrenceOn(event, a.day);
    if (!event || !on || on.start !== a.start) return no(MOVED);
    if (on.end <= d.now) return no(OVER);
    if (mine.readOnly) return no(VIEWER);
    const points = readTalk(mine.entries(), events).of(a.event, a.day), had = points.find((p) => !p.done && same(p.text, a.text));
    if (had) return { added: false, id: had.id };
    if (points.length >= AGENDA_MAX) return no(FULL);
    if (writing.has(mark)) return no(BUSY);
    writing.add(mark);
    began = true;
    const id = d.newKey();
    await mine.batch(addOps([a.text], { place: { event: a.event, start: on.start, of: event.start }, points, me: self, now: d.now, newKey: () => id }));
    const kept = mine.get(pointId(id, self.id));
    return { added: true, id: pointId(id, self.id), ...(!kept || kept.pending ? { waits: true as const, message: OFFLINE } : { version: kept.seq }) };
  } catch (e) { return no(d.problem(e) || FAILED); }
  finally { if (began) writing.delete(mark); }
}

/** Takes that line off again: the person's own, as it was added, and only while nobody ticked it off. It never throws. */
export async function takePoint(input: unknown, d: Pick<PointDeps, "at" | "problem">): Promise<PointTaken> {
  const { id, version } = isRecord(input) ? input : {} as Record<string, unknown>;
  const no = (message: string): PointTaken => ({ removed: false, message });
  try {
    const { mine, self } = d.at(), entry = typeof id === "string" ? mine.get(id) : undefined;
    if (!entry || entry.by !== self.id || typeof (entry.value as Point | null)?.text !== "string" || entry.id !== pointId(entry.id.split("~")[1] ?? "", self.id)) return no(GONE);
    if ((version !== undefined && entry.seq !== version) || mine.get(tickId(entry.id))) return no(SINCE);
    await mine.batch(removeOps(entry.id, (x) => mine.get(x) !== undefined));
    return { removed: true };
  } catch (e) { return no(d.problem(e) || NOT_TAKEN); }
}

// ------------------------------------------------------------------ as an action

/** What the open screen answers with; null while it is not ready. */
export interface Sharer { add: (input: unknown) => Promise<PointAdded> | null; undo: (input: unknown) => Promise<PointTaken> | null; workspace: () => string | undefined }
let bound: Sharer | null = null;
export const bindSharer = (s: Sharer | null): void => { bound = s; };

/** A list beside the schedule opens after it, so this waits longer than one write to the schedule itself does. */
const WAIT_MS = 10_000;
async function run<A>(input: unknown, actor: { kind: string; appId?: string | undefined } | undefined, task: string | undefined, ask: (s: Sharer) => Promise<A> | null, no: (message: string) => A, failed: string, waitMs: number): Promise<A> {
  if (!mayAskNext(actor, task)) return no(NOT_YOURS);
  const waited = await waitForScreen<A>(async () => {
    const s = bound, expected = isRecord(input) ? input.expectedWorkspace : undefined;
    if (!s) return null;
    return expected !== undefined && expected !== s.workspace() ? no(ELSEWHERE) : ask(s);
  }, waitMs);
  return "answer" in waited ? waited.answer : no("failed" in waited ? failed : OPENING);
}
type Actor = Parameters<typeof run>[1];
/** Answers the two actions. Who asks is what the host says, never what the input says. */
export const runAddPoint = (input: unknown, actor: Actor, task?: string, waitMs = WAIT_MS): Promise<PointAdded> =>
  run<PointAdded>(input, actor, task, (s) => s.add(input), (message) => ({ added: false, message }), FAILED, waitMs);
export const runTakePoint = (input: unknown, actor: Actor, task?: string, waitMs = WAIT_MS): Promise<PointTaken> =>
  run<PointTaken>(input, actor, task, (s) => s.undo(input), (message) => ({ removed: false, message }), NOT_TAKEN, waitMs);
export { NOT_SHARED as POINT_NOT_SHARED };
