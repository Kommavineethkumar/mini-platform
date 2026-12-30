// The copies of what could not be read (aside.ts): what each one is, and bringing back what this version can read of it. Only what
// is not here yet is added, by its id, so newer work stays as it is and a second time adds nothing. A copy stays until the person
// deletes it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { ASIDE, asideKeys, madeOf } from "./aside";
import { isMonth, monthTitle } from "./days";
import { COMMON, type Exercise, NAME_MAX, nameKey, readExercises } from "./exercises";
import { counted } from "./sets";
import { change, type Draft, eachMonth, listMonths, read, refuse } from "./store";
import { type Plan, PLANS_MAX, readMonth, readPlans, readUnderWay, type UnderWay, type Workout } from "./workout";

/** `back`: how many things in it can come back now. `says`: the same in words, with what cannot be read. */
export interface CopyOut { id: string; what: string; at: number; back: number; says: string }

/** What can be read in a copy, and how many things in it cannot. */
interface Inside { workouts: Workout[]; exercises: Exercise[]; plans: Plan[]; current: UnderWay | null; left: number }
/** The ids of what is here already. */
type Here = Record<"workouts" | "exercises" | "plans", ReadonlySet<string>>;

const once = <T extends { id: string }>(list: readonly T[]): T[] => [...new Map(list.map((x) => [x.id, x])).values()];
function readCopy(from: string, value: unknown): Inside {
  const month = from.startsWith("month:") ? from.slice(6) : "", items = (value as { items?: unknown } | null)?.items;
  const workouts = isMonth(month) ? readMonth(value, month) : [], exercises = from === "exercises" ? readExercises(value) : [], plans = from === "plans" ? readPlans(value) : [];
  return {
    workouts: once(workouts), exercises, plans: once(plans), current: from === "current" ? readUnderWay(value) : null,
    left: Array.isArray(items) && from !== "current" ? items.length - workouts.length - exercises.length - plans.length : 0,
  };
}
/** The same copy without what is here already. */
const fresh = (c: Inside, here: Here): Inside => ({
  ...c, workouts: c.workouts.filter((w) => !here.workouts.has(w.id)), exercises: c.exercises.filter((e) => !here.exercises.has(e.id)), plans: c.plans.filter((p) => !here.plans.has(p.id)),
  current: c.current && !here.workouts.has(c.current.id) ? c.current : null,
});
const size = (c: Inside): number => c.workouts.length + c.exercises.length + c.plans.length + (c.current ? 1 : 0);

function whatOf(from: string): string {
  const month = from.startsWith("month:") ? from.slice(6) : "";
  if (isMonth(month)) return `Workouts in ${monthTitle(month)}`;
  return from === "exercises" ? "Your exercises" : from === "plans" ? "Your plans" : from === "current" ? "The workout under way" : "Something from Workouts";
}
const howMany = (from: string, n: number): string => counted(n, from === "exercises" ? "exercise" : from === "plans" ? "plan" : "workout");
function says(from: string, all: Inside, back: number): string {
  if (!size(all)) return "This version of Mini cannot read it. A later one may.";
  const rest = all.left ? ` ${all.left} more cannot be read.` : "";
  return `${back ? `${howMany(from, back)} can come back.` : "What can be read in it is here already."}${rest}`;
}

async function allWorkouts(ctx: WorkerCtx): Promise<Set<string>> {
  const ids = new Set<string>();
  await eachMonth(ctx, await listMonths(ctx), (_m, workouts) => { for (const w of workouts) ids.add(w.id); });
  return ids;
}
const capOf = (ctx: WorkerCtx) => <T>(cap: string, op: string, args: unknown): Promise<T> => ctx.cap<T>(cap, op, args);
async function valuesOf(ctx: WorkerCtx, keys: readonly string[]): Promise<Record<string, unknown>> {
  return keys.length ? (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [...keys] })).values ?? {} : {};
}
async function copyOf(ctx: WorkerCtx, id: unknown): Promise<{ key: string; from: string; value: unknown }> {
  const key = `${ASIDE}${String(id)}`, values = typeof id === "string" && id ? await valuesOf(ctx, [key]) : {};
  if (!Object.hasOwn(values, key)) throw refuse("That copy is not here any more.", "not_found");
  return { key, from: madeOf(key).from, value: values[key] };
}

