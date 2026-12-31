// Moving an event, or taking it off, as an action (schedule.event.change.v1, schedule.event.remove.v1): what Chat, or an app whose
// thing the event is for, asks once the person's plans change. The room write needs the open screen, so App.tsx binds these like
// the creator (askedEvent.ts); the decisions here are plain functions.
//
// Only the person's own events: Only me ones, with nobody else on them, that do not repeat. An event somebody else would hear of,
// or a series, is changed in Schedule itself, where the person sees whom it touches. An app reaches only events that were made
// from its own things (`from`) or set aside for them (`about`); any other event reads to it as not there.
import { CollabConflictError, type CollabEntry, type CollabRoom } from "@mini/sdk";
import type { Asker } from "./about";
import { localStamp } from "./agentEvents";
import { NOT_FROM, UNDO_ACTION, addedNow, askedFrom, cleanNotes, daysAsked, isPerson, timeAsked, type CreateAnswer, type UndoAnswer } from "./askedEvent";
import type { Written } from "./fitWrites";
import { waitForScreen } from "./joinAction";
import { LIMITS, MINUTE, addDays, dayFromKey, dayKey, eventProblem, type ScheduleEvent } from "./model";
import { readOrigin } from "./origin";
import { clean } from "./reminders";
import { AGENT_APP } from "./useAgentOn";
import { whereOf, withWhere } from "./where";
import { daysOf, isWholeDays, lastDayOf } from "./wholeDays";

export const CHANGE_ACTION = "schedule.event.change.v1", REMOVE_ACTION = "schedule.event.remove.v1";

/** Who asks. `app`: the app that asks for itself, null for the person and for an assistant at work for them, who may change what the
 *  person may. `reads`: they may be told what an event only the person can see is about (agentEvents.ts `mayReadPrivate`). */
export interface Asking { app: string | null; reads: boolean }

/** How to take it back (docs/CONTRACT.md "Undo from the bar"). It names the event and nothing of what is in it. */
type Named = { id: string; version: number };
export interface WayBack { action: string; input: Named & { /** The other events of one day plan. */ also?: Named[]; /** Make the change again after it was put back. */ again?: true }; title: string }
/** `changed: false` always has a `message` in plain words. `title` is left out for whoever may not read it, unless they gave it. */
export interface ChangeAnswer { changed: boolean; id?: string; title?: string; start?: string; end?: string; /** For whole days: the last of them. */ until?: string; undo?: WayBack; message?: string }
export interface RemoveAnswer { removed: boolean; id?: string; undo?: WayBack; message?: string }

export type ChangeRoom = Pick<CollabRoom<ScheduleEvent, never>, "entries" | "update" | "remove">;
type Entry = CollabEntry<ScheduleEvent>;

const GONE = "That event is not among the events only you can see. It may be gone, or be on a schedule others see too.";
const NO_ROOM = "Your Only me events are not available right now, so nothing was changed.";
const SINCE = "That event was changed just now by someone or something else, so it was left as it is. Read it again first.";
const OPENING = "Schedule is still opening. Try again in a moment.";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const given = (v: unknown): boolean => v !== undefined && v !== null;

const itsOwn = (e: ScheduleEvent, app: string): boolean => readOrigin(e.from)?.app === app || e.about?.app === app;

/** The event an ask names, when this caller may change it, or one plain sentence for why not. `app`: the app that asks, null for the person and an assistant. */
function found(input: unknown, app: string | null, room: Pick<ChangeRoom, "entries">): Entry | { message: string } {
  const id = isRecord(input) && typeof input.id === "string" ? input.id.trim().replace(/^me:/, "") : "";
  if (!id) return { message: "Say which event, by its id." };
  const [plain] = id.split("@"), entry = room.entries().find((e) => e.id === plain), e = entry?.value;
  if (!entry || !e || (app !== null && !itsOwn(e, app))) return { message: GONE };
  if ((e.repeat ?? "none") !== "none") return { message: "That event repeats. Change it in Schedule, where you choose which of its days are meant." };
  if (e.attendees.length || e.live) return { message: "Other people are on that event. Change it in Schedule, where you see who will be told." };
  return entry;
}

