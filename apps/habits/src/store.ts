// How habits are kept: one key for each habit, and its ticks one key a year, so opening ten habits reads ten small pages and not
// every day there ever was. A change is a compare-and-swap, so quick presses and two windows never undo each other.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type DaysOff, daysOffIn, daysOffOver, restsOf } from "./daysOff";
import { conflict, notFound } from "./edits";
import { daysOut, firstYear, type Habit, type HabitView, habitView, HABITS_MAX, type Mark, Marks, markIn, pageUnread, readHabit, readPage, storeHabit, withMark, type YearPage } from "./core";
import { dateText, yearOf } from "./days";

const HABIT = "habit:", TICKS = "ticks:", GONE = "gone:", ORDER = "order";
/** The day this person's weeks begin on, as the view last saw it (useHabits.ts): a worker cannot ask where the person is. */
export const WEEK = "week";
export const weekIn = (stored: unknown): number => { const first = (stored as { first?: unknown } | null | undefined)?.first; return first === 6 || first === 7 ? first : 1; };
/** How long a deleted habit can still be brought back. */
const KEEP_DELETED_MS = 30 * 24 * 60 * 60 * 1000;
export const habitKey = (id: string) => `${HABIT}${id}`;
export const ticksKey = (id: string, year: number) => `${TICKS}${id}:${year}`;

type Entry = { key: string; value: unknown };
const kv = <T,>(ctx: WorkerCtx, op: string, args: unknown) => ctx.cap<T>("storage.kv", op, args);
const slot = (value: unknown) => (value === undefined || value === null ? { present: false } : { present: true, value });
const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await kv<{ value?: unknown }>(ctx, "get", { key })).value ?? undefined;
const getPrefix = async (ctx: WorkerCtx, prefix: string): Promise<Entry[]> => (await kv<{ entries: Entry[] }>(ctx, "getPrefix", { prefix, limit: 2000 })).entries;

/** Changes one key, starting again when something else changed it in between. */
async function change<T>(ctx: WorkerCtx, key: string, next: (stored: unknown) => { store: unknown; answer: T }): Promise<T> {
  for (let tries = 0; tries < 20; tries++) {
    const stored = await get(ctx, key), { store, answer } = next(stored);
    if (store === stored) return answer;
    const r = await kv<{ swapped: boolean }>(ctx, "compareExchange", { key, expected: slot(stored), replacement: slot(store) });
    if (r.swapped) return answer;
  }
  throw conflict("Your habits kept changing. Try again.");
}

/** Every habit, stopped ones too, in the person's order; new ones come last. */
export async function readHabits(ctx: WorkerCtx): Promise<Habit[]> {
  const [entries, order] = await Promise.all([getPrefix(ctx, HABIT), get(ctx, ORDER)]);
  const ids = order && typeof order === "object" && Array.isArray((order as { ids?: unknown }).ids) ? (order as { ids: unknown[] }).ids : [];
  const place = new Map(ids.map((id, i) => [id, i]));
  const at = (h: Habit) => place.get(h.id) ?? Number.MAX_SAFE_INTEGER;
  return entries.map((e) => readHabit(e.value)).filter((h) => h !== null).sort((a, b) => at(a) - at(b) || a.created - b.created || (a.id < b.id ? -1 : 1));
}

export async function writeOrder(ctx: WorkerCtx, ids: readonly string[]): Promise<void> { await kv(ctx, "set", { key: ORDER, value: { v: 1, ids } }); }

export async function addHabit(ctx: WorkerCtx, h: Habit, others: readonly Habit[]): Promise<void> {
  if (others.length >= HABITS_MAX) throw conflict(`You have ${HABITS_MAX} habits, which is as many as Habits keeps. Delete one first.`);
  await kv(ctx, "set", { key: habitKey(h.id), value: storeHabit(h) });
}

