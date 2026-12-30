// What is kept: workouts, plans, the workout under way, and how each is read from storage again. Something that cannot be read
// is left out, never guessed. Pure.
import { isDay } from "./days";
import type { Exercise } from "./exercises";
import { counted, counting, isBlank, isWhole, keepSet, type Kind, type KeptSet, readKept, type SetVals, setsText, type Units, weightOf } from "./sets";

export const TITLE_MAX = 80, NOTE_MAX = 1000;
/** The most a month, a workout, an exercise in it and the list of plans hold: far above any real use, so one key stays small. */
export const MONTH_MAX = 400, ITEMS_MAX = 60, SETS_MAX = 100, PLANS_MAX = 60;

export interface Item { ex: string; sets: SetVals[] }
/** `at`: when it was written down, which orders two on one day. */
export interface Workout { id: string; date: string; at: number; name: string; note: string; items: Item[];
  /** The import that brought it, until the person edits it. */
  from?: string;
  /** What it was in the file it came from (importPlan.ts), so the same file again is recognised after an edit. */
  src?: string;
}

/** What a plan says about an exercise. Both may be left open: then the last time counts. */
export interface Target { sets?: number; each?: SetVals }
export interface PlanItem extends Target { ex: string }
export interface Plan { id: string; name: string; items: PlanItem[] }

/** A set in the making. `was`: what it held before it was cleared, offered again. */
export interface OpenSet { v: SetVals; was?: SetVals }
export interface OpenItem { key: string; ex: string; target?: Target; sets: OpenSet[] }
/** The workout under way. `rev` goes up with every save, so two windows never overwrite each other unseen. */
export interface UnderWay { id: string; rev: number; date: string; startedAt: number; name: string; note: string; items: OpenItem[]; /** When the rest after the last set is over (ms), how long it is, and the exercise it comes after. */ rest?: { ends: number; seconds: number; ex?: string } }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const some = <T>(l: readonly (T | null)[]): T[] => l.filter((x): x is T => x !== null);

// ------------------------------------------------------------------ storage

interface KeptWorkout { id: string; date: string; at: number; name?: string; note?: string; from?: string; src?: string; items: { ex: string; s: KeptSet[] }[] }

export const keepWorkout = (w: Workout): KeptWorkout => ({ id: w.id, date: w.date, at: w.at, ...(w.name ? { name: w.name } : {}), ...(w.note ? { note: w.note } : {}), ...(w.from ? { from: w.from } : {}), ...(w.src ? { src: w.src } : {}), items: w.items.map((i) => ({ ex: i.ex, s: i.sets.map(keepSet) })) });

export function readWorkout(v: unknown): Workout | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !isDay(v.date)) return null;
  const items = some(list(v.items).map((i) => {
    if (!isObj(i) || typeof i.ex !== "string" || !i.ex) return null;
    const sets = some(list(i.s).map(readKept));
    return sets.length ? { ex: i.ex, sets } : null;
  }));
  return items.length ? { id: v.id, date: v.date, at: typeof v.at === "number" ? v.at : 0, name: text(v.name, TITLE_MAX), note: text(v.note, NOTE_MAX), ...(typeof v.from === "string" ? { from: v.from } : {}), ...(typeof v.src === "string" ? { src: v.src } : {}), items } : null;
}

export const newestFirst = (a: { date: string; at: number }, b: { date: string; at: number }): number => (a.date === b.date ? b.at - a.at : a.date < b.date ? 1 : -1);
export const readMonth = (v: unknown, month: string): Workout[] => some(list(isObj(v) ? v.items : null).map(readWorkout)).filter((w) => w.date.startsWith(month)).sort(newestFirst);

function readTarget(v: Json): Target {
  const each = isObj(v.each) ? readKept(v.each) : null;
  return { ...(typeof v.sets === "number" && Number.isInteger(v.sets) && v.sets > 0 && v.sets <= SETS_MAX ? { sets: v.sets } : {}), ...(each ? { each } : {}) };
}
export const keepPlan = (p: Plan): unknown => ({ id: p.id, name: p.name, items: p.items.map((i) => ({ ex: i.ex, ...(i.sets ? { sets: i.sets } : {}), ...(i.each ? { each: keepSet(i.each) } : {}) })) });
export function readPlans(v: unknown): Plan[] {
  return some(list(isObj(v) ? v.items : null).map((p) => {
    if (!isObj(p) || typeof p.id !== "string" || !p.id || typeof p.name !== "string" || !p.name) return null;
    return { id: p.id, name: p.name.slice(0, TITLE_MAX), items: some(list(p.items).map((i) => (isObj(i) && typeof i.ex === "string" && i.ex ? { ex: i.ex, ...readTarget(i) } : null))) };
  }));
}