/** When the event is after the ask. What the ask leaves out stays: the day, the time, how long it is. */
function whenAsked(e: ScheduleEvent, input: Record<string, unknown>, now: number): Pick<ScheduleEvent, "start" | "end"> | { message: string } {
  const { date, until, time, minutes } = input, whole = isWholeDays(e);
  if (![date, until, time, minutes].some(given)) return { start: e.start, end: e.end };
  if (given(until) && (given(time) || given(minutes))) return { message: "Give a time, or the last of its whole days as until, not both." };
  if (given(until) || (whole && !given(time) && !given(minutes))) {
    const first = date ?? dayKey(e.start), day = dayFromKey(String(first));
    // Without a last day it stays as long as it was. An hour that becomes whole days is one day long.
    return daysAsked(first, until ?? (day === null ? first : dayKey(addDays(day, whole ? daysOf(e) - 1 : 0))), now);
  }
  if (whole && !given(time)) return { message: "That event is for whole days. Give the time it starts too." };
  const at = (from: number) => timeAsked(date ?? dayKey(e.start), time ?? localStamp(e.start).slice(11), minutes ?? (whole ? 30 : Math.round((e.end - e.start) / MINUTE)), from), read = at(now);
  if (!("message" in read) || whole || e.start > now || e.end <= now) return read;
  // One that is on now has begun already, and may still go on for longer or end sooner. Its start is not for an ask to move back.
  const own = at(e.start);
  return !("message" in own) && own.start === e.start ? own : read;
}

// ------------------------------------------------------------------ the way back

/** What an ask changed or took off, as it was. `version`: what the change left behind, or for one taken off, `offAt` the version that went.
 *  `added`: an ask put it there, so there is no before, and the way back takes it off again. `from`: the version it had before.
 *  Putting an event back writes a new version, so `from` and `to` follow it: a change made before that one still knows what it left.
 *  `undone`: it was put back, and `after` is what that replaced, so the change can be made again. */
export interface Before { id: string; version: number; value: ScheduleEvent; gone?: true; added?: true; from?: number; to?: number; undone?: true; after?: ScheduleEvent }
/** What names a taking off: after the version that went, and never the same as the change that left that version. */
const offAt = (seq: number): number => seq + 0.5;
/** Kept on this device, the last few, so that a way back holds an id and never an event's words. */
export interface BeforeStore { read(): Promise<Before[]>; write(all: Before[]): Promise<unknown> }
export const BEFORE_KEY = "schedule.asked.before.v1", BEFORE_MAX = 60;
export const readBefore = (v: unknown): Before[] => (Array.isArray(v) ? v : []).filter((b): b is Before =>
  isRecord(b) && typeof b.id === "string" && typeof b.version === "number" && eventProblem(b.value) === null).slice(-BEFORE_MAX);

export const beforeStore = (kv: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }): BeforeStore =>
  ({ read: async () => readBefore(await kv.get(BEFORE_KEY)), write: (all) => kv.set(BEFORE_KEY, all) });

/** Keeps how it was. When that fails there is no way back to offer, and the change stands. */
async function wayBack(store: BeforeStore, before: Before, title: string, ...also: Before[]): Promise<{ undo?: WayBack }> {
  const all = [before, ...also], named = ({ id, version }: Before) => ({ id, version });
  try { await store.write([...(await store.read()).filter((b) => !all.some((x) => b.id === x.id && b.version === x.version)), ...all].slice(-BEFORE_MAX)); }
  catch { return {}; }
  return { undo: { action: UNDO_ACTION, input: { ...named(before), ...(also.length ? { also: also.map(named) } : {}) }, title } };
}

/** The same for a whole day plan: each block goes back that is still as the plan left it. */
export async function planWayBack(written: readonly Written[], store: BeforeStore): Promise<{ undo?: WayBack }> {
  const [first, ...rest] = written.flatMap(({ id, before, after, ifSeq, seq }): Before[] => {
    if (!before) return after ? [{ id, version: seq, value: after, added: true }] : [];
    return [after ? { id, version: seq, from: ifSeq, value: before } : { id, version: offAt(ifSeq), from: ifSeq, value: before, gone: true }];
  }).slice(0, BEFORE_MAX);
  return first ? wayBack(store, first, "Take the day plan back", ...rest) : {};
}

/** The answer of an event an assistant added, with how to take it off again, only while it is as it was added. */
export async function addedWayBack(answer: CreateAnswer, store: BeforeStore): Promise<CreateAnswer> {
  const it = addedNow(answer);
  return it ? { ...answer, ...await wayBack(store, { ...it, added: true }, "Take it off your schedule") } : answer;
}

