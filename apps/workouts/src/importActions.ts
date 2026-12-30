// Bringing in workouts from a file, for the worker: what it would add, adding it in steps that each fit in storage, and taking it
// back. Reading a file is fromFile.ts, and matching it with what is here is importPlan.ts.
import { type Found, leftParts } from "@mini/bring/found";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayInWords, monthOf } from "./days";
import { EXERCISES_MAX, nameKey, oneLine } from "./exercises";
import { type FileChoices, type FileRead, type LeftReason, readFile } from "./fromFile";
import { type Coming, planImport, type Plan, setsIn } from "./importPlan";
import { counted, type SetVals, type Units, type WeightUnit } from "./sets";
import { change, eachMonth, type Imported, IMPORTS_MAX, read, refuse, STEP } from "./store";
import { MONTH_MAX, titleOf, type Workout } from "./workout";

export interface FileInput extends FileChoices { text: string }
export interface PreviewOut extends Found {
  from?: string;
  dayFirst: boolean;
  dayExample?: { text: string; date: string };
  asksWeight: boolean;
  weightUnit: WeightUnit;
  asksDistance: boolean;
  distanceUnit: Units["distance"];
}
export interface ImportedOut { id: string; added: number; alreadyHere: number; leftOut: number; message: string; undo?: { action: string; input: Record<string, unknown>; title: string } }
export interface LastImport { id: string; name: string; count: number; at: number }

const REASONS: Record<LeftReason, readonly [string, string]> = {
  date: ["has a date that was not understood", "have a date that was not understood"], future: ["is of a day still to come", "are of a day still to come"], name: ["does not name an exercise", "do not name an exercise"],
  empty: ["has no reps, time or distance", "have no reps, time or distance"], numbers: ["has a number that was not understood", "have a number that was not understood"],
  many: ["is more than one workout can hold", "are more than one workout can hold"],
};
const workoutsWord = (n: number): string => counted(n, "workout");
const SAMPLE = 5;

const choicesOf = (v: Partial<Record<keyof FileChoices, unknown>>): FileChoices => ({
  ...(typeof v.dayFirst === "boolean" ? { dayFirst: v.dayFirst } : {}), ...(v.weightUnit === "kg" || v.weightUnit === "lb" ? { weightUnit: v.weightUnit } : {}), ...(v.distanceUnit === "km" || v.distanceUnit === "mi" ? { distanceUnit: v.distanceUnit } : {}),
});

interface Seen { file: FileRead; plan: Plan; months: string[]; kept: Map<string, number> }
async function see(ctx: WorkerCtx, input: Partial<FileInput> | undefined, now: string): Promise<Seen> {
  const k = await read(ctx), file = readFile(input?.text, now, k.setup.units, choicesOf(input ?? {}));
  if ("help" in file) throw refuse(file.help);
  const months = [...new Set(file.workouts.map((w) => monthOf(w.date)))].sort().reverse(), here: Workout[] = [], kept = new Map<string, number>();
  await eachMonth(ctx, months, (m, workouts) => { here.push(...workouts); kept.set(m, workouts.length); });
  return { file, plan: planImport(file, k.exercises, here), months, kept };
}

const namesWord = (names: readonly string[]): string => (names.length > 6 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", "));

export async function preview(ctx: WorkerCtx, input: FileInput, now: string): Promise<PreviewOut> {
  const { file, plan } = await see(ctx, input, now), { workouts } = plan, days = workouts.map((w) => w.date).sort(), first = days[0] ?? now, last = days[days.length - 1] ?? now, names = plan.made.map((e) => e.name);
  const span = first === last ? dayInWords(first, now) : `from ${dayInWords(first, now)} to ${dayInWords(last, now)}`;
  const behind = [...(file.behind.includes("effort") ? ["how hard a set was (RPE)"] : []), ...(file.behind.includes("rest") ? ["the rest between sets"] : [])];
  return {
    adds: workouts.length, message: workouts.length ? `${workoutsWord(workouts.length)} to add, ${span}, ${counted(setsIn(workouts), "set")} in all.` : "Nothing to add.",
    sample: [...workouts].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, SAMPLE).map((w) => [titleOf(w.name, w.items.map((i) => i.ex.name)), dayInWords(w.date, now), counted(setsIn([w]), "set")]),
    notes: [
      ...(plan.known ? [plan.known === 1 ? "1 workout is already here, so it is not added again." : `${plan.known} workouts are already here, so they are not added again.`] : []),
      ...(names.length ? [`${names.length === 1 ? "New exercise" : `${names.length} new exercises`}: ${namesWord(names)}.`] : []),
      ...(file.warmUps ? [`${file.warmUps === 1 ? "1 warm-up set comes" : `${file.warmUps} warm-up sets come`} along as ${file.warmUps === 1 ? "one, and does" : "such, and do"} not count for a best.`] : []),
      ...(plan.cut ? [`${plan.cut === 1 ? "1 set loses" : `${plan.cut} sets lose`} a number that ${plan.cut === 1 ? "its exercise has" : "their exercises have"} no place for here.`] : []),
      ...(behind.length ? [`What does not come along: ${behind.join(" and ")}.`] : []),
    ],
    ...leftParts(plan.left, REASONS), ...(file.from ? { from: file.from } : {}), dayFirst: file.dayFirst, ...(file.dayExample ? { dayExample: file.dayExample } : {}),
    asksWeight: file.asksWeight, weightUnit: file.weightUnit, asksDistance: file.asksDistance, distanceUnit: file.distanceUnit,
  };
}

