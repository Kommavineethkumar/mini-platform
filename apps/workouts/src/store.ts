// Storage: `setup` (units, rest), `exercises` and `plans` (small lists), `current` (the workout under way), one key per month of
// workouts (`month:2026-12`), `used` (for each month, the last day of each exercise in it: what "last time" and an exercise's
// page read, so they open only the months they need), `trash` (deleted lately, for undo) and `imports` (the last files, for undo). Every change reads what it touches
// and is written in one step only if nothing else changed it meanwhile; otherwise it starts again. What could not be read whole is
// put aside as it was (`aside:<key>:<time>`) in the same step that writes over it. A record that did not change is written back as it was
// stored, with what a newer version put in it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE } from "./aside";
import { isDay, isMonth, monthOf } from "./days";
import { type Exercise, EXERCISES_MAX, readExercises, REST_MAX } from "./exercises";
import { guessUnits, type SetVals, type Units } from "./sets";
import { keepPlan, keepUnderWay, keepWorkout, MONTH_MAX, newestFirst, type Plan, type PlanItem, readMonth, readPlans, readUnderWay, readWorkout, type UnderWay, type Workout } from "./workout";

const MONTH = "month:";
const SMALL = ["setup", "exercises", "plans", "current", "used", "trash", "imports"] as const;
/** The trash is one stored value, which holds up to 1 MB: the oldest goes before it is full, or nothing could be deleted or finished any more. */
const TRASH_MAX = 40, TRASH_MS = 7 * 86_400_000, TRASH_BYTES = 800_000, TRIES = 6;
/** Months that one read or one step of an import opens. */
export const STEP = 24;
/** Months that one step of deleting an exercise, or of bringing it back, rewrites: each is in the step as it was and as it will be. */
export const REWRITE_STEP = 12;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

type Values = Record<string, unknown>;
const isObj = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);

/** `rest`: seconds, 0 for no rest timer. `decided`: the units are the person's own, chosen or typed. Until then they are a guess (kept
 *  as one, `guess`, where the view knew better than the time zone), and the first unit typed takes its place. `week`: the day the person's
 *  weeks begin on, 1 for Monday to 7 for Sunday, as the view last saw it: a worker cannot ask where the person is. */
export interface Setup { units: Units; rest: number; decided: boolean; week: number }
export const isWeekStart = (v: unknown): v is number => v === 1 || v === 6 || v === 7;

function placeUnits(): Units {
  let zone: string | undefined;
  try { zone = new Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* no zone: the usual units */ }
  return guessUnits([], zone);
}

function readSetup(v: unknown): Setup {
  const s = isObj(v) ? v : {}, known = (s.weight === "kg" || s.weight === "lb") && (s.distance === "km" || s.distance === "mi");
  return { units: known ? { weight: s.weight as Units["weight"], distance: s.distance as Units["distance"] } : placeUnits(), decided: known && s.guess !== true, rest: typeof s.rest === "number" && s.rest > 0 && s.rest <= REST_MAX ? Math.round(s.rest) : 0, week: isWeekStart(s.week) ? s.week : 1 };
}

/** month → exercise → its last day in that month */
type Used = Record<string, Record<string, string>>;
const daysUsed = (workouts: readonly Workout[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const w of workouts) for (const i of w.items) if (!out[i.ex] || w.date > (out[i.ex] ?? "")) out[i.ex] = w.date;
  return out;
};
/** Null when it cannot be read: it is then made again from the months. */
function readUsed(v: unknown): Used | null {
  if (!isObj(v) || !isObj(v.months)) return null;
  const out: Used = {};
  for (const [m, days] of Object.entries(v.months)) if (isMonth(m) && isObj(days)) out[m] = Object.fromEntries(Object.entries(days).filter((d): d is [string, string] => isDay(d[1])));
  return out;
}

export type Trashed = { id: string; at: number } & (
  | { kind: "workout"; workout: Workout } | { kind: "plan"; plan: Plan; index: number } | { kind: "current"; current: UnderWay }
  | { kind: "exercise"; exercise: Exercise; /** A workout that went whole, or the sets taken out of one that stayed. */ gone: Workout[]; taken: { workout: string; date: string; index: number; sets: SetVals[] }[]; plans: { id: string; index: number; item: PlanItem }[]; current?: UnderWay; /** Not all of it is taken out yet. */ part?: true }
);
const readTrash = (v: unknown): Trashed[] => (isObj(v) && Array.isArray(v.items) ? v.items.filter((t): t is Trashed => isObj(t) && typeof t.id === "string" && typeof t.at === "number" && typeof t.kind === "string" && isObj(t[t.kind])) : []);

