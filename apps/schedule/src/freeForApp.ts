// "Free it" on Board: the time still to come for a task that is done goes from this schedule, and Undo there puts it back
// (schedule.about.free.v1 and schedule.about.restore.v1). The rooms need the open screen, so App.tsx binds the two, like undo.
//
// What it can do is narrow on purpose. Only the Board asks, or the person themselves, and only for Board's tasks. Each event is
// named by its id and has to be the person's own, for one of the tasks named, still wholly to come and one time, not a series;
// any other reads as not there. Board is never told what the events said: what was removed stays on this device for a few
// minutes, and Board gets a key to have exactly that put back.
import { mini } from "@mini/sdk";
import { BOARD_APP, thingsOf, type Asker } from "./about";
import { isPerson } from "./askedEvent";
import { write, type BlockRoom } from "./fitWrites";
import { waitForScreen } from "./joinAction";
import { eventProblem, type ScheduleEvent } from "./model";
import { canFree } from "./spent";

export const FREE_ACTION = "schedule.about.free.v1";
export const RESTORE_ACTION = "schedule.about.restore.v1";
export const MOST = 50;
/** How long what was freed can be put back. */
export const KEEP_MS = 5 * 60_000;
const KEPT_KEY = "schedule.freed.v1", KEPT = 5;

export interface FreeAnswer { freed: number; /** For schedule.about.restore.v1; only when something was freed. */ key?: string; message?: string }
export interface RestoreAnswer { restored: number; message?: string }
/** One press: what it took away, and from which schedule. */
interface Freed { key: string; at: number; place: string; events: { id: string; value: ScheduleEvent }[] }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const names = (x: unknown): string[] => (Array.isArray(x) ? x : []).filter((v): v is string => typeof v === "string" && v !== "").slice(0, MOST);

/** The Board itself, or the person. Never another app, and never an assistant working for either. */
export const mayFree = (actor: Asker | undefined, task?: string): boolean => isPerson(actor, task) || (!task && actor?.kind === "app" && actor.appId === BOARD_APP);

/** What was freed lately. Anything else that is there is left out. */
export function readFreed(v: unknown, now: number): Freed[] {
  return (Array.isArray(v) ? v : []).filter((x): x is Freed => isRecord(x) && typeof x.key === "string" && typeof x.place === "string" && typeof x.at === "number" && now - x.at >= 0 && now - x.at < KEEP_MS
    && Array.isArray(x.events) && x.events.every((e) => isRecord(e) && typeof e.id === "string" && eventProblem(e.value) === null)).slice(-KEPT);
}
export interface FreeStore { get: () => Promise<unknown>; set: (v: unknown) => Promise<unknown> }
const store: FreeStore = {
  get: async () => (await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: KEPT_KEY }))?.value,
  set: (value) => mini.cap("storage.kv", "set", { key: KEPT_KEY, value }),
};
/** One change of the list after another, so two presses never lose what the other kept. */
let line: Promise<unknown> = Promise.resolve();
function keep<T>(s: FreeStore, now: number, change: (was: Freed[]) => { next: Freed[]; out: T }): Promise<T> {
  const turn = line.then(async () => { const { next, out } = change(readFreed(await s.get(), now)); await s.set(next); return out; });
  line = turn.catch(() => {});
  return turn;
}
/** Nothing of an event stays longer than it can be of use. */
const forgetLater = (s: FreeStore): void => { setTimeout(() => void keep(s, Date.now(), (was) => ({ next: was, out: null })).catch(() => {}), KEEP_MS + 1000); };

export interface FreeDeps { room: BlockRoom | null; place: string; now: number; newKey: () => string; store: FreeStore }
const NO_ROOM = "Your Only me events are not available right now, so nothing was changed.";
const NOT_THERE = "That time is no longer on your schedule, or it was changed.";
const TOO_LATE = "That time can no longer be put back from here.";