/** The copies, newest first. */
export async function listCopies(ctx: WorkerCtx): Promise<CopyOut[]> {
  const keys = await asideKeys(capOf(ctx));
  if (!keys.length) return [];
  const [values, kept, workouts] = await Promise.all([valuesOf(ctx, keys), read(ctx), allWorkouts(ctx)]);
  if (kept.current) workouts.add(kept.current.id);
  const here: Here = { workouts, exercises: new Set(kept.exercises.map((e) => e.id)), plans: new Set(kept.plans.map((p) => p.id)) };
  return keys.map((key) => {
    const { from, at } = madeOf(key), all = readCopy(from, values[key]), back = size(fresh(all, here));
    return { id: key.slice(ASIDE.length), what: whatOf(from), at, back, says: says(from, all, back) };
  }).sort((a, b) => b.at - a.at);
}

/** An exercise as it was. One made since may have its name: two with one name could not be told apart. */
export function addExercise(d: Draft, e: Exercise): void {
  const taken = d.exercises.some((x) => nameKey(x.name) === nameKey(e.name)), earlier = " (earlier)";
  d.addExercise(taken ? { ...e, name: e.name.slice(0, NAME_MAX - earlier.length) + earlier } : e);
}

/** Adds what is not here yet, all of it or, when it cannot be saved, nothing. */
export async function bringBack(ctx: WorkerCtx, id: unknown): Promise<{ added: number; message: string }> {
  const { from, value } = await copyOf(ctx, id), all = readCopy(from, value);
  const elsewhere = await allWorkouts(ctx), aside = (await asideKeys(capOf(ctx))).filter((k) => madeOf(k).from === "exercises");
  /** Exercises these workouts and plans may name that are not in the person's list any more. */
  const names = [...Object.values(await valuesOf(ctx, aside)).flatMap(readExercises), ...COMMON.map((c): Exercise => ({ id: c.id, name: c.name, kind: c.kind }))];
  const work = (d: Draft): { added: number; message: string } => {
    const workouts = new Set([...elsewhere, ...(d.current ? [d.current.id] : [])]);
    for (const list of d.months.values()) for (const w of list) workouts.add(w.id);
    const back = fresh(all, { workouts, exercises: new Set(d.exercises.map((e) => e.id)), plans: new Set(d.plans.map((p) => p.id)) }), added = size(back);
    if (!added) return { added, message: says(from, all, 0) };
    if (back.current && d.current) throw refuse("Another workout is under way. Finish it first.", "conflict");
    if (d.plans.length + back.plans.length > PLANS_MAX) throw refuse(`There can be up to ${PLANS_MAX} plans. Delete one you do not use.`, "conflict");
    for (const e of back.exercises) addExercise(d, e);
    for (const w of back.workouts) d.put(w);
    d.plans.push(...back.plans);
    if (back.current) d.current = back.current;
    for (const ex of [...back.workouts, ...back.plans, ...(back.current ? [back.current] : [])].flatMap((x) => x.items.map((i) => i.ex))) {
      const known = d.exercise(ex) ? undefined : names.find((e) => e.id === ex);
      if (known) addExercise(d, known);
    }
    // What was deleted lately and is here again would come a second time with that delete's Undo.
    const now = new Set([...back.workouts, ...back.plans].map((x) => x.id));
    d.trash = d.trash.filter((t) => !((t.kind === "workout" || t.kind === "plan") && now.has(t.id))).map((t) => (t.kind === "exercise" ? { ...t, gone: t.gone.filter((w) => !now.has(w.id)) } : t));
    return { added, message: `Brought back ${howMany(from, added)}.${all.left ? ` ${all.left} more cannot be read.` : ""}` };
  };
  try {
    return await change(ctx, from.startsWith("month:") && all.workouts.length ? [from.slice(6)] : [], work);
  } catch (e) {
    const { code } = e as { code?: string };
    if (code === "conflict" || code === "not_found") throw e;
    throw refuse("Mini could not save it, so nothing was brought back. The copy is still here.", "conflict");
  }
}

/** A copy as it was kept, for a file of the person's own. */
export async function copyFile(ctx: WorkerCtx, id: unknown): Promise<{ name: string; text: string }> {
  const { from, value } = await copyOf(ctx, id);
  return { name: `workouts-copy-${from.replace("month:", "").replace(/[^\w-]+/g, "-")}.json`, text: JSON.stringify(value, null, 1) };
}
export async function deleteCopy(ctx: WorkerCtx, id: unknown): Promise<{ message: string }> {
  const { key, from } = await copyOf(ctx, id);
  await ctx.cap("storage.kv", "delete", { key });
  return { message: `Deleted the copy: ${whatOf(from)}.` };
}