/** How many bytes it takes in storage. */
function bytesOf(v: unknown): number {
  const text = JSON.stringify(v);
  let n = text.length;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c > 0x7ff) n += 2; else if (c > 0x7f) n++; }
  return n;
}

/** Something is kept here, and not all of the list in it was read. */
const partly = (v: unknown, read: number): boolean => v !== undefined && v !== null && !(isObj(v) && Array.isArray(v.items) && v.items.length === read);
/** Whether all that is stored is in what this version keeps of it. */
const holds = (kept: unknown, stored: unknown): boolean => (Array.isArray(stored) ? Array.isArray(kept) && kept.length === stored.length && stored.every((x, i) => holds(kept[i], x))
  : isObj(stored) ? isObj(kept) && Object.entries(stored).every(([k, x]) => x === undefined || holds(kept[k], x)) : kept === stored || (typeof kept === "number" && typeof stored === "number"));
/** A list to write: a record that did not change stays as it is stored. `lost`: one that changed or went had something in it that is not known here. */
function listOver<T extends { id: string }>(stored: unknown, now: readonly T[], readOne: (v: unknown) => T | null | undefined, keep: (t: T) => unknown): { items: unknown[]; lost: boolean } {
  const there = new Map((isObj(stored) && Array.isArray(stored.items) ? stored.items : []).flatMap((raw) => { const t = readOne(raw), kept = t && keep(t); return t ? [[t.id, { raw, kept, as: JSON.stringify(kept) }] as const] : []; }));
  const items = now.map((t) => { const kept = keep(t), was = there.get(t.id); if (!was || was.as !== JSON.stringify(kept)) return kept; there.delete(t.id); return was.raw; });
  return { items, lost: [...there.values()].some((x) => !holds(x.kept, x.raw)) };
}
/** The workout under way would lose something when it is written over. */
const cutShort = (stored: unknown): boolean => { const u = readUnderWay(stored); return !!stored && !(u && holds(keepUnderWay(u), stored)); };
const SETUP = ["v", "weight", "distance", "guess", "rest", "week"];
const asideKey = (key: string, now: number): string => `${ASIDE}${key}:${now}`;

export const IMPORTS_MAX = 5;
/** A file that was brought in: how many workouts, in which months, and the exercises that are here because of it. */
export interface Imported { id: string; name: string; at: number; count: number; months: string[]; made: { id: string; name: string }[] }
const readImports = (v: unknown): Imported[] => (isObj(v) && Array.isArray(v.files) ? v.files : []).filter((f): f is Imported => isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.at === "number" && typeof f.count === "number"
  && Array.isArray(f.months) && f.months.every(isMonth) && Array.isArray(f.made) && f.made.every((e) => isObj(e) && typeof e.id === "string" && typeof e.name === "string"));

async function getMany(ctx: WorkerCtx, keys: readonly string[]): Promise<Values> {
  return (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys: [...keys] })).values ?? {};
}
/** The months that have workouts, newest first. */
export async function listMonths(ctx: WorkerCtx): Promise<string[]> {
  const r = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: MONTH });
  return (r.keys ?? []).map((k) => k.slice(MONTH.length)).filter(isMonth).sort().reverse();
}
/** Goes through months, newest first, until `see` answers true: "done". */
export async function eachMonth(ctx: WorkerCtx, months: readonly string[], see: (month: string, workouts: Workout[]) => unknown, step = STEP): Promise<void> {
  for (let i = 0; i < months.length; i += step) {
    const part = months.slice(i, i + step), values = await getMany(ctx, part.map((m) => MONTH + m));
    for (const m of part) if (see(m, readMonth(values[MONTH + m], m)) === true) return;
  }
}
async function usedFrom(ctx: WorkerCtx, kept: unknown): Promise<Used> {
  const read = readUsed(kept);
  if (read) return read;
  const out: Used = {};
  await eachMonth(ctx, await listMonths(ctx), (m, workouts) => { out[m] = daysUsed(workouts); });
  return out;
}

/** What a change works on. A month that was not asked for is refused, so nothing is written unread. */
export class Draft {
  setup: Setup;
  exercises: Exercise[];
  plans: Plan[];
  current: UnderWay | null;
  trash: Trashed[];
  imports: Imported[];
  readonly months = new Map<string, Workout[]>();
  private readonly touched = new Set<string>();
  /** The keys that would lose something when they are written. */
  private readonly unread = new Set<string>();

