// An import before it happens: which exercise of the person's own each one in the file is, which workouts are new and which are
// already here. The preview and the import itself both come from here, so what the person was shown is what is added. Pure.
import { type Exercise, findExact, COMMON, NAME_MAX, nameKey } from "./exercises";
import type { FileItem, FileRead, FileWorkout, Left } from "./fromFile";
import { isWhole, keepSet, type Kind, misfit, partsOf, type SetVals } from "./sets";
import type { Workout } from "./workout";

/** An exercise as the import means it: one there is (with its id), or a new one. */
export interface Meant { id: string; name: string; kind: Kind }
export interface Coming { date: string; time: number | null; name: string; note: string; items: { ex: Meant; sets: SetVals[] }[]; /** What it was in the file, to know it again. */ src: string }
export interface Plan { workouts: Coming[]; known: number; left: Left[]; made: Meant[]; /** Sets that lose a number their exercise has no place for. */ cut: number }

const hash = (text: string): string => {
  const one = (seed: number): string => { let h = seed; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); };
  return `${one(0x811c9dc5)}.${one(0x2f0b4a17)}`;
};
/** The day, the exercises and every number: the same workout again has the same mark. Its name and note may differ, and which sets are warm-ups. */
export const markOf = (date: string, items: readonly { name: string; sets: readonly SetVals[] }[]): string =>
  hash(JSON.stringify([date, items.map((i) => [nameKey(i.name), i.sets.map((s) => { const { w = 0, r = 0, d = 0, t = 0 } = keepSet(s); return [w, r, d, t]; })])]));

/** How the sets of one exercise are written down here: by what most of its numbers say. */
function kindOf(sets: readonly SetVals[]): Kind {
  const has = (k: keyof SetVals): boolean => sets.some((s) => s[k] !== undefined);
  if (has("reps")) return has("weight") ? "weight" : "reps";
  return has("distance") ? "distance" : "time";
}
const only = (kind: Kind, s: SetVals): SetVals => {
  const parts = partsOf(kind), out: SetVals = {};
  if (parts.includes("weight") && s.weight !== undefined) { out.weight = s.weight; if (s.weightUnit) out.weightUnit = s.weightUnit; }
  if (parts.includes("reps") && s.reps !== undefined) out.reps = s.reps;
  if (parts.includes("distance") && s.distance !== undefined) { out.distance = s.distance; if (s.distanceUnit) out.distanceUnit = s.distanceUnit; }
  if (parts.includes("seconds") && s.seconds !== undefined) out.seconds = s.seconds;
  if (s.warmUp) out.warmUp = true;
  return out;
};

const WITH: Record<Kind, string> = { weight: "with weight", reps: "by reps", time: "by time", distance: "by distance" };

/** "Bench Press (Barbell)" is what is called Bench press here. A name that is taken for another kind of numbers gets words after it. */
function meant(own: readonly Exercise[], name: string, sets: readonly SetVals[]): Meant {
  const kind = kindOf(sets), whole = sets.map((s) => only(kind, s)).filter((s) => isWhole(kind, s));
  const fits = (e: Exercise | undefined): e is Exercise => !!e && whole.every((s) => isWhole(e.kind, s) && misfit(e.kind, s) === null);
  const short = name.replace(/ \((?:barbell|bodyweight)\)$/i, "");
  for (const n of new Set([name, short])) {
    const exact = findExact(own, n);
    if (fits(exact)) return exact;
    const usual = COMMON.find((c) => c.also?.some((a) => nameKey(a) === nameKey(n))), there = usual && (own.find((e) => e.id === usual.id) ?? { id: usual.id, name: usual.name, kind: usual.kind });
    if (fits(there)) return there;
  }
  if (!findExact(own, name)) return { id: "", name, kind };
  const other = `${name.slice(0, NAME_MAX - 14).trim()} ${WITH[kind]}`, exact = findExact(own, other);
  return fits(exact) ? exact : { id: "", name: other, kind };
}

export function planImport(file: Pick<FileRead, "workouts" | "left">, own: readonly Exercise[], kept: readonly Workout[]): Plan {
  // What an exercise is, is settled by all of its sets in the file at once.
  const all = new Map<string, FileItem[]>();
  for (const w of file.workouts) for (const i of w.items) { const k = nameKey(i.name), l = all.get(k); if (l) l.push(i); else all.set(k, [i]); }
  const known = new Map<string, Meant>();
  for (const [k, items] of all) known.set(k, meant(own, items[0]?.name ?? "", items.flatMap((i) => i.sets)));

  const nameOf = new Map(own.map((e) => [e.id, e.name])), pool = new Map<string, number[]>(), used = new Set<number>();
  kept.forEach((w, i) => {
    for (const mark of new Set([markOf(w.date, w.items.map((x) => ({ name: nameOf.get(x.ex) ?? "", sets: x.sets }))), ...(w.src ? [w.src] : [])])) { const l = pool.get(mark); if (l) l.push(i); else pool.set(mark, [i]); }
  });
  const plan: Plan = { workouts: [], known: 0, left: [...file.left], made: [], cut: 0 }, made = new Set<Meant>();
  for (const w of file.workouts) {
    const items = w.items.flatMap((i): Coming["items"] => {
      const ex = known.get(nameKey(i.name));
      if (!ex) return [];
      const sets = i.sets.flatMap((s, n) => {
        const kept = only(ex.kind, s);
        if (!isWhole(ex.kind, kept)) { plan.left.push({ line: i.lines[n] ?? w.line, text: i.name, reason: "empty" }); return []; }
        if (misfit(ex.kind, s) !== null) plan.cut++;
        return [kept];
      });
      return sets.length ? [{ ex, sets }] : [];
    });
    if (!items.length) continue;
    const src = markOf(w.date, items.map((i) => ({ name: i.ex.name, sets: i.sets }))), same = pool.get(src)?.find((i) => !used.has(i));
    if (same !== undefined) { used.add(same); plan.known++; continue; }
    for (const i of items) if (!i.ex.id || !nameOf.has(i.ex.id)) made.add(i.ex);
    plan.workouts.push({ date: w.date, time: w.time, name: w.name, note: w.note, items, src });
  }
  plan.made = [...made];
  return plan;
}

export const setsIn = (workouts: readonly Pick<Coming | FileWorkout, "items">[]): number => workouts.reduce((n, w) => n + w.items.reduce((m, i) => m + i.sets.length, 0), 0);