export async function freeAsked(input: unknown, d: FreeDeps): Promise<FreeAnswer> {
  const { room } = d, o = isRecord(input) ? input : {}, tasks = new Set(names(o.tasks));
  if (!room) return { freed: 0, message: NO_ROOM };
  const events = [...new Set(names(o.events))].flatMap((id) => {
    const e = room.get(id), of = e ? thingsOf(e.value) : [];
    return e && !e.pending && canFree(e, d.now) && of.length > 0 && of.every((t) => t.app === BOARD_APP && tasks.has(t.key)) ? [{ id, value: e.value, seq: e.seq }] : [];
  });
  if (events.length === 0) return { freed: 0, message: NOT_THERE };
  // Kept first: nothing goes that could not come back.
  const key = d.newKey();
  try { await keep(d.store, d.now, (was) => ({ next: [...was, { key, at: d.now, place: d.place, events: events.map(({ id, value }) => ({ id, value })) }].slice(-KEPT), out: null })); }
  catch { return { freed: 0, message: "That time could not be freed. Try again." }; }
  const { written } = await write(room, events.map((e) => ({ id: e.id, before: e.value, after: null, ifSeq: e.seq })));
  const gone = new Set(written.map((w) => w.id));
  if (gone.size < events.length) await keep(d.store, d.now, (was) => ({ next: was.flatMap((f) => (f.key !== key ? [f] : gone.size ? [{ ...f, events: f.events.filter((e) => gone.has(e.id)) }] : [])), out: null })).catch(() => {});
  if (gone.size === 0) return { freed: 0, message: NOT_THERE };
  forgetLater(d.store);
  return { freed: gone.size, key };
}

export async function restoreAsked(input: unknown, d: Omit<FreeDeps, "newKey">): Promise<RestoreAnswer> {
  const { room } = d, key = isRecord(input) ? input.key : undefined;
  if (!room) return { restored: 0, message: NO_ROOM };
  // Taken out as it is read, so a second press finds nothing to put back twice.
  const freed = await keep(d.store, d.now, (was) => { const it = was.find((f) => f.key === key && f.place === d.place); return { next: was.filter((f) => f !== it), out: it }; }).catch(() => undefined);
  if (!freed) return { restored: 0, message: TOO_LATE };
  const missing = freed.events.filter((e) => !room.get(e.id));
  const { written, error } = await write(room, missing.map((e) => ({ id: e.id, before: null, after: e.value, ifSeq: 0 })));
  if (error && written.length < missing.length) {
    const back = new Set(written.map((w) => w.id));
    await keep(d.store, d.now, (was) => ({ next: [...was, { ...freed, events: missing.filter((e) => !back.has(e.id)) }].slice(-KEPT), out: null })).catch(() => {});
    return { restored: written.length, message: "Not all of that time could be put back. Try again." };
  }
  return { restored: written.length };
}

/** What App binds while an open schedule is on screen: null means it is not ready yet. */
export type Freer = () => Pick<FreeDeps, "room" | "place"> | null;
let freer: Freer | null = null;
export const bindFreer = (fn: Freer | null): void => { freer = fn; };

const REFUSED = "Only Board, or you, can free the time of a Board task.";
const OPENING = "Schedule is still opening. Try again in a moment.", FAILED = "That did not work. Look at your schedule before you try again.";
async function run<T>(actor: Asker | undefined, task: string | undefined, none: (message: string) => T, work: (d: FreeDeps) => Promise<T>, waitMs = 4000, pollMs = 50): Promise<T> {
  if (!mayFree(actor, task)) return none(REFUSED);
  const waited = await waitForScreen(async () => { const at = freer?.() ?? null; return at && work({ ...at, now: Date.now(), newKey: () => crypto.randomUUID(), store }); }, waitMs, pollMs);
  return "answer" in waited ? waited.answer : none("failed" in waited ? FAILED : OPENING);
}
export const runFree = (input: unknown, actor: Asker | undefined, task?: string, waitMs?: number): Promise<FreeAnswer> => run(actor, task, (message): FreeAnswer => ({ freed: 0, message }), (d) => freeAsked(input, d), waitMs);
export const runRestore = (input: unknown, actor: Asker | undefined, task?: string, waitMs?: number): Promise<RestoreAnswer> => run(actor, task, (message): RestoreAnswer => ({ restored: 0, message }), (d) => restoreAsked(input, d), waitMs);