  constructor(private readonly before: Values, months: readonly string[], private readonly used: Used, readonly now: number) {
    this.setup = readSetup(before.setup);
    this.exercises = readExercises(before.exercises);
    this.plans = readPlans(before.plans);
    this.current = readUnderWay(before.current);
    this.trash = readTrash(before.trash);
    this.imports = readImports(before.imports);
    for (const m of months) this.months.set(m, readMonth(before[MONTH + m], m));
    if (partly(before.exercises, this.exercises.length)) this.unread.add("exercises");
    if (partly(before.plans, this.plans.length)) this.unread.add("plans");
    for (const [m, workouts] of this.months) if (partly(before[MONTH + m], workouts.length)) this.unread.add(MONTH + m);
  }

  private month(date: string): Workout[] {
    const workouts = this.months.get(monthOf(date));
    if (!workouts) throw refuse("That month was not opened for the change. Try again.", "internal");
    this.touched.add(monthOf(date));
    return workouts;
  }
  find(id: string): Workout | undefined {
    for (const workouts of this.months.values()) { const w = workouts.find((x) => x.id === id); if (w) return w; }
    return undefined;
  }
  put(w: Workout): void {
    const workouts = this.month(w.date);
    if (workouts.length >= MONTH_MAX) throw refuse(`That month is full: it holds up to ${MONTH_MAX} workouts.`, "conflict");
    workouts.push(w);
  }
  take(w: Workout): void { const workouts = this.month(w.date); workouts.splice(workouts.indexOf(w), 1); }
  /** `w` stands where the workout with its id stood, perhaps on another day. */
  replace(was: Workout, w: Workout): void { this.take(was); this.put(w); }

  /** Whether a workout, a plan or the workout under way has this exercise. */
  uses(ex: string): boolean {
    return Object.entries(this.used).some(([m, days]) => !this.months.has(m) && !!days[ex]) || [...this.months.values()].flat().some((w) => w.items.some((i) => i.ex === ex))
      || this.plans.some((p) => p.items.some((i) => i.ex === ex)) || !!this.current?.items.some((i) => i.ex === ex);
  }

  exercise(id: string): Exercise | undefined { return this.exercises.find((e) => e.id === id); }
  addExercise(e: Exercise): void {
    if (this.exercises.length >= EXERCISES_MAX) throw refuse(`There can be up to ${EXERCISES_MAX} exercises. Delete one you do not use.`, "conflict");
    this.exercises.push(e);
  }
  bin(t: Trashed): void {
    let room = TRASH_BYTES;
    const all = [t, ...this.trash.filter((x) => x.id !== t.id && x.at > this.now - TRASH_MS)].slice(0, TRASH_MAX), full = all.findIndex((x, i) => { room -= bytesOf(x); return i > 0 && room < 0; });
    this.trash = full < 0 ? all : all.slice(0, full);
  }
  fromTrash(id: string): Trashed | undefined { const t = this.trash.find((x) => x.id === id); this.trash = this.trash.filter((x) => x !== t); return t; }

  /** The write, holding only what changed. */
  batch(): Values {
    const checks: Values = {}, entries: Values = {}, deleteKeys: string[] = [];
    const set = (key: string, value: unknown, none: boolean): void => {
      if (none) { if (Object.hasOwn(this.before, key)) deleteKeys.push(key); } else if (JSON.stringify(this.before[key]) !== JSON.stringify(value)) entries[key] = value;
    };
    for (const key of [...SMALL, ...[...this.months.keys()].map((m) => MONTH + m)]) checks[key] = Object.hasOwn(this.before, key) ? { present: true, value: this.before[key] } : { present: false };
    const { units, rest, decided, week } = this.setup, place = placeUnits(), plain = !decided && units.weight === place.weight && units.distance === place.distance;
    const newer = Object.fromEntries(Object.entries(isObj(this.before.setup) ? this.before.setup : {}).filter(([k]) => !SETUP.includes(k)));
    set("setup", { v: 1, ...(plain ? {} : units), ...(plain || decided ? {} : { guess: true }), rest, ...(week === 1 ? {} : { week }), ...newer }, plain && !rest && week === 1 && !Object.keys(newer).length);
    const list = <T extends { id: string }>(key: string, now: readonly T[], readOne: (v: unknown) => T | null | undefined, keep: (t: T) => unknown): void => {
      const { items, lost } = listOver(this.before[key], now, readOne, keep);
      if (lost) this.unread.add(key);
      set(key, { v: 1, items }, !now.length);
    };
    list("exercises", this.exercises, (v) => readExercises({ items: [v] })[0], (e) => e);
    list("plans", this.plans, (v) => readPlans({ items: [v] })[0], keepPlan);
    const current = this.current && keepUnderWay(this.current), was = readUnderWay(this.before.current);
    if (cutShort(this.before.current)) this.unread.add("current");
    set("current", was && JSON.stringify(keepUnderWay(was)) === JSON.stringify(current) ? this.before.current : current, !current);
    set("trash", { v: 1, items: this.trash }, !this.trash.length);
    set("imports", { v: 1, files: this.imports }, !this.imports.length);
    const used: Used = { ...this.used };
    for (const m of this.touched) {
      const workouts = (this.months.get(m) ?? []).sort(newestFirst);
      list(MONTH + m, workouts, readWorkout, keepWorkout);
      if (workouts.length) used[m] = daysUsed(workouts); else delete used[m];
    }
    set("used", { v: 1, months: used }, !Object.keys(used).length);
    for (const key of this.unread) if (Object.hasOwn(entries, key) || deleteKeys.includes(key)) entries[asideKey(key, this.now)] = this.before[key];
    return { checks, entries, deleteKeys };
  }
}

