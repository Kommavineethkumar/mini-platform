// "Add an event" as an action (schedule.event.create.v1): what a sentence from Chat becomes, where it is written, and how a
// press that arrives before the screen is ready is answered. The room write needs the open screen (its collab room keeps
// the sequence numbers and the sync right), so App.tsx binds the creator, like Join; the decisions here are plain functions.
//
// What it can do is narrow on purpose: one Only me event, no people, no repeat but that of a template of the person's own
// (`template`, templateAsk.ts), no live session. Moving one or taking it off is
// askedChange.ts. `until` makes it whole days (a trip), and `from` says which thing in another app it is there for: the same way
// back an event keeps when that app sent it (origin.ts), so whoever changes that thing finds its event again (originEvents.ts).
//
// An app that sets time aside for a task of its own (Board's "Plan time") also says which one (`about`, model.ts), and may take
// that one event back with schedule.event.undo.v1, only while it is exactly as it was added. The person who had an event added here
// (from Mini's bar, from their phone) may take it back the same way: the answer tells them how.
import { LIMITS, MINUTE, DAY_MINUTES, atMinute, dayFromKey, dayKey, daysBetween, eventProblem, isAbout, type EventAbout, type Person, type ScheduleEvent } from "./model";
import { TIMES_MAX, cleanTimes, type Own } from "./ownRemind";
import { localStamp } from "./agentEvents";
import { waitForScreen } from "./joinAction";
import { appId, readOrigin, type Origin } from "./origin";
import { planTarget } from "./river";
import { clean } from "./reminders";
import { cleanWhere } from "./where";
import { TypedLine, eventFromLine } from "./typedAsk";
import { projectIn, type Asker } from "./about";
import { TemplateAsk, filledAsk, fromTemplate } from "./templateAsk";
import { CollabConflictError, type CollabRoom } from "@mini/sdk";
import { undoIs, undoOffered } from "./whoseUndo";
import { idsFor } from "./weekdays";
import { isWholeDays, lastDayOf, wholeSpan } from "./wholeDays";

export const CREATE_ACTION = "schedule.event.create.v1";
export const UNDO_ACTION = "schedule.event.undo.v1";

/** The answer Chat gets. `created: false` always has a `message` in plain words; nothing in it is an error text, a path or the input. */
export interface CreateAnswer {
  created: boolean;
  id?: string;
  title?: string;
  start?: string;
  end?: string;
  /** For whole days: the last of them, `YYYY-MM-DD`. */
  until?: string;
  where?: "Only me";
  /** "off" when no card will appear before the event, because the reminders setting is off. */
  reminders?: "off";
  /** Only for an event with `about`: what schedule.event.undo.v1 needs to tell that it is still as it was added. */
  version?: number;
  /** For the person who asked: how to take it back (docs/CONTRACT.md "Undo from the bar"). */
  undo?: { action: string; input: { id: string; version: number }; title: string };
  message?: string;
}

const DEFAULT_MINUTES = 30;
const YEAR_MS = 366 * 24 * 60 * MINUTE;
const NOTHING = "Say what to add: a title, a day and a time.";
const NO_ROOM = "Your Only me events are not available right now, so nothing was added.";
const NO_ROOM_UNDO = "Your Only me events are not available right now, so nothing was changed.";
const QUEUED = "It will finish saving when Mini is back online.";
const REMINDERS_OFF = "Turn on Remind me before my events in Schedule's settings to get a card.";

export const NOT_FROM = "Say which app the event is for, what the thing is called there, and the view and ids that open it.";

/** The thing in another app an ask says the event is for: undefined when it says nothing, null when it cannot be used. */
export function askedFrom(input: Record<string, unknown>): Origin | null | undefined {
  if (input.from === undefined || input.from === null) return undefined;
  if (!isRecord(input.from)) return null;
  const { app, title, view, params } = input.from, from = readOrigin({ app, title, back: { view, params } });
  // Without ids to open it with, nothing could find the event again.
  return from?.back && Object.keys(from.back.params).length ? from : null;
}