export const keepUnderWay = (u: UnderWay): unknown => ({
  v: 1, ...u, items: u.items.map((i) => ({ key: i.key, ex: i.ex, ...(i.target ? { target: { ...i.target, ...(i.target.each ? { each: keepSet(i.target.each) } : {}) } } : {}), sets: i.sets.map((s) => ({ v: keepSet(s.v), ...(s.was ? { was: keepSet(s.was) } : {}) })) })),
});
export function readUnderWay(v: unknown): UnderWay | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !isDay(v.date)) return null;
  const rest = isObj(v.rest) && typeof v.rest.ends === "number" && typeof v.rest.seconds === "number" ? { ends: v.rest.ends, seconds: v.rest.seconds, ...(typeof v.rest.ex === "string" ? { ex: v.rest.ex } : {}) } : undefined;
  return {
    id: v.id, rev: typeof v.rev === "number" ? v.rev : 0, date: v.date, startedAt: typeof v.startedAt === "number" ? v.startedAt : 0, name: text(v.name, TITLE_MAX), note: text(v.note, NOTE_MAX), ...(rest ? { rest } : {}),
    items: some(list(v.items).map((i, n) => {
      if (!isObj(i) || typeof i.ex !== "string" || !i.ex) return null;
      const target = isObj(i.target) ? readTarget(i.target) : {};
      return { key: typeof i.key === "string" && i.key ? i.key : `i${n}`, ex: i.ex, ...(target.sets || target.each ? { target } : {}), sets: list(i.sets).map((s) => { const was = isObj(s) ? readKept(s.was) : null; return { v: (isObj(s) && readKept(s.v)) || {}, ...(was ? { was } : {}) }; }) };
    })),
  };
}

// ------------------------------------------------------------------ words

/** Names on one line: "Bench press, Row and 3 more". */
export function someOf(names: readonly string[], most = 3): string {
  return names.length > most + 1 ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", ");
}
/** The name the person gave it, or else what it was made of. */
export const titleOf = (name: string, exercises: readonly string[]): string => name || someOf([...new Set(exercises)]) || "Workout";

/** "3 × 8", "3 sets", "8 reps", "3 × 45 s", "5 km": what a plan says of one exercise, or "". */
export function targetText(kind: Kind, t: Target | undefined, units: Units): string {
  const each = !t?.each ? "" : kind === "weight" || kind === "reps" ? String(t.each.reps ?? "") : setsText(kind, [t.each], units);
  if (!t?.sets) return each && (kind === "weight" || kind === "reps") ? counted(Number(each), "rep") : each;
  return each ? (t.sets === 1 && kind === "distance" ? each : `${t.sets} × ${each}`) : counted(t.sets, "set");
}

// ------------------------------------------------------------------ writing sets down

/** The last time an exercise was done. */
export interface Last { date: string; sets: SetVals[] }
const FIRST_ROWS: Record<Kind, number> = { weight: 3, reps: 3, time: 1, distance: 1 };
/** The empty sets an exercise begins with: the warm-ups of last time, then as many as planned, or as last time, or a few. */
export function firstSets(kind: Kind, target?: Target, last?: Last): OpenSet[] {
  const warm = counting(last?.sets ?? [], true).length, count = target?.sets ?? (counting(last?.sets ?? []).length || (warm ? 0 : FIRST_ROWS[kind]));
  return [...Array.from({ length: warm }, (): OpenSet => ({ v: { warmUp: true } })), ...Array.from({ length: Math.min(count, SETS_MAX - warm) }, (): OpenSet => ({ v: {} }))];
}