/** The small lists, to look at. */
export interface Kept { setup: Setup; exercises: Exercise[]; plans: Plan[]; current: UnderWay | null; used: Used; trash: Trashed[]; imports: Imported[] }
export async function read(ctx: WorkerCtx): Promise<Kept> {
  const v = await getMany(ctx, SMALL);
  return { setup: readSetup(v.setup), exercises: readExercises(v.exercises), plans: readPlans(v.plans), current: readUnderWay(v.current), used: await usedFrom(ctx, v.used), trash: readTrash(v.trash), imports: readImports(v.imports) };
}

/** Runs `work` and writes the result in one step. It may run again, so it must not keep anything outside. */
export async function change<T>(ctx: WorkerCtx, months: readonly string[], work: (d: Draft) => T): Promise<T> {
  const wanted = [...new Set(months)];
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, [...SMALL, ...wanted.map((m) => MONTH + m)]), draft = new Draft(before, wanted, await usedFrom(ctx, before.used), Date.now());
    const out = work(draft);
    if ((await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", draft.batch())).swapped) return out;
  }
  throw refuse("Your workouts were changed from another place at the same moment. Try again.", "conflict");
}

/** The workout under way is saved with every number typed, so that write touches nothing else. */
export async function changeCurrent(ctx: WorkerCtx, work: (now: UnderWay | null, exercises: readonly Exercise[]) => UnderWay): Promise<UnderWay> {
  for (let i = 0; i < TRIES; i++) {
    const before = await getMany(ctx, ["current", "exercises"]), was = readUnderWay(before.current), next = work(was, readExercises(before.exercises));
    const checks = { current: Object.hasOwn(before, "current") ? { present: true, value: before.current } : { present: false } };
    if ((await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries: { current: keepUnderWay(next), ...(cutShort(before.current) ? { [asideKey("current", Date.now())]: before.current } : {}) }, deleteKeys: [] })).swapped) return next;
  }
  throw refuse("This workout was changed from another place at the same moment. Try again.", "conflict");
}

/** The months an exercise is in, newest first. */
export const monthsWith = (used: Used, ex: string): string[] => Object.keys(used).filter((m) => used[m]?.[ex]).sort().reverse();
/** The last day of each exercise. */
export function lastDays(used: Used): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of Object.keys(used).sort()) for (const [ex, day] of Object.entries(used[m] ?? {})) out.set(ex, day);
  return out;
}

/** The workout with this id. The newest months are looked through first: that is where people open and change things. */
export async function lookFor(ctx: WorkerCtx, id: string): Promise<Workout | undefined> {
  let found: Workout | undefined;
  await eachMonth(ctx, await listMonths(ctx), (_m, workouts) => { found = workouts.find((w) => w.id === id); return !!found; }, 12);
  return found;
}

/** The last time each of these exercises was done: up to a day, and not in the workout `except`. */
export async function lastTimes(ctx: WorkerCtx, used: Used, wanted: readonly string[], upTo?: string, except?: string): Promise<Map<string, { date: string; sets: SetVals[] }>> {
  const out = new Map<string, { date: string; sets: SetVals[] }>(), open = new Set(wanted);
  const months = Object.keys(used).filter((m) => !upTo || m <= monthOf(upTo)).sort().reverse();
  while (open.size) {
    // Only the newest month of each that is still looked for is opened.
    const next = [...new Set([...open].flatMap((ex) => months.find((m) => used[m]?.[ex]) ?? []))].sort().reverse();
    if (!next.length) break;
    await eachMonth(ctx, next, (m, workouts) => {
      for (const w of workouts) if (w.id !== except && (!upTo || w.date <= upTo)) for (const i of w.items) if (open.has(i.ex)) { out.set(i.ex, { date: w.date, sets: i.sets }); open.delete(i.ex); }
      months.splice(months.indexOf(m), 1);
    });
  }
  return out;
}