const asked = (input: unknown): { id: unknown; version: unknown }[] => {
  const o = isRecord(input) ? input : {}, also = (Array.isArray(o.also) ? o.also : []).filter(isRecord);
  return [o, ...also].slice(0, BEFORE_MAX).map(({ id, version }) => ({ id, version }));
};

/** Puts events back as they were before an ask changed them or took them off, or with `again` makes the ask's changes again, each only
 *  while nothing else changed it since. Null when no such ask is known. The Agent's app asks for the person's Undo in a chat, for what the assistant did there. */
export async function putBackAsked(input: unknown, app: string | null, room: ChangeRoom | null, store: BeforeStore): Promise<UndoAnswer | null> {
  const again = isRecord(input) && input.again === true, all = asked(input), seen = await store.read();
  const mine = all.map(({ id, version }) => seen.find((b) => b.id === id && b.version === version && !!b.undone === again && (app === null || app === AGENT_APP || itsOwn(b.value, app))));
  if (!mine.some(Boolean)) return null;
  if (!room) return { removed: false, message: NO_ROOM };
  let kept = seen, stayed = 0;
  const done: Named[] = [];
  for (const [i, b] of mine.entries()) {
    const next = b && await turn(kept.find((x) => x.id === b.id && x.version === b.version) ?? b, kept, room);
    if (next) { kept = next; done.push(all[i] as Named); } else stayed++;
  }
  if (!done.length) return { removed: false, message: SINCE };
  await store.write(kept).catch(() => {});
  const [{ id, version } = { id: "", version: 0 }, ...also] = done, plan = all.length > 1;
  const title = again ? (plan ? "Take the day plan back" : "Take the change back") : plan ? "Put the day plan on again" : "Make the change again";
  return {
    removed: true,
    ...(stayed ? { leftCount: stayed, text: `${stayed === 1 ? "1 block was" : `${stayed} blocks were`} changed since, so ${stayed === 1 ? "it was" : "they were"} left as ${stayed === 1 ? "it is" : "they are"}. The rest is as it was ${again ? "after" : "before"} the plan.` } : {}),
    undo: { action: UNDO_ACTION, input: { id, version, ...(also.length ? { also } : {}), ...(again ? {} : { again: true }) }, title },
  };
}
/** One event the other way round. Answers what is kept from now on, or null where something else changed it since. */
async function turn(b: Before, all: readonly Before[], room: ChangeRoom): Promise<Before[] | null> {
  const now = room.entries().find((e) => e.id === b.id), to = b.to ?? b.version, missing = b.undone ? b.added : b.gone, at = b.undone ? b.from : to;
  if (missing ? now : !now || now.pending || now.seq !== at) return null;
  const want = b.undone ? (b.gone ? null : b.added ? b.value : b.after) : b.added ? null : b.value;
  if (want === undefined) return null;
  let seq: number | undefined;
  try { if (want) seq = (await room.update(b.id, want, { ifSeq: now?.seq ?? 0 })).seq; else await room.remove(b.id, { ifSeq: now?.seq ?? 0 }); }
  catch (e) { if (e instanceof CollabConflictError) return null; throw e; }
  const { undone, after: _after, ...rest } = b, turned: Before = undone ? rest : { ...rest, undone: true, ...(now && !b.added ? { after: now.value } : {}) };
  // What stands there now is what an earlier or a later change of the same event left or found, under a new version.
  const was = b.undone ? to : b.from;
  return all.map((x) => {
    const y = x.id === b.id && x.version === b.version ? turned : x;
    if (y.id !== b.id || seq === undefined || was === undefined) return y;
    return { ...y, ...(y.from === was ? { from: seq } : {}), ...(!y.gone && (y.to ?? y.version) === was ? { to: seq } : {}) };
  });
}

// ------------------------------------------------------------------ the changes