/** The set as a warm-up, or as one that counts. */
export const asWarmUp = ({ warmUp: _was, ...s }: SetVals, warm: boolean): SetVals => (warm ? { ...s, warmUp: true } : s);
/** Which set of last time stands beside set `i`: a warm-up beside a warm-up, the first that counts beside the first that counts. */
export function besides(sets: readonly OpenSet[], i: number, last?: Last): SetVals | undefined {
  const warm = !!sets[i]?.v.warmUp;
  return counting(last?.sets ?? [], warm)[counting(sets.slice(0, i).map((s) => s.v), warm).length];
}
/** What the row of set `i` is called: the ones that count are numbered, a warm-up is not. */
export const numberOf = (sets: readonly OpenSet[], i: number): number => counting(sets.slice(0, i + 1).map((s) => s.v)).length;

/** Last time's set `i` at today's weight: the sets that had one weight last time have one weight today too, so a new weight is typed once. */
function atTodaysWeight(sets: readonly OpenSet[], i: number, last: Last | undefined): SetVals | undefined {
  const then = last?.sets[i];
  if (!then || then.weight === undefined) return undefined;
  for (let n = i - 1; n >= 0; n--) {
    const was = last?.sets[n], now = sets[n]?.v;
    if (!was || weightOf(was) !== weightOf(then)) return undefined;
    if (now && isWhole("weight", now)) return now.weight === undefined || weightOf(now) === weightOf(was) ? undefined : { ...then, weight: now.weight, ...(now.weightUnit ? { weightUnit: now.weightUnit } : {}) };
  }
  return undefined;
}
/** What one press writes down for set `i`: what stood there before, else the same set last time, else the set before it, else the plan. */
export function offered(kind: Kind, item: Pick<OpenItem, "sets" | "target">, at: number, before?: Last): SetVals | null {
  // Only sets of its own sort: what was lifted to get warm says nothing of the sets that count, nor the other way round.
  const warm = !!item.sets[at]?.v.warmUp, sets = item.sets.filter((s) => !!s.v.warmUp === warm), i = item.sets.slice(0, at).filter((s) => !!s.v.warmUp === warm).length;
  const last = before && { ...before, sets: counting(before.sets, warm) };
  const found = [item.sets[at]?.was, kind === "weight" ? atTodaysWeight(sets, i, last) : undefined, last?.sets[i], sets[i - 1]?.v, last?.sets[last.sets.length - 1], warm ? undefined : item.target?.each].find((s) => s && isWhole(kind, s));
  return found ? asWarmUp(found, warm) : null;
}
/** The set with what is missing in it taken from what is offered. A number that was typed stays. */
export function filled(kind: Kind, v: SetVals, from: SetVals | null): SetVals {
  if (!from) return v;
  // Time without a distance is a whole set, so nothing is added to a run that has one of the two.
  return kind === "distance" && !isBlank(v) ? v : { ...from, ...v };
}

/** A pool and a rowing machine count in metres, and so does anything that was written down in metres before. */
const IN_METRES = new Set(["swim", "rowing-machine"]);
export function metresFor(ex: string, sets: readonly SetVals[]): boolean {
  const known = sets.find((s) => s.distance !== undefined);
  return known ? known.distanceUnit === "m" : IN_METRES.has(ex);
}

/** The sets that are written down, and how many were begun but have no reps or time. */
export function doneItems(items: readonly OpenItem[], kindOf: (ex: string) => Kind | undefined): { items: Item[]; begun: number } {
  let begun = 0;
  const out: Item[] = [];
  for (const i of items) {
    const kind = kindOf(i.ex), sets = i.sets.map((s) => s.v).filter((v) => { const ok = !!kind && isWhole(kind, v); if (!ok && !isBlank(v)) begun++; return ok; });
    if (sets.length) out.push({ ex: i.ex, sets });
  }
  return { items: out, begun };
}

/** The sets written down and all there are: "4 of 11 sets". */
export function progress(items: readonly OpenItem[], kindOf: (ex: string) => Kind | undefined): string {
  const sets = items.flatMap((i) => { const kind = kindOf(i.ex); return kind ? i.sets.map((s) => isWhole(kind, s.v)) : []; }), done = sets.filter(Boolean).length;
  return done ? `${done} of ${counted(sets.length, "set")}` : "";
}

export const nameIn = (exercises: readonly Exercise[], id: string): string => exercises.find((e) => e.id === id)?.name ?? "Exercise";