/** An app says so of its own things alone. The person, and an assistant at work for them, may name any. */
export function fromRefused(input: unknown, actor: Asker | undefined): string | null {
  const from = isRecord(input) && isRecord(input.from) ? appId(input.from.app) : null;
  return from && actor?.kind === "app" && actor.appId !== from ? "An app can only say that an event is for its own things." : null;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Notes keep their line breaks; control and direction-changing characters are out. */
export const cleanNotes = (s: string): string => s.replace(/[^\P{Cc}\n\t]|[\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, " ").trim();

const NOT_ABOUT = "Only an app can say which of its own tasks an event is for.";

/**
 * What an ask says the event is for: undefined when it says nothing, null when it cannot be used. The title is cut to what an
 * event's title holds.
 */
function askedAbout(input: Record<string, unknown>): EventAbout | null | undefined {
  if (input.about === undefined || input.about === null) return undefined;
  if (!isRecord(input.about)) return null;
  const about = { app: input.about.app, task: input.about.task, title: clean(input.about.title, LIMITS.title), ...projectIn(input.about.project) };
  return isAbout(about) ? about : null;
}

/** Why this caller may not say what the event is for, or null. `actor` is who the host says is asking: an app speaks for itself only. */
export function aboutRefused(input: unknown, actor: Asker | undefined): string | null {
  const about = isRecord(input) ? askedAbout(input) : undefined;
  if (about === undefined) return null;
  return about && actor?.kind === "app" && actor.appId === about.app ? null : NOT_ABOUT;
}

const NOT_A_DAY = "That day is not a real day. Give it as YYYY-MM-DD.";
const YEAR = "Pick a day within the next year.", PASSED = "That time has already passed.";
type When = Pick<ScheduleEvent, "start" | "end">;

/** A day as an ask gives it, or one plain sentence for why not. */
function dayOf(v: unknown): { day: number } | { message: string } {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { message: "Give the day as YYYY-MM-DD, for example 2026-03-14." };
  const day = dayFromKey(v);
  return day === null ? { message: NOT_A_DAY } : { day };
}

/** Whole days, from `date` to `until`, both of them on it. Ones that are on now can still be written down. */
export function daysAsked(date: unknown, until: unknown, now: number): When | { message: string } {
  const first = dayOf(date), last = dayOf(until);
  if ("message" in first) return first;
  if ("message" in last) return last;
  if (last.day < first.day) return { message: "The last day is before the first day. Give the first day, then the last." };
  if (daysBetween(first.day, last.day) >= LIMITS.maxDays) return { message: `An event lasts at most ${LIMITS.maxDays} days. For a longer time, add the rest as an event of its own.` };
  const span = wholeSpan(first.day, last.day);
  return span.end <= now ? { message: "Those days have already passed." } : span.start - now > YEAR_MS ? { message: YEAR } : span;
}

/** A start on the clock and a length. */
export function timeAsked(date: unknown, time: unknown, minutes: unknown, now: number): When | { message: string } {
  const at = dayOf(date);
  if ("message" in at) return at;
  const clock = typeof time === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
  if (!clock) return { message: "Give the time as HH:mm on a 24-hour clock, for example 14:30. For whole days, leave it out and give the last day as until." };
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < LIMITS.minMinutes) return { message: `An event lasts at least ${LIMITS.minMinutes} minutes.` };
  if (minutes > DAY_MINUTES) return { message: "An event added from Chat lasts at most a day." };
  const [hour, minute] = [Number(clock[1]), Number(clock[2])];
  const start = atMinute(at.day, hour * 60 + minute);
  // The clock skips an hour when it springs forward: that wall time never happens, and the date would roll to another one.
  const there = new Date(start);
  if (there.getHours() !== hour || there.getMinutes() !== minute) return { message: "That time does not exist that day because the clocks change. Pick another time." };
  if (start < now - (now % MINUTE)) return { message: PASSED };
  if (start - now > YEAR_MS) return { message: YEAR };
  return { start, end: start + minutes * MINUTE };
}

/**
 * The event a request becomes, or one plain sentence for why it cannot. Dates and times are local fields, never instants, so
 * the model cannot get the time zone wrong. Where the form has a sentence for the problem, this uses it.
 */
export function eventFromAsk(input: unknown, now: number, me: Person): { value: ScheduleEvent; remind?: Own } | { message: string } {
  if (!isRecord(input)) return { message: NOTHING };
  const title = typeof input.title === "string" ? clean(input.title, LIMITS.title + 1) : "";
  const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "";
  if (given(input.until) && (given(input.time) || given(input.minutes))) return { message: "Give a time, or the last of its whole days as until, not both." };
  const when = given(input.until) ? daysAsked(input.date, input.until, now) : timeAsked(input.date, input.time, input.minutes ?? DEFAULT_MINUTES, now);
  if ("message" in when) return when;
  const notes = typeof input.notes === "string" ? cleanNotes(input.notes) : input.notes === undefined || input.notes === null ? "" : null;
  if (notes === null) return { message: `Keep the notes under ${LIMITS.notes} characters.` };
  const link = input.link === undefined || input.link === null || input.link === "" ? "" : input.link;
  const where = typeof input.where === "string" ? cleanWhere(input.where) : "";
  const remind = remindAsked(input.remind);
  if (remind === null) return { message: "Say how many minutes before the event to be reminded, like [10] or [1440, 10]: at most 5 times, each at most 4 weeks before. An empty list is no reminder." };
  const about = askedAbout(input), from = askedFrom(input);
  if (about === null) return { message: NOT_ABOUT };
  if (from === null) return { message: NOT_FROM };
  const value: ScheduleEvent = {
    // Time set aside for a task is time to make something, as the River's planned blocks are.
    title, kind: about ? "build" : "meeting", ...when, host: me, attendees: [],
    ...(notes ? { notes } : {}),
    ...(link ? { link: link as string } : {}),
    ...(where ? { where } : {}),
    ...(about ? { about } : {}),
    ...(from ? { from } : {}),
  };
  const problem = eventProblem(value);
  return problem ? { message: problem } : { value, ...(remind ? { remind } : {}) };
}
/** When an ask says to remind the person: undefined when it says nothing, null when it cannot be used. Of a whole day only days count (ownRemind.ts `ownFor`). */
function remindAsked(v: unknown): Own | null | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > TIMES_MAX) return null;
  const times = cleanTimes(v, false);
  return times.length === new Set(v).size ? { times } : null;
}