/** Changes one event of the person's own. Throws only when the room refuses the write for a reason of its own. */
export async function changeAsked(input: unknown, by: Asking, room: ChangeRoom | null, store: BeforeStore, now: number): Promise<ChangeAnswer> {
  if (!room) return { changed: false, message: NO_ROOM };
  const entry = found(input, by.app, room);
  if ("message" in entry) return { changed: false, message: entry.message };
  const ask = input as Record<string, unknown>, was = entry.value, when = whenAsked(was, ask, now), from = askedFrom(ask);
  if ("message" in when) return { changed: false, message: when.message };
  if (from === null) return { changed: false, message: NOT_FROM };
  // A place that an older Schedule kept in the notes leaves them once either of the two is changed (where.ts).
  const old = was.where === undefined && whereOf(was) && (typeof ask.where === "string" || typeof ask.notes === "string") ? withWhere(was, whereOf(was)) : was;
  const { notes: had, ...rest } = typeof ask.where === "string" ? withWhere(old, ask.where) : old, next: ScheduleEvent = { ...rest, ...when };
  const notes = typeof ask.notes === "string" ? cleanNotes(ask.notes) : had;
  if (notes) next.notes = notes;
  // Another thing of the app's own now stands behind it: a shared trip ended, and the person has one of their own.
  if (from) next.from = from;
  if (typeof ask.title === "string") next.title = clean(ask.title, LIMITS.title + 1);
  const problem = eventProblem(next);
  if (problem) return { changed: false, message: problem };
  const said = {
    id: entry.id, ...(by.reads || typeof ask.title === "string" ? { title: next.title } : {}),
    start: localStamp(next.start), end: localStamp(next.end), ...(isWholeDays(next) ? { until: dayKey(lastDayOf(next)) } : {}),
  };
  if (next.title === was.title && next.start === was.start && next.end === was.end && (next.notes ?? "") === (was.notes ?? "") && whereOf(next) === whereOf(was) && (!from || JSON.stringify(from) === JSON.stringify(readOrigin(was.from)))) return { changed: false, ...said, message: "It is like that already." };
  let saved: Entry;
  try { saved = await room.update(entry.id, next, { ifSeq: entry.seq }); }
  catch (e) { if (e instanceof CollabConflictError) return { changed: false, message: SINCE }; throw e; }
  if (saved.pending) return { changed: true, ...said, message: "Changed. It will finish saving when Mini is back online." };
  return { changed: true, ...said, ...await wayBack(store, { id: entry.id, version: saved.seq, from: entry.seq, value: was }, "Put the event back as it was") };
}

/** Takes one event of the person's own off the schedule. */
export async function removeAsked(input: unknown, app: string | null, room: ChangeRoom | null, store: BeforeStore): Promise<RemoveAnswer> {
  if (!room) return { removed: false, message: NO_ROOM };
  const entry = found(input, app, room);
  if ("message" in entry) return { removed: false, message: entry.message };
  const { id, seq, value } = entry;
  try { await room.remove(id, { ifSeq: seq }); }
  catch (e) { if (e instanceof CollabConflictError) return { removed: false, message: SINCE }; throw e; }
  return { removed: true, id, ...await wayBack(store, { id, version: offAt(seq), from: seq, value, gone: true }, "Put the event back on your schedule") };
}

// ------------------------------------------------------------------ asked before the screen is ready

/** What App binds while an open schedule is on screen; null from it means that it is not ready. */
export interface Changer {
  change(input: unknown, app: string | null, person: boolean): Promise<ChangeAnswer | null>;
  remove(input: unknown, app: string | null): Promise<RemoveAnswer | null>;
}
let changer: Changer | null = null;
export const bindChanger = (c: Changer | null): void => { changer = c; };

/** The app that asks for itself; null for the person, and for an assistant at work for them. */
const appAsking = (actor: Asker | undefined, task: string | undefined): string | null => (actor?.kind === "app" && !task ? actor.appId ?? "" : null);

/** Both wait up to `waitMs` for the screen, and never throw: a failure is one plain sentence. */
export async function runChange(input: unknown, actor: Asker | undefined, task?: string, waitMs = 4000, pollMs = 50): Promise<ChangeAnswer> {
  const waited = await waitForScreen(() => changer?.change(input, appAsking(actor, task), isPerson(actor, task)) ?? Promise.resolve(null), waitMs, pollMs);
  return "answer" in waited ? waited.answer : { changed: false, message: "failed" in waited ? "Could not change that event. Try again." : OPENING };
}
export async function runRemove(input: unknown, actor: Asker | undefined, task?: string, waitMs = 4000, pollMs = 50): Promise<RemoveAnswer> {
  const waited = await waitForScreen(() => changer?.remove(input, appAsking(actor, task)) ?? Promise.resolve(null), waitMs, pollMs);
  return "answer" in waited ? waited.answer : { removed: false, message: "failed" in waited ? "Could not take that event off your schedule. Try again." : OPENING };
}