export async function changeHabit(ctx: WorkerCtx, id: string, next: (h: Habit) => Habit): Promise<Habit> {
  return change(ctx, habitKey(id), (stored) => {
    const was = readHabit(stored);
    if (!was) throw notFound("That habit is not there any more.");
    const now = next(was);
    return { store: now === was ? stored : habitOver(stored, was, now), answer: now };
  });
}

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const lost = (what: string) => conflict(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Habits, or a backup, may bring them back.`);

/** A habit as it is written over what is stored. What a change left alone stays as it stands there, whether or not it can be read,
 *  and so does one plan or break that cannot be. */
function habitOver(stored: unknown, before: Habit, after: Habit): Row {
  const was: Row = storeHabit(before), out: Row = storeHabit(after), known = { id: "x", name: "x", from: "2026-01-01" };
  for (const [k, v] of Object.entries(isRow(stored) ? stored : {})) {
    if (v === undefined || v === null) continue;
    if (same(was[k], out[k])) out[k] = v;
    else if (k === "plans" || k === "pauses") {
      if (!Array.isArray(v)) throw lost(`The ${k === "plans" ? "plans" : "breaks"} of “${before.name}”`);
      out[k] = [...(out[k] as unknown[]), ...v.filter((x) => (k === "plans" ? !isRow(x) : !readHabit({ ...known, pauses: [x] })?.pauses.length))];
    }
  }
  return out;
}
/** A year as it is written over what is stored: days in it that cannot be read stay. */
export function yearOver(stored: unknown, next: YearPage): Row {
  const was = readPage(stored), kept = isRow(stored) ? stored : {}, { skipped, more: _more, ...rest } = kept, days = isRow(kept.days) ? kept.days : {}, odd = skipped !== undefined && skipped !== null && !Array.isArray(skipped);
  if (odd && !same(was.skipped, next.skipped)) throw lost("The days you skipped this year");
  const { days: written, ...large } = daysOut(next.days);
  return {
    ...rest, v: 1, days: { ...Object.fromEntries(Object.entries(days).filter(([k]) => !Object.hasOwn(was.days, k))), ...written }, ...large,
    skipped: odd ? skipped : [...next.skipped, ...(Array.isArray(skipped) ? skipped : []).filter((k) => !was.skipped.includes(k))],
  };
}

/** A year that is about to be written. One that cannot be read is left as it is: writing it would lose every tick in it. `name` is the habit, so nobody thinks all of them are gone. */
export function pageToChange(stored: unknown, name?: string): YearPage {
  if (pageUnread(stored)) throw lost(name ? `The ticks of “${name}” this year` : "The ticks of this year");
  return readPage(stored);
}

/** Answers with what was marked before and what is marked now. */
export async function changeMark(ctx: WorkerCtx, h: Habit, day: number, next: (was: Mark) => Mark): Promise<{ was: Mark; now: Mark }> {
  return change(ctx, ticksKey(h.id, yearOf(day)), (stored) => {
    const page = pageToChange(stored, h.name), was = markIn(page, day), now = next(was);
    return { store: now.n === was.n && now.skip === was.skip ? stored : yearOver(stored, withMark(page, day, now)), answer: { was, now } };
  });
}

/** What was counted for the habits that tick themselves, by habit and day, so the same block or card is never counted twice. */
const COUNTED = "counted";
type Counted = Record<string, Record<string, number>>;
export interface Found { id: string; day: number; n: number }

/** Those that are more than what was counted before, and from now on counted. Days before `from`, and habits not in `ids`, are let go. */
export async function claim(ctx: WorkerCtx, ids: readonly string[], found: readonly Found[], from: number): Promise<Found[]> {
  return change(ctx, COUNTED, (stored) => {
    const was = (stored as { habits?: Counted } | undefined)?.habits ?? {}, habits: Counted = {};
    for (const id of ids) habits[id] = Object.fromEntries(Object.entries(was[id] ?? {}).filter(([d]) => d >= dateText(from)));
    const more = found.filter(({ id, day, n }) => n > (Number(habits[id]?.[dateText(day)]) || 0));
    for (const { id, day, n } of more) (habits[id] as Record<string, number>)[dateText(day)] = n;
    return { store: more.length ? { v: 1, habits } : stored, answer: more };
  });
}

/** Those that were claimed and could not be ticked: counted again the next time. */
export async function unclaim(ctx: WorkerCtx, failed: readonly Found[]): Promise<void> {
  await change(ctx, COUNTED, (stored) => {
    const was = (stored as { habits?: Counted } | undefined)?.habits ?? {}, again = new Set(failed.map((f) => `${f.id} ${dateText(f.day)}`));
    const habits: Counted = Object.fromEntries(Object.entries(was).map(([id, days]) => [id, Object.fromEntries(Object.entries(days).filter(([d]) => !again.has(`${id} ${d}`)))]));
    return { store: { v: 1, habits }, answer: null };
  });
}

const DAYS_OFF = "daysoff";
export const readDaysOff = async (ctx: WorkerCtx): Promise<DaysOff[]> => daysOffIn(await get(ctx, DAYS_OFF));
/** Changes the days off, with what `next` answers beside the new list. */
export async function changeDaysOff<T extends { list: DaysOff[] }>(ctx: WorkerCtx, next: (list: DaysOff[]) => T): Promise<T> {
  return change(ctx, DAYS_OFF, (stored) => {
    const was = daysOffIn(stored), answer = next(was);
    return { store: same(answer.list, was) ? stored : daysOffOver(stored, answer.list), answer };
  });
}

/** The runs that ended lately and the person let go, by habit: the day each ended on (MendCard.tsx). */
export const LET_GO = "letgo";
export const letGoIn = (stored: unknown): Record<string, string> => { const days = isRow(stored) && isRow(stored.days) ? stored.days : {}; return Object.fromEntries(Object.entries(days).filter((e): e is [string, string] => typeof e[1] === "string")); };
export const readLetGo = async (ctx: WorkerCtx): Promise<Record<string, string>> => letGoIn(await get(ctx, LET_GO));

export const viewsOf = (ctx: WorkerCtx, habits: readonly Habit[], today: number): Promise<HabitView[]> => eachHabit(ctx, habits, today, (h, marks) => habitView(h, marks, today));

/** What `look` says of each habit. Older years are read only for the habits it looks further back for, such as one with a long run. */
export async function eachHabit<T>(ctx: WorkerCtx, habits: readonly Habit[], today: number, look: (h: Habit, marks: Marks) => T): Promise<T[]> {
  const [stored, off] = await Promise.all([get(ctx, WEEK), readDaysOff(ctx)]), week = weekIn(stored);
  const all = habits.map((h) => ({ h, marks: new Marks(week, restsOf(off, h.id)), view: undefined as T | undefined }));
  let waiting = all, year = yearOf(today);
  for (let years = 1; waiting.length; years = Math.min(4, years * 2)) {
    const read = Array.from({ length: years }, (_, i) => year - i);
    year -= years;
    const { values } = await kv<{ values: Record<string, unknown> }>(ctx, "getMany", { keys: waiting.flatMap(({ h }) => read.map((y) => ticksKey(h.id, y))) });
    for (const one of waiting) {
      for (const y of read) { const v = values[ticksKey(one.h.id, y)]; one.marks.add(y, readPage(v), pageUnread(v)); }
      one.view = look(one.h, one.marks);
    }
    waiting = waiting.filter((one) => one.marks.short);
  }
  return all.map((one) => one.view as T);
}

/** The stored years of one habit, as they are. */
export async function pagesOf(ctx: WorkerCtx, id: string): Promise<Map<number, YearPage>> {
  const prefix = `${TICKS}${id}:`;
  return new Map((await getPrefix(ctx, prefix)).flatMap((e) => { const year = Number(e.key.slice(prefix.length)); return Number.isInteger(year) ? [[year, readPage(e.value)] as const] : []; }));
}

/** Every mark of each habit there ever was. */
export async function allMarks(ctx: WorkerCtx, habits: readonly Habit[], today: number): Promise<{ habit: Habit; marks: Marks }[]> {
  const [stored, off] = await Promise.all([get(ctx, WEEK), readDaysOff(ctx)]);
  return Promise.all(habits.map(async (habit) => ({ habit, marks: await marksOf(ctx, habit, today, new Marks(weekIn(stored), restsOf(off, habit.id))) })));
}
async function marksOf(ctx: WorkerCtx, h: Habit, today: number, marks: Marks): Promise<Marks> {
  const prefix = `${TICKS}${h.id}:`;
  const pages = new Map((await getPrefix(ctx, prefix)).map((e) => [Number(e.key.slice(prefix.length)), e.value] as const));
  const start = Math.min(firstYear(h, today), ...[...pages.keys()].filter(Number.isInteger));
  for (let year = yearOf(today); year >= start; year--) marks.add(year, readPage(pages.get(year)), pageUnread(pages.get(year)));
  return marks.whole();
}

/** What can still be brought back, the last one deleted first. */
export async function deletedHabits(ctx: WorkerCtx, now: number): Promise<{ habit: Habit; at: number }[]> {
  return (await getPrefix(ctx, GONE)).flatMap(({ value }) => {
    const v = value as { at?: unknown; habit?: unknown } | null, habit = readHabit(v?.habit), at = Number(v?.at);
    return habit && at > now - KEEP_DELETED_MS ? [{ habit, at }] : [];
  }).sort((a, b) => b.at - a.at);
}

/** Out of every list, and kept with its history for 30 days so it can be brought back. */
export async function removeHabit(ctx: WorkerCtx, h: Habit, now: number): Promise<void> {
  const stored = await get(ctx, habitKey(h.id));
  // Deleted from another window a moment ago: written now, nothing would take the place of what was kept to bring it back.
  if (stored === undefined) throw notFound("That habit is not there any more.");
  const r = await kv<{ swapped: boolean }>(ctx, "compareExchangeMany", {
    checks: { [habitKey(h.id)]: slot(stored) }, entries: { [`${GONE}${h.id}`]: { v: 1, at: now, habit: stored } }, deleteKeys: [habitKey(h.id)],
  });
  if (!r.swapped) throw conflict(`${h.name} just changed. Try again.`);
  // One that does not say when it went cannot be read: it stays, and its ticks with it.
  const old = (await getPrefix(ctx, GONE)).filter((e) => Number((e.value as { at?: unknown } | null)?.at) <= now - KEEP_DELETED_MS);
  for (const e of old) {
    const { keys } = await kv<{ keys: string[] }>(ctx, "list", { prefix: `${TICKS}${e.key.slice(GONE.length)}:` });
    await kv(ctx, "deleteMany", { keys: [e.key, ...keys] });
  }
}

/** `check` may refuse it as it is now. */
export async function restoreHabit(ctx: WorkerCtx, id: string, check: (h: Habit) => void): Promise<Habit> {
  const key = `${GONE}${id}`, kept = await get(ctx, key), stored = (kept as { habit?: unknown } | undefined)?.habit, h = readHabit(stored);
  if (!h) throw notFound("That habit can no longer be brought back.");
  check(h);
  const r = await kv<{ swapped: boolean }>(ctx, "compareExchangeMany", { checks: { [key]: slot(kept), [habitKey(id)]: { present: false } }, entries: { [habitKey(id)]: stored }, deleteKeys: [key] });
  if (!r.swapped) throw conflict("That habit is already back.");
  return h;
}