/** The event of an ask from Chat (fields) or of a line the person typed. */
const askedEvent = (input: unknown, now: number, me: Person): { value: ScheduleEvent; others?: ScheduleEvent[]; remind?: Own } | { message: string } =>
  input instanceof TypedLine ? eventFromLine(input, now, me) : input instanceof TemplateAsk ? eventOfTemplate(input, now, me) : eventFromAsk(input, now, me);
/** What the ask says, and its template for the rest. */
function eventOfTemplate(ask: TemplateAsk, now: number, me: Person): { value: ScheduleEvent; others?: ScheduleEvent[]; remind?: Own } | { message: string } {
  const read = eventFromAsk(filledAsk(ask), now, me);
  if ("message" in read) return read;
  const made = fromTemplate(read.value, ask.template, me);
  return "message" in made || !read.remind ? made : { ...made, remind: read.remind };
}

/** The part of a collab room the write needs, so a test can stand in for it. */
export type AskRoom = Pick<CollabRoom<ScheduleEvent, never>, "entries" | "update"> & Partial<Pick<CollabRoom<ScheduleEvent, never>, "remove">>;

export interface AskDeps {
  me: Person;
  now: number;
  /** The "Remind me before my events" setting. */
  remindersOn: boolean;
  /** What `planTarget` needs to say where an Only me block may be written. */
  plan: Parameters<typeof planTarget>[0];
  /** The room for the Only me events (true) or the schedule itself (false); null when the screen's room is no longer the current one. */
  roomFor(isPrivate: boolean): AskRoom | null;
  /** The workspace is still the one the screen was opened in. */
  inScope(): boolean;
  newId(): string;
  /** Keeps when the person is reminded of what was just added, on this device alone. */
  keepRemind?(ids: string[], own: Own): void;
}

/**
 * Adds the event the request describes, always to the person's own events: the Only me room, or the schedule itself only when
 * it is a personal one. Never a team schedule. The same title, start and end already there is not added twice (a model retry).
 * Throws only when the room refuses the write; `runCreate` turns that into one plain sentence.
 */
export async function createAsked(input: unknown, d: AskDeps): Promise<CreateAnswer> {
  const asked = askedEvent(input, d.now, d.me);
  if ("message" in asked) return { created: false, message: asked.message };
  if (!d.inScope()) return { created: false, message: "This workspace changed. Try again in the current schedule." };
  const where = planTarget(d.plan);
  const room = where ? d.roomFor(where === "private") : null;
  if (!room) return { created: false, message: NO_ROOM };
  const { value, others = [], remind } = asked;
  // An event the person made themselves with the same words is not the time set aside for a task, so it does not stand in for it.
  const same = room.entries().find((e) => e.value.title === value.title && e.value.start === value.start && e.value.end === value.end
    && (!value.about || (e.value.about?.app === value.about.app && e.value.about.task === value.about.task)));
  if (same) return { created: false, id: same.id, message: "That is already on your schedule." };
  if (others.some((o) => room.entries().some((e) => e.value.title === o.title && e.value.start === o.start && e.value.end === o.end))) return { created: false, message: "One of those days is already on your schedule. Add the other days to it there." };
  // Two asks that arrive together (a retry while the first is still being saved) have not reached `entries` yet: keep a key for each write in progress.
  const key = `${value.title}\u0000${value.start}\u0000${value.end}\u0000${value.about?.task ?? ""}`;
  if (writing.has(key)) return { created: false, message: "That is already on your schedule." };
  writing.add(key);
  try {
    return await write(room, value, others, d, remind);
  } finally {
    writing.delete(key);
  }
}