/** The moment it began, from the file's own time, else noon: it orders two workouts of one day. */
const momentOf = (w: Pick<Coming, "date" | "time">, i: number): number => new Date(Number(w.date.slice(0, 4)), Number(w.date.slice(5, 7)) - 1, Number(w.date.slice(8, 10)), 0, w.time ?? 720).getTime() + Math.min(i, 999);

export async function run(ctx: WorkerCtx, input: FileInput & { name?: string }, now: string, newId: (kind: string) => string): Promise<ImportedOut> {
  const { file, plan, kept } = await see(ctx, input, now), own = (await read(ctx)).exercises.length;
  if (own + plan.made.length > EXERCISES_MAX) throw refuse(`This file brings ${counted(plan.made.length, "new exercise")}, and there can be up to ${EXERCISES_MAX}. Nothing was added.`, "conflict");
  for (const [m, n] of kept) if (n + plan.workouts.filter((w) => monthOf(w.date) === m).length > MONTH_MAX) throw refuse(`One month would have more than ${MONTH_MAX} workouts, the most it holds. Nothing was added.`, "conflict");

  const id = newId("i"), at = Date.now(), name = oneLine(typeof input.name === "string" ? input.name.slice(0, 1000) : "", 120) || "a file", months = [...new Set(plan.workouts.map((w) => monthOf(w.date)))].sort();
  let done: Imported = { id, name, at, count: 0, months: [], made: [] };
  for (let i = 0; i < months.length; i += STEP) {
    const part = months.slice(i, i + STEP), before = done;
    // Planned again on what is there at the moment of writing, so a workout added meanwhile is not doubled.
    done = await change(ctx, part, (d) => {
      const now = planImport({ workouts: file.workouts.filter((w) => part.includes(monthOf(w.date))), left: [] }, d.exercises, [...d.months.values()].flat()), made = [...before.made];
      const ids = new Map<string, string>();
      const idOf = (e: Coming["items"][number]["ex"]): string => {
        const key = nameKey(e.name), was = d.exercise(e.id)?.id ?? ids.get(key) ?? d.exercises.find((x) => nameKey(x.name) === key && x.kind === e.kind)?.id;
        if (was) return was;
        const fresh = { id: e.id || newId("x"), name: e.name, kind: e.kind };
        d.addExercise(fresh);
        ids.set(key, fresh.id);
        made.push({ id: fresh.id, name: fresh.name });
        return fresh.id;
      };
      now.workouts.forEach((w, n) => { d.put({ id: newId("w"), date: w.date, at: momentOf(w, n), name: w.name, note: w.note, items: w.items.map((x) => ({ ex: idOf(x.ex), sets: x.sets as SetVals[] })), from: id, src: w.src }); });
      const next: Imported = { ...before, count: before.count + now.workouts.length, months: [...before.months, ...part], made };
      if (next.count) d.imports = [next, ...d.imports.filter((x) => x.id !== id)].slice(0, IMPORTS_MAX);
      return next;
    });
  }
  const known = plan.known + plan.workouts.length - done.count;
  const again = known === 0 ? "" : known === 1 ? " 1 workout was here already." : ` ${known} workouts were here already.`;
  return {
    id, added: done.count, alreadyHere: known, leftOut: plan.left.length, message: `${done.count ? `Added ${workoutsWord(done.count)} from ${name}.` : "Nothing was added."}${again}`,
    ...(done.count ? { undo: { action: "workouts.import.undo.v1", input: { id }, title: `Take back the ${workoutsWord(done.count)} from ${name}`.slice(0, 80) } } : {}),
  };
}

export async function takeBack(ctx: WorkerCtx, id: string): Promise<{ removed: number; message: string }> {
  const file = (await read(ctx)).imports.find((f) => f.id === id);
  if (!file) throw refuse("That import can no longer be taken back.", "not_found");
  let removed = 0;
  for (let i = 0; i < file.months.length; i += STEP) {
    removed += await change(ctx, file.months.slice(i, i + STEP), (d) => {
      const gone = [...d.months.values()].flat().filter((w) => w.from === id);
      for (const w of gone) d.take(w);
      return gone.length;
    });
  }
  // The exercises it made go too, but only those that nothing uses and nobody renamed.
  const { used } = await read(ctx), inUse = new Set(Object.values(used).flatMap((m) => Object.keys(m)));
  await change(ctx, [], (d) => {
    for (const p of d.plans) for (const i of p.items) inUse.add(i.ex);
    for (const i of d.current?.items ?? []) inUse.add(i.ex);
    d.exercises = d.exercises.filter((e) => inUse.has(e.id) || !file.made.some((m) => m.id === e.id && m.name === e.name));
    d.imports = d.imports.filter((f) => f.id !== id);
  });
  const stayed = file.count - removed;
  return { removed, message: `Took back ${workoutsWord(removed)} from ${file.name}.${stayed > 0 ? ` ${stayed === 1 ? "1 you changed or deleted since stays as it is" : `${stayed} you changed or deleted since stay as they are`}.` : ""}` };
}

export async function lastImport(ctx: WorkerCtx): Promise<{ last?: LastImport }> {
  const [f] = (await read(ctx)).imports;
  return f ? { last: { id: f.id, name: f.name, count: f.count, at: f.at } } : {};
}