const writing = new Set<string>();

/** The last event written here, for the notice that says so. An undo removes only the version this wrote. */
interface Added { id: string; value: ScheduleEvent; /** Its other weekdays, when it is on several. */ others: ScheduleEvent[]; version?: number; takeBack: () => Promise<void> }
let last: Added | null = null;
/** The one the typed line's notice is about. Events other apps add are never taken back by that Undo. */
let typed: Added | null = null;

async function write(room: AskRoom, value: ScheduleEvent, others: ScheduleEvent[], d: AskDeps, remind?: Own): Promise<CreateAnswer> {
  const id = d.newId();
  const saved = await room.update(id, value, { ifSeq: 0 });
  const rows = [{ id, seq: saved.seq }];
  const remove = async () => { for (const r of rows) await room.remove?.(r.id, { ifSeq: r.seq }); };
  if (others.length) {
    const ids = idsFor(id, [value, ...others], (x) => room.entries().some((e) => e.id === x));
    try {
      for (const [i, other] of others.entries()) {
        const at = ids[i + 1] ?? d.newId();
        rows.push({ id: at, seq: (await room.update(at, other, { ifSeq: 0 })).seq });
      }
    } catch (e) {
      // All of its days or none: a class on half of them would look as if it had been added.
      await remove().catch(() => undefined);
      throw e;
    }
  }
  if (remind) d.keepRemind?.(rows.map((r) => r.id), remind);
  // Only this window's own Undo knows of the other days, so an event on several has no version for anyone else to take back by.
  last = { id, value, others, ...(saved.pending || others.length ? {} : { version: saved.seq }), takeBack: async () => {
    const now = new Map(room.entries().map((e) => [e.id, e.seq]));
    if (others.length && rows.some((r) => now.get(r.id) !== r.seq)) throw new Error("changed since");
    await remove();
  } };
  const said = [saved.pending ? QUEUED : "", d.remindersOn ? "" : REMINDERS_OFF].filter(Boolean);
  return {
    created: true, id, title: value.title, start: localStamp(value.start), end: localStamp(value.end), ...(isWholeDays(value) ? { until: dayKey(lastDayOf(value)) } : {}), where: "Only me",
    ...(value.about && !saved.pending ? { version: saved.seq } : {}),
    ...(d.remindersOn ? {} : { reminders: "off" as const }),
    ...(said.length ? { message: `Added. ${said.join(" ")}` } : {}),
  };
}

// ------------------------------------------------------------------ taking it back

/** Whether it is the person asking: not an app, and not an assistant at work for them. */
export const isPerson = (actor: Asker | undefined, task?: string): boolean => actor?.kind === "user" && !task;

/** The answer with what the person needs to take the event back: how to, or for a typed line, whose notice has its own Undo, only the version. */
export function withWayBack(answer: CreateAnswer, typed = false): CreateAnswer {
  if (!answer.created || !last || last.id !== answer.id || last.version === undefined) return answer;
  return { ...answer, version: last.version, ...(typed ? {} : { undo: { action: UNDO_ACTION, input: { id: last.id, version: last.version }, title: "Take it off your schedule" } }) };
}

/** The event an answer says was added, while it is the last one and its write is through. */
export const addedNow = (answer: CreateAnswer): { id: string; version: number; value: ScheduleEvent } | null =>
  answer.created && last && last.id === answer.id && last.version !== undefined ? { id: last.id, version: last.version, value: last.value } : null;

/** `leftCount`, `text`: of a day plan, what was changed since and stayed. `undo`: how to make the change again. */
export interface UndoAnswer { removed: boolean; message?: string; leftCount?: number; text?: string; undo?: { action: string; input: Record<string, unknown>; title: string } }
/** The part of a collab room it needs. */
export type UndoRoom = Pick<CollabRoom<ScheduleEvent, never>, "entries" | "remove">;

const GONE = "That event is no longer on your schedule.";
const CHANGED_SINCE = "That event changed after it was added, so it was left on your schedule.";
const NOT_UNDONE = "Could not take that event off your schedule. Try again.";

/**
 * Takes back the event an app added for one of its own tasks, only while it is as it was added (`version`). `app` is who the
 * host says is asking, null for the person, who takes back one that is for nobody's task. An event of any other kind reads as not
 * there, so nothing is said about it.
 */
export async function undoAsked(input: unknown, app: string | null, room: UndoRoom | null): Promise<UndoAnswer> {
  if (!room) return { removed: false, message: NO_ROOM_UNDO };
  const { id, version } = isRecord(input) ? input : { id: undefined, version: undefined };
  const entry = room.entries().find((e) => e.id === id && (e.value.about?.app ?? null) === app);
  if (!entry) return { removed: false, message: GONE };
  if (entry.seq !== version || entry.pending) return { removed: false, message: CHANGED_SINCE };
  try { await room.remove(entry.id, { ifSeq: entry.seq }); }
  catch (e) { return { removed: false, message: e instanceof CollabConflictError ? CHANGED_SINCE : NOT_UNDONE }; }
  return { removed: true };
}

/** `app`: undefined for an assistant, who takes back what an ask added, changed or took off (askedChange.ts) and nothing else. */
export type Undoer = (input: unknown, app: string | null | undefined) => Promise<UndoAnswer | null>;
export const NOT_YOURS = "Only you, or the app that added an event, can take it back.";
let undoer: Undoer | null = null;
export const bindUndoer = (fn: Undoer | null): void => { undoer = fn; };

/** Answers the action, waiting for the screen like `runCreate`. An app asks about its own events, the person about those added for
 *  them, and an assistant only about a change it was just told how to take back. */
export async function runUndo(input: unknown, actor: Asker | undefined, waitMs = 4000, pollMs = 50, task?: string): Promise<UndoAnswer> {
  const app = isPerson(actor, task) ? null : actor?.kind === "app" && !task ? actor.appId ?? "" : undefined;
  const waited = await waitForScreen(() => (undoer ? undoer(input, app) : Promise.resolve(null)), waitMs, pollMs);
  if ("answer" in waited) return waited.answer;
  return { removed: false, message: "failed" in waited ? NOT_UNDONE : "Schedule is still opening. Try again in a moment." };
}

/** What App binds while an open schedule is on screen: null means it is not ready (still opening, or no schedule in scope). */
export type Creator = (input: unknown) => Promise<CreateAnswer | null>;

let bound: Creator | null = null;
export const bindCreator = (fn: Creator | null): void => { bound = fn; };

/** Stands in for the person while a request is only being checked; nothing is written with it. */
const CHECKING: Person = { id: "me", name: "You" };

/**
 * Answers the action. A request that can never work is refused at once, without waiting; otherwise it waits up to `waitMs`
 * for the screen to be ready (a request right after Mini opens Schedule can come first). It never throws: a failure is one
 * plain sentence, not the error text, and never has the title in it.
 */
export async function runCreate(input: unknown, waitMs = 4000, pollMs = 50): Promise<CreateAnswer> {
  const early = askedEvent(input, Date.now(), CHECKING);
  if ("message" in early) return { created: false, message: early.message };
  const waited = await waitForScreen(() => (bound ? bound(input) : Promise.resolve(null)), waitMs, pollMs);
  if ("answer" in waited) return waited.answer;
  return { created: false, message: "failed" in waited ? "Could not add that event. Try again." : "Schedule is still opening. Try again in a moment." };
}

/** What the person hears about a typed line; `undo` offers to take it back. */
export type Say = (text: string, undo?: boolean) => void;

/**
 * Answers a line typed in the Up next widget. An event that was added is said here, with its day and time, because the widget
 * shows nothing of the answer; a line that could not become one is thrown as its plain sentence, so the widget says that and
 * keeps the words in the box.
 */
export async function addTyped(line: TypedLine, words: (e: ScheduleEvent, others: ScheduleEvent[]) => string, say: Say, waitMs?: number, pollMs?: number): Promise<CreateAnswer> {
  const answer = await runCreate(line, waitMs, pollMs);
  if (!answer.created) throw Object.assign(new Error(answer.message ?? "Could not add that event. Try again."), { code: "invalid_input" });
  if (last && last.id === answer.id) { typed = last; undoOffered("typed"); say(words(last.value, last.others), true); }
  return answer;
}

/** The Undo of the last typed event. Once: a second press finds nothing to take back. */
export async function takeBackTyped(say: Say): Promise<void> {
  if (!undoIs("typed")) return;
  const it = typed;
  typed = null;
  if (!it) return;
  try { await it.takeBack(); say("Taken off your schedule"); }
  catch { say("That event was changed since, so it was left on your schedule."); }
}
