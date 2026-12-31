// The actions of Workouts. The one place that writes: the view, the launcher and the Agent all come through here, so they
// follow the same rules. The rules themselves are in the pure modules beside this file; storage is in store.ts.
import { type LinkedItem, linkedItems, mineKey, parseLinkedAsk, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { findScreen, FOUND_WORKOUTS, type PlanOut, planOut, recentText, savedWords, startScreen, weekWidget, workoutOut, type WorkoutOut, cursorOf, thisWeek } from "./answers";
import { addExercise, bringBack, copyFile, type CopyOut, deleteCopy, listCopies } from "./copies";
import { toCsv } from "./csv";
import { addDays, dayOf, dayTitle, isDay, monthOf, onDay } from "./days";
import { type FileInput, type ImportedOut, type LastImport, lastImport, preview, type PreviewOut, run, takeBack as takeBackImport } from "./importActions";
import { byName, COMMON, type Exercise, findExact, isRest, meantBy, NAME_MAX, nameKey, oneLine, REST_MAX, STARTERS } from "./exercises";
import { type Best, bests, type Entry } from "./history";
import { LINE_MAX, readLine } from "./line";
import { checkSet, counted, isBlank, isKind, isWhole, KIND_WORDS, type Kind, misfit, type SetVals, timeWords, type Units } from "./sets";
import { change, changeCurrent, type Draft, eachMonth, type Kept, lastDays, lastTimes, listMonths, lookFor, monthsWith, read, refuse, isWeekStart, REWRITE_STEP, type Setup, type Trashed } from "./store";
import { doneItems, firstSets, ITEMS_MAX, type Item, type Last, nameIn, newestFirst, NOTE_MAX, type OpenItem, type Plan, type PlanItem, PLANS_MAX, SETS_MAX, type Target, titleOf, TITLE_MAX, type UnderWay, type Workout } from "./workout";

/** One of this app's own actions that takes a change back, for the launcher's Undo (docs/CONTRACT.md, "Undo from the bar"). */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Saved { workout: WorkoutOut; message: string; undo?: Undo }
/** `already`: it was there, asked for again by an assistant, and nothing was added. */
export type Added = Omit<Saved, "undo"> & { undo: Undo | null; already?: true };
export interface Done { message: string; undo?: Undo }

export interface ItemInput { id?: string; name?: string; kind?: Kind; sets: SetVals[] }
export interface PlanItemInput extends Target { id?: string; name?: string; kind?: Kind }
export interface ExerciseOut extends Exercise { last?: string }
export interface HistoryOut { exercise: Exercise; count: number; best: Best[]; entries: { workout: string; date: string; sets: SetVals[]; text: string }[]; text: string }
export interface SetupOut { weightUnit: Units["weight"]; distanceUnit: Units["distance"]; restSeconds: number; decided: boolean; /** 1 for Monday to 7 for Sunday. */ weekStart: number }
export interface LastOut extends Last { exercise: string }
export interface CurrentOut { current: UnderWay | null; exercises: Exercise[]; last: LastOut[] }

export type Actions = {
  "workouts.log.v1": { input: { text?: string; date?: string; name?: string; note?: string; exercises?: ItemInput[] }; output: Added };
  "workouts.recent.v1": { input: { limit?: number; before?: string }; output: { workouts: WorkoutOut[]; thisWeek: number; next?: string; text: string } };
  "workouts.days.v1": { input: Record<string, never>; output: { days: { date: string; workouts: number }[] } };
  "workouts.get.v1": { input: { id: string }; output: { workout: WorkoutOut } };
  "workouts.update.v1": { input: { id: string; date?: string; name?: string; note?: string; exercises?: ItemInput[]; expected?: Record<string, unknown> }; output: Saved };
  "workouts.delete.v1": { input: { id: string; /** The ids of exercises that came to the list with it: they go too, unless something uses them by now. */ alsoExercises?: string[] }; output: Saved };
  "workouts.restore.v1": { input: { id: string }; output: Done };
  "workouts.exercise.list.v1": { input: Record<string, never>; output: { exercises: ExerciseOut[] } };
  "workouts.exercise.history.v1": { input: { id?: string; name?: string; limit?: number }; output: HistoryOut };
  "workouts.exercise.save.v1": { input: { id?: string; name?: string; kind?: Kind; /** null: the usual one again. */ restSeconds?: number | null; expected?: Record<string, unknown> }; output: { exercise: Exercise; message: string; undo?: Undo } };
  "workouts.exercise.delete.v1": { input: { id?: string; name?: string }; output: Done };
  "workouts.plan.list.v1": { input: Record<string, never>; output: { plans: PlanOut[]; text: string } };
  "workouts.plan.save.v1": { input: { id?: string; name?: string; exercises?: PlanItemInput[]; expected?: Record<string, unknown> }; output: { plan: PlanOut; message: string; undo: Undo } };
  "workouts.plan.delete.v1": { input: { id?: string; name?: string }; output: Done };
  "workouts.plan.order.v1": { input: { ids: string[] }; output: { plans: PlanOut[] } };
  "workouts.start.v1": { input: { plan?: string; starter?: string; workout?: string }; output: CurrentOut };
  "workouts.current.get.v1": { input: Record<string, never>; output: CurrentOut };
  "workouts.current.save.v1": { input: { current: UnderWay }; output: { rev: number } };
  "workouts.finish.v1": { input: Record<string, never>; output: Saved & { leftOut: number } };
  "workouts.discard.v1": { input: Record<string, never>; output: Done };
  "workouts.last.v1": { input: { exercises: string[]; upTo?: string; except?: string }; output: { last: LastOut[] } };
  "workouts.setup.get.v1": { input: Record<string, never>; output: SetupOut };
  "workouts.setup.set.v1": { input: { weightUnit?: Units["weight"]; distanceUnit?: Units["distance"]; restSeconds?: number; guess?: boolean; weekStart?: number }; output: SetupOut };
  "workouts.export.v1": { input: Record<string, never>; output: { name: string; csv: string; rows: number; workouts: number } };
  "workouts.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "workouts.copy.list.v1": { input: Record<string, never>; output: { copies: CopyOut[] } };
  "workouts.copy.restore.v1": { input: { id: string }; output: { added: number; message: string } };
  "workouts.copy.file.v1": { input: { id: string }; output: { name: string; text: string } };
  "workouts.copy.delete.v1": { input: { id: string }; output: { message: string } };
  "workouts.import.preview.v1": { input: FileInput; output: PreviewOut };
  "workouts.import.v1": { input: FileInput & { name?: string }; output: ImportedOut };
  "workouts.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "workouts.import.last.v1": { input: Record<string, never>; output: { last?: LastImport } };
  "workouts.launcher.start.v1": { input: Record<string, never>; output: LauncherAnswer };
  "workouts.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "workouts.widget.week.v1": { input: Record<string, never>; output: WidgetData };
};

const RECENT = 20, RECENT_MAX = 200, HISTORY = 20, HISTORY_MAX = 2000;
/** Workouts the widget and the plans' "last done" look back on. */
const GLANCE_MONTHS = 2;
/** The days another app hears of, today with them. */
const DAYS_TOLD = 7;

const today = (): string => dayOf(new Date());
/** Asked by an assistant. The same asked for twice is there once then; a person who types it twice gets two. */
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
/** Everything a person would read on it. */
const plain = (w: Workout): string => JSON.stringify([w.date, w.name, w.note, w.items.map((i) => [i.ex, i.sets.map((s) => Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)))])]);
const newId = (kind: string): string => `${kind}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
const howMany = (v: unknown, usual: number, most: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(most, Math.max(1, Math.floor(v))) : usual);
const gone = (what: string): Error => refuse(`That ${what} is not here any more.`, "not_found");

function textOf(v: unknown, field: string, max: number, lines = false): string {
  if (typeof v !== "string") throw refuse(`${field} must be text.`);
  const t = lines ? v.replace(/[^\S\n]+/g, " ").trim() : oneLine(v, max + 1);
  if (t.length > max) throw refuse(`${field} can be up to ${max} characters.`);
  return t;
}
function idOf(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw refuse("id is needed: workouts.recent.v1 gives the id of each workout.");
  return v.trim();
}
function dayGiven(v: unknown): string {
  if (!isDay(v)) throw refuse("date must be a real day written like 2026-12-03.");
  if (v > today()) throw refuse("That day is still to come. Only what was done is written down here.");
  return v;
}

// ------------------------------------------------------------------ exercises by name

/** The person's own exercise, joined to their list when it is new to it. */
function ensure(d: Draft, e: { id?: string; name?: string; kind?: Kind }, sets: readonly SetVals[] = []): Exercise {
  const own = e.id === undefined ? undefined : d.exercise(e.id);
  if (own) return own;
  if (e.id !== undefined && e.name === undefined) {
    const common = COMMON.find((c) => c.id === e.id);
    if (!common) throw refuse(`There is no exercise with the id ${e.id}. workouts.exercise.list.v1 gives each id.`, "not_found");
    return join(d, { id: common.id, name: common.name, kind: common.kind });
  }
  const name = textOf(e.name ?? "", "name", NAME_MAX);
  if (!name) throw refuse("Give the exercise a name, like Bench press.");
  if (e.kind !== undefined && !isKind(e.kind)) throw refuse("kind must be weight, reps, time or distance.");
  const fits = (k: Kind): boolean => (e.kind === undefined ? sets.every((s) => misfit(k, s) === null && isWhole(k, s)) : k === e.kind);
  const found = meantBy(d.exercises, name, fits);
  if (found) return join(d, found);
  const first = sets[0], kind = e.kind ?? (!first ? "weight" : sets.some((s) => s.weight !== undefined) ? "weight" : first.distance !== undefined ? "distance" : first.reps !== undefined ? "reps" : "time");
  return join(d, { id: "", name, kind });
}
function join(d: Draft, e: Exercise): Exercise {
  const there = d.exercise(e.id) ?? d.exercises.find((x) => nameKey(x.name) === nameKey(e.name));
  if (there) return there;
  const made = { id: e.id || newId("x"), name: e.name, kind: e.kind };
  d.addExercise(made);
  return made;
}
/** What a deleted exercise is called by now, for sets that come back: itself, the one that took its name and is written down in the same way, or
 *  itself again beside that one. Sets are never left with an exercise that is not in the list. */
function again(d: Draft, e: Exercise): string {
  const there = d.exercise(e.id) ?? d.exercises.find((x) => nameKey(x.name) === nameKey(e.name) && x.kind === e.kind);
  if (!there) addExercise(d, e);
  return there?.id ?? e.id;
}
/** The same for one that is only known by its id: it was deleted after what comes back now. */
function known(d: Draft, id: string): string {
  if (d.exercise(id)) return id;
  const gone = d.trash.find((t) => t.kind === "exercise" && t.id === id), e = gone?.kind === "exercise" ? gone.exercise : COMMON.find((c) => c.id === id);
  return e ? again(d, { id: e.id, name: e.name, kind: e.kind, ...("restSeconds" in e && isRest(e.restSeconds) ? { restSeconds: e.restSeconds } : {}) }) : id;
}
/** Years of an exercise do not fit in one write, so they go and come back some months at a time. At least one step, for its plans. */
const stepsOf = (months: readonly string[]): string[][] => Array.from({ length: Math.max(1, Math.ceil(months.length / REWRITE_STEP)) }, (_, i) => months.slice(i * REWRITE_STEP, (i + 1) * REWRITE_STEP));
/** Brings a deleted exercise back with its sets. What is not back yet stays where it can be asked for again. */
async function exerciseBack(ctx: WorkerCtx, t: Extract<Trashed, { kind: "exercise" }>): Promise<Done> {
  const steps = stepsOf([...new Set([...t.gone, ...t.taken].map((w) => monthOf(w.date)))].sort());
  let done: Done = { message: "" };
  for (const months of steps) {
    done = await change(ctx, months, (d) => {
      const back = d.fromTrash(t.id);
      if (back?.kind !== "exercise") throw refuse("That can no longer be brought back.", "not_found");
      const ex = again(d, back.exercise), here = (w: { date: string }): boolean => months.includes(monthOf(w.date)), rest = { gone: back.gone.filter((w) => !here(w)), taken: back.taken.filter((p) => !here(p)) };
      for (const w of back.gone.filter(here)) d.put({ ...w, items: w.items.map((i) => ({ ...i, ex })) });
      for (const p of back.taken.filter(here)) { const w = d.find(p.workout); if (w) d.replace(w, { ...w, items: [...w.items.slice(0, p.index), { ex, sets: p.sets }, ...w.items.slice(p.index)] }); }
      if (rest.gone.length || rest.taken.length) d.trash = [{ ...back, ...rest }, ...d.trash];
      else for (const p of back.plans) { const plan = d.plans.find((x) => x.id === p.id); if (plan) plan.items.splice(p.index, 0, { ...p.item, ex }); }
      return { message: `Brought back ${d.exercise(ex)?.name ?? back.exercise.name}.` };
    });
  }
  return done;
}
const withKnown = <I extends { ex: string }>(d: Draft, items: readonly I[]): I[] => items.map((i) => ({ ...i, ex: known(d, i.ex) }));

function setsGiven(v: unknown, units: Units): SetVals[] {
  if (!Array.isArray(v) || !v.length) throw refuse("Each exercise needs sets, like [{\"weight\": 60, \"reps\": 8}].");
  if (v.length > SETS_MAX) throw refuse(`An exercise can have up to ${SETS_MAX} sets.`);
  return v.map((s) => { const ok = checkSet(s, units); if (typeof ok === "string") throw refuse(ok); return ok; });
}
function itemsGiven(d: Draft, v: unknown): Item[] {
  if (!Array.isArray(v) || !v.length) throw refuse("exercises needs at least one exercise with its sets.");
  if (v.length > ITEMS_MAX) throw refuse(`A workout can have up to ${ITEMS_MAX} exercises.`);
  return (v as ItemInput[]).map((i) => {
    const sets = setsGiven(i?.sets, d.setup.units), e = ensure(d, i, sets);
    for (const s of sets) {
      const extra = misfit(e.kind, s);
      if (extra) throw refuse(`${e.name} is written down as ${KIND_WORDS[e.kind].toLowerCase()}, so ${extra} ${extra === "reps" ? "do" : "does"} not fit.`);
      if (!isWhole(e.kind, s)) throw refuse(`${e.name} needs ${e.kind === "time" ? "seconds" : e.kind === "distance" ? "a distance or seconds" : "reps"} in every set.`);
    }
    return { ex: e.id, sets };
  });
}

// ------------------------------------------------------------------ helpers around storage

/** The units are a guess until the person says one: a kilogram or a kilometre they typed says it, for all that is shown. Kilograms where
 *  pounds were the guess say kilometres too, since the guess was the United States. A distance says nothing about weights (many run 5 km and
 *  lift pounds), so with one alone it stays a guess. */
function typedUnits(setup: Setup, w: Workout): Setup {
  if (setup.decided) return setup;
  const sets = w.items.flatMap((i) => i.sets), { units } = setup;
  const weight = sets.find((s) => s.weightUnit && s.weightUnit !== units.weight)?.weightUnit ?? units.weight;
  const typed = sets.map((s) => s.distanceUnit).filter((u): u is Units["distance"] => u === "km" || u === "mi");
  const distance = typed.find((u) => u !== units.distance) ?? typed[0] ?? (weight === "kg" && units.weight === "lb" ? "km" : units.distance);
  return weight === units.weight && distance === units.distance ? setup : { ...setup, units: { weight, distance }, decided: weight !== units.weight };
}
const out = (d: Pick<Draft, "exercises" | "setup">, w: Workout): WorkoutOut => workoutOut(w, d.exercises, d.setup.units);
const plansOut = (d: Pick<Draft, "exercises" | "setup" | "plans">): PlanOut[] => d.plans.map((p) => planOut(p, d.exercises, d.setup.units));
const setupOut = (s: Setup): SetupOut => ({ weightUnit: s.units.weight, distanceUnit: s.units.distance, restSeconds: s.rest, decided: s.decided, weekStart: s.week });
const lastOut = (last: ReadonlyMap<string, Last>): LastOut[] => [...last].map(([exercise, l]) => ({ exercise, ...l }));

/** The workouts of the last months that have any, newest first. */
async function recent(ctx: WorkerCtx, enough: number, before?: string): Promise<{ workouts: Workout[]; more: boolean }> {
  const found: Workout[] = [], from = before ? monthOf(before) : "", months = (await listMonths(ctx)).filter((m) => !from || m <= from);
  await eachMonth(ctx, months, (_m, workouts) => { found.push(...workouts.filter((w) => !before || newestFirst(cursorAt(before), w) < 0)); return found.length > enough; }, GLANCE_MONTHS);
  return { workouts: found.slice(0, enough), more: found.length > enough };
}
function cursorAt(v: string): { date: string; at: number } {
  const at = Number(v.slice(11));
  if (!isDay(v.slice(0, 10)) || !Number.isFinite(at)) throw refuse("before must be the next that the last answer gave.");
  return { date: v.slice(0, 10), at };
}

async function current(ctx: WorkerCtx, kept?: Kept): Promise<CurrentOut> {
  const k = kept ?? await read(ctx), c = k.current;
  if (!c) return { current: null, exercises: [], last: [] };
  const ids = [...new Set(c.items.map((i) => i.ex))];
  return { current: c, exercises: k.exercises.filter((e) => ids.includes(e.id)), last: lastOut(await lastTimes(ctx, k.used, ids)) };
}
const namedPlan = (d: Pick<Draft, "plans">, input: { id?: string; name?: string } | undefined): Plan => {
  if (input?.id === undefined && !input?.name) throw refuse("Say which plan, by id or name.");
  if (input.id !== undefined) { const p = d.plans.find((x) => x.id === input.id); if (!p) throw gone("plan"); return p; }
  const key = nameKey(String(input.name)), same = d.plans.filter((p) => nameKey(p.name) === key), near = same.length ? same : d.plans.filter((p) => nameKey(p.name).includes(key));
  if (near.length === 1 && near[0]) return near[0];
  throw refuse(near.length ? `“${input.name}” fits ${counted(near.length, "plan")}: ${near.slice(0, 5).map((p) => p.name).join(", ")}. Say which one.` : `There is no plan called “${input.name}”.`, "not_found");
};
function namedExercise(d: Pick<Draft, "exercises">, input: { id?: string; name?: string } | undefined): Exercise {
  if (input?.id === undefined && !input?.name) throw refuse("Say which exercise, by id or name.");
  const found = input.id === undefined ? byName(d.exercises, String(input.name)) : d.exercises.find((e) => e.id === input.id);
  if (!found) throw gone("exercise");
  if (typeof found === "string") throw refuse(found, "not_found");
  return found;
}
const takeBack = (id: string, what: string): Undo => ({ action: "workouts.restore.v1", input: { id }, title: `Bring back ${what}`.slice(0, 80) });

function targetGiven(kind: Kind, i: PlanItemInput, units: Units): Target {
  const t: Target = {};
  if (i.sets !== undefined) {
    if (typeof i.sets !== "number" || !Number.isInteger(i.sets) || i.sets < 1 || i.sets > SETS_MAX) throw refuse(`sets must be a whole number from 1 to ${SETS_MAX}.`);
    t.sets = i.sets;
  }
  if (i.each !== undefined) {
    const each = checkSet(i.each, units);
    if (typeof each === "string") throw refuse(each);
    // A plan never says how heavy: that comes from the last time.
    delete each.weight;
    delete each.weightUnit;
    const extra = misfit(kind, each);
    if (extra) throw refuse(`This exercise is written down as ${KIND_WORDS[kind].toLowerCase()}, so ${extra} ${extra === "reps" ? "do" : "does"} not fit in its plan.`);
    if (!isBlank(each)) t.each = each;
  }
  return t;
}

/** The workout under way, as the view sends it. */
function underWayGiven(v: unknown, units: Units, exercises: readonly Exercise[]): UnderWay {
  const u = v as UnderWay | undefined;
  if (typeof u !== "object" || u === null || !Array.isArray(u.items) || typeof u.id !== "string" || typeof u.rev !== "number") throw refuse("current must be the workout that workouts.current.get.v1 gave, with what changed.");
  if (u.items.length > ITEMS_MAX) throw refuse(`A workout can have up to ${ITEMS_MAX} exercises.`);
  const one = (s: SetVals): SetVals => { const ok = checkSet(s ?? {}, units); if (typeof ok === "string") throw refuse(ok); return ok; };
  const { rest } = u, now = today();
  return {
    id: u.id, rev: u.rev, date: isDay(u.date) && u.date <= now ? u.date : now, startedAt: typeof u.startedAt === "number" ? u.startedAt : Date.now(), name: textOf(u.name ?? "", "name", TITLE_MAX), note: textOf(u.note ?? "", "note", NOTE_MAX, true),
    ...(rest && typeof rest.ends === "number" && typeof rest.seconds === "number" ? { rest: { ends: rest.ends, seconds: rest.seconds, ...(typeof rest.ex === "string" ? { ex: rest.ex } : {}) } } : {}),
    items: u.items.filter((i) => exercises.some((e) => e.id === i.ex)).map((i, n): OpenItem => {
      if (!Array.isArray(i.sets) || i.sets.length > SETS_MAX) throw refuse(`An exercise can have up to ${SETS_MAX} sets.`);
      return { key: String(i.key || `i${n}`), ex: i.ex, ...(i.target ? { target: i.target } : {}), sets: i.sets.map((s) => ({ v: one(s?.v), ...(s?.was ? { was: one(s.was) } : {}) })) };
    }),
  };
}

/** An undo leaves alone what was changed again since. */
function asLeft(what: string, expected: unknown, now: object): void {
  if (!isStill(expected, now)) throw refuse(`${what} was changed again since, so it was left as it is.`, "conflict");
}

export default defineWorker<Actions>({
  async "workouts.log.v1"(input, ctx) {
    const now = today();
    if (input?.text === undefined && input?.exercises === undefined) throw refuse("Give text like “ran 5 km in 28 min”, or exercises with their sets.");
    if (typeof input.text === "string" && input.text.trim().length > LINE_MAX) throw refuse(`That is too long for one workout. Write down up to ${LINE_MAX} characters.`);
    const line = input.text === undefined ? null : textOf(input.text, "text", LINE_MAX, true);
    const kept = await read(ctx);
    const first = line === null ? null : readLine(line, kept.exercises, kept.setup.units, now);
    if (first && !first.ok) throw refuse(first.help);
    const date = input.date === undefined ? (first?.ok ? first.date : now) : dayGiven(input.date);
    return change<Added>(ctx, [monthOf(date)], (d) => {
      const said = line === null ? null : readLine(line, d.exercises, d.setup.units, now);
      if (said && !said.ok) throw refuse(said.help);
      const had = new Set(d.exercises.map((e) => e.id)), items = [...(said?.items.map((i) => ({ ex: join(d, i.exercise).id, sets: i.sets })) ?? []), ...(input.exercises === undefined ? [] : itemsGiven(d, input.exercises))];
      const w: Workout = { id: newId("w"), date, at: Date.now(), name: input.name === undefined ? "" : textOf(input.name, "name", TITLE_MAX), note: input.note === undefined ? said?.note ?? "" : textOf(input.note, "note", NOTE_MAX, true), items };
      const there = assists(ctx) ? d.months.get(monthOf(date))?.find((x) => plain(x) === plain(w)) : undefined;
      if (there) return { workout: out(d, there), message: "That workout is written down already.", already: true, undo: null };
      d.put(w);
      const shown = d.setup.units;
      d.setup = typedUnits(d.setup, w);
      // What is in the list already changes with it, so it is said there; the first line just shows what was typed.
      const { weight, distance } = d.setup.units, turned = [...(weight !== shown.weight ? [`weights show in ${weight}`] : []), ...(distance !== shown.distance ? [`distances show in ${distance}`] : [])].join(" and ");
      const other = turned && Object.keys(kept.used).length ? ` ${turned.charAt(0).toUpperCase()}${turned.slice(1)} now.` : "";
      const workout = out(d, w), came = d.exercises.filter((e) => !had.has(e.id)).map((e) => e.id);
      return { workout, message: savedWords("Added", workout, now) + other, undo: { action: "workouts.delete.v1", input: { id: w.id, ...(came.length ? { alsoExercises: came } : {}) }, title: `Take back ${workout.title}`.slice(0, 80) } };
    });
  },

  async "workouts.recent.v1"(input, ctx) {
    const now = today(), limit = howMany(input?.limit, RECENT, RECENT_MAX);
    const [k, r] = await Promise.all([read(ctx), recent(ctx, limit, input?.before)]);
    const workouts = r.workouts.map((w) => out(k, w)), last = r.workouts[r.workouts.length - 1];
    return { workouts, thisWeek: thisWeek(workouts, now, k.setup.week).length, ...(r.more && last ? { next: cursorOf(last) } : {}), text: recentText(workouts, now) };
  },

  /** What is under way is not done yet, so it does not count. */
  async "workouts.days.v1"(_input, ctx) {
    const now = today(), days = Array.from({ length: DAYS_TOLD }, (_, i) => ({ date: addDays(now, -i), workouts: 0 }));
    await eachMonth(ctx, [...new Set(days.map((d) => monthOf(d.date)))], (_m, workouts) => { for (const d of days) d.workouts += workouts.filter((w) => w.date === d.date).length; });
    return { days };
  },

  async "workouts.get.v1"(input, ctx) {
    const id = idOf(input?.id), [k, w] = await Promise.all([read(ctx), lookFor(ctx, id)]);
    if (!w) throw gone("workout");
    return { workout: out(k, w) };
  },

  async "workouts.update.v1"(input, ctx) {
    const id = idOf(input?.id), found = await lookFor(ctx, id);
    if (!found) throw gone("workout");
    // A day that stays as it was is no reason to refuse, also when the clock was set back since.
    const date = input.date === undefined || input.date === found.date ? found.date : dayGiven(input.date);
    return change(ctx, [monthOf(found.date), monthOf(date)], (d) => {
      const was = d.find(id);
      if (!was) throw gone("workout");
      const held = (x: Workout) => ({ date: x.date, name: x.name, note: x.note, exercises: x.items.map((i) => ({ id: i.ex, sets: i.sets })) }), had = held(was);
      asLeft(out(d, was).title, input.expected, had);
      // An imported workout that was edited is the person's own: taking the import back leaves it.
      const { from: _import, ...mine } = was;
      const w: Workout = {
        ...mine, date, ...(input.name === undefined ? {} : { name: textOf(input.name, "name", TITLE_MAX) }), ...(input.note === undefined ? {} : { note: textOf(input.note, "note", NOTE_MAX, true) }),
        ...(input.exercises === undefined ? {} : { items: itemsGiven(d, input.exercises) }),
      };
      d.replace(was, w);
      const before = out(d, was), workout = out(d, w), now = held(w);
      // Only what this changed goes back, so that what is changed later stays.
      const only = (f: typeof now) => Object.fromEntries(Object.entries(f).filter(([k, v]) => !isStill({ [k]: v }, f === now ? had : now)));
      return {
        workout, message: savedWords("Saved", workout, today()),
        undo: { action: "workouts.update.v1", input: { id, ...only(had), expected: leftAs(only(now)) }, title: `Put ${before.title} back as it was`.slice(0, 80) },
      };
    });
  },

  async "workouts.delete.v1"(input, ctx) {
    const id = idOf(input?.id), found = await lookFor(ctx, id);
    if (!found) throw gone("workout");
    return change(ctx, [monthOf(found.date)], (d) => {
      const w = d.find(id);
      if (!w) throw gone("workout");
      const workout = out(d, w);
      d.take(w);
      // A name typed wrong leaves with the workout it came with. Both are kept, so what is brought back has its exercise again.
      for (const e of d.exercises.filter((x) => w.items.some((i) => i.ex === x.id) && Array.isArray(input.alsoExercises) && input.alsoExercises.includes(x.id) && !d.uses(x.id))) {
        d.exercises = d.exercises.filter((x) => x !== e);
        d.bin({ id: e.id, at: d.now, kind: "exercise", exercise: e, gone: [], taken: [], plans: [] });
      }
      d.bin({ id, at: d.now, kind: "workout", workout: w });
      return { workout, message: savedWords("Deleted", workout, today()), undo: takeBack(id, workout.title) };
    });
  },

  async "workouts.restore.v1"(input, ctx) {
    const id = idOf(input?.id), late = refuse("That can no longer be brought back.", "not_found"), t = (await read(ctx)).trash.find((x) => x.id === id);
    if (!t) throw late;
    if (t.kind === "exercise") return exerciseBack(ctx, t);
    // A finished workout that is opened again stands in its month under the same id.
    const months = t.kind === "workout" ? [t.workout.date] : t.kind === "current" ? [t.current.date] : [];
    return change(ctx, months.map(monthOf), (d) => {
      const back = d.fromTrash(id);
      if (!back) throw late;
      if (back.kind === "workout") { const w = { ...back.workout, items: withKnown(d, back.workout.items) }; d.put(w); return { message: `Brought back ${out(d, w).title}.` }; }
      if (back.kind === "plan") {
        d.plans.splice(Math.min(back.index, d.plans.length), 0, { ...back.plan, items: withKnown(d, back.plan.items) });
        return { message: `Brought back ${back.plan.name}.` };
      }
      if (back.kind === "current") {
        if (d.current) throw refuse("Another workout is under way. Finish it first.", "conflict");
        const finished = d.find(back.current.id);
        if (finished) d.take(finished);
        d.current = { ...back.current, items: withKnown(d, back.current.items), rev: back.current.rev + 1 };
        return { message: "The workout goes on." };
      }
      throw late;
    });
  },

  async "workouts.exercise.list.v1"(_input, ctx) {
    const k = await read(ctx), last = lastDays(k.used);
    const exercises = k.exercises.map((e): ExerciseOut => { const day = last.get(e.id); return { ...e, ...(day ? { last: day } : {}) }; });
    return { exercises: exercises.sort((a, b) => (b.last ?? "").localeCompare(a.last ?? "") || a.name.localeCompare(b.name)) };
  },

  async "workouts.exercise.history.v1"(input, ctx) {
    const k = await read(ctx), e = namedExercise(k, input), entries: Entry[] = [], now = today(), { units } = k.setup;
    await eachMonth(ctx, monthsWith(k.used, e.id), (_m, workouts) => { for (const w of workouts) { const sets = w.items.filter((i) => i.ex === e.id).flatMap((i) => i.sets); if (sets.length) entries.push({ workout: w.id, date: w.date, sets }); } });
    const best = bests(e.id, e.kind, entries, units), shown = entries.slice(0, howMany(input?.limit, HISTORY, HISTORY_MAX)).map((x) => ({ ...x, text: workoutOut({ id: "", date: x.date, at: 0, name: "", note: "", items: [{ ex: e.id, sets: x.sets }] }, [e], units).exercises[0]?.text ?? "" })), last = shown[0];
    return { exercise: e, count: entries.length, best, entries: shown, text: last ? `${e.name}, last ${onDay(last.date, now)}: ${last.text}. ${best.map((b) => `${b.label}: ${b.detail ? `${b.text} (${b.detail})` : b.text}, ${onDay(b.date, now)}.`).join(" ")}` : `${e.name} is not in any workout yet.` };
  },

  async "workouts.exercise.save.v1"(input, ctx) {
    // An exercise that is there keeps what is not given.
    const name = input?.name === undefined && input?.id !== undefined ? undefined : textOf(input?.name, "name", NAME_MAX), rest = input.restSeconds;
    if (name === "") throw refuse("Give the exercise a name, like Bench press.");
    if (rest !== undefined && rest !== null && !isRest(rest)) throw refuse(`restSeconds must be a whole number from 0 (none) to ${REST_MAX}, or null for the usual rest.`);
    if (name === undefined && rest === undefined && input.kind === undefined) throw refuse("Say what to change: a name, or restSeconds.");
    if (input.kind !== undefined && !isKind(input.kind)) throw refuse("kind must be weight, reps, time or distance.");
    return change(ctx, [], (d) => {
      if (name !== undefined && input.id === undefined) {
        const there = findExact(d.exercises, name), was = d.exercises.length;
        if (there && input.kind !== undefined && there.kind !== input.kind) throw refuse(`${there.name} is there already, written down as ${KIND_WORDS[there.kind].toLowerCase()}. Give this one another name.`, "conflict");
        const exercise = join(d, there ?? { id: "", name, kind: input.kind ?? "weight" }), added = d.exercises.length > was;
        if (added && isRest(rest)) exercise.restSeconds = rest;
        else if (rest !== undefined && rest !== (exercise.restSeconds ?? null)) throw refuse(`${exercise.name} is in the list already. Give its id to change its rest.`, "conflict");
        return { exercise, message: added ? `Added ${exercise.name}.` : `${exercise.name} is in your list already.`, ...(added ? { undo: { action: "workouts.exercise.delete.v1", input: { id: exercise.id }, title: `Take back ${exercise.name}` } } : {}) };
      }
      const e = d.exercise(input.id ?? "");
      if (!e) throw gone("exercise");
      const held = (x: Exercise) => ({ name: x.name, restSeconds: x.restSeconds ?? null });
      asLeft(e.name, input.expected, held(e));
      const taken = name === undefined ? undefined : d.exercises.find((x) => x.id !== e.id && nameKey(x.name) === nameKey(name ?? ""));
      if (taken) throw refuse(`There is an exercise called ${taken.name} already.`, "conflict");
      if (input.kind !== undefined && input.kind !== e.kind) throw refuse(`${e.name} is written down as ${KIND_WORDS[e.kind].toLowerCase()}. For anything else, add an exercise with another name.`, "conflict");
      const { restSeconds: _was, ...bare } = e, own = rest === undefined ? e.restSeconds : rest ?? undefined, exercise: Exercise = { ...bare, name: name ?? e.name, ...(own === undefined ? {} : { restSeconds: own }) };
      d.exercises = d.exercises.map((x) => (x.id === e.id ? exercise : x));
      const now = held(exercise), before = held(e), given = <T extends ReturnType<typeof held>>(x: T) => ({ ...(name === undefined ? {} : { name: x.name }), ...(rest === undefined ? {} : { restSeconds: x.restSeconds }) });
      const rests = own === undefined ? `The rest after ${exercise.name} is the usual one now.` : own ? `The rest after ${exercise.name} is ${timeWords(own)} now.` : `No rest is timed after ${exercise.name} now.`;
      return {
        exercise, message: rest === undefined ? `Renamed to ${exercise.name}.` : rests,
        undo: { action: "workouts.exercise.save.v1", input: { id: e.id, ...given(before), expected: given(now) }, title: rest === undefined ? `Call it ${e.name} again` : `Put the rest after ${exercise.name} back`.slice(0, 80) },
      };
    });
  },

  async "workouts.exercise.delete.v1"(input, ctx) {
    const k = await read(ctx), { id } = namedExercise(k, input), steps = stepsOf(monthsWith(k.used, id));
    let done: Done | undefined;
    for (const [n, months] of steps.entries()) {
      done = await change(ctx, months, (d) => {
        const e = d.exercise(id), last = n === steps.length - 1;
        if (!e) throw gone("exercise");
        if (d.current?.items.some((i) => i.ex === id)) throw refuse(`${e.name} is in the workout under way. Take it out there first.`, "conflict");
        // What an earlier step took out, also of a time that broke off.
        const was = d.trash.find((t) => t.id === id), begun = was?.kind === "exercise" && was.part ? was : undefined, goneWith = [...(begun?.gone ?? [])], taken = [...(begun?.taken ?? [])];
        for (const w of [...d.months.values()].flat()) {
          const rest = w.items.filter((i) => i.ex !== id);
          if (rest.length === w.items.length) continue;
          if (!rest.length) { d.take(w); goneWith.push(w); continue; }
          w.items.forEach((i, index) => { if (i.ex === id) taken.push({ workout: w.id, date: w.date, index, sets: i.sets }); });
          d.replace(w, { ...w, items: rest });
        }
        const item = { id, at: d.now, kind: "exercise" as const, exercise: e, gone: goneWith, taken }, many = goneWith.length + new Set(taken.map((t) => t.workout)).size;
        if (!last) { d.bin({ ...item, plans: [], part: true }); return { message: "" }; }
        const plans = d.plans.flatMap((p) => p.items.flatMap((i, index) => (i.ex === id ? [{ id: p.id, index, item: i }] : [])));
        d.plans = d.plans.map((p) => ({ ...p, items: p.items.filter((i) => i.ex !== id) }));
        d.exercises = d.exercises.filter((x) => x.id !== id);
        d.bin({ ...item, plans });
        return { message: `Deleted ${e.name}${many ? ` from ${counted(many, "workout")}` : ""}.`, undo: takeBack(id, e.name) };
      });
    }
    return done ?? { message: "" };
  },

  async "workouts.plan.list.v1"(_input, ctx) {
    const plans = plansOut(await read(ctx));
    return { plans, text: plans.length ? plans.map((p) => `${p.name}: ${p.text}.`).join(" ") : "There are no plans yet." };
  },

  async "workouts.plan.save.v1"(input, ctx) {
    const name = input?.name === undefined ? undefined : textOf(input.name, "name", TITLE_MAX);
    if (name === "" || (name === undefined && input?.id === undefined)) throw refuse("Give the plan a name, like Upper body.");
    return change(ctx, [], (d) => {
      const was = input.id === undefined ? undefined : namedPlan(d, { id: input.id });
      if (!was && d.plans.length >= PLANS_MAX) throw refuse(`There can be up to ${PLANS_MAX} plans. Delete one you do not use.`, "conflict");
      const taken = name === undefined ? undefined : d.plans.find((p) => p.id !== was?.id && nameKey(p.name) === nameKey(name));
      if (taken) throw refuse(`There is a plan called ${taken.name} already. Give this one another name.`, "conflict");
      if (input.exercises !== undefined && !Array.isArray(input.exercises)) throw refuse("exercises must be a list.");
      if ((input.exercises?.length ?? 0) > ITEMS_MAX) throw refuse(`A plan can have up to ${ITEMS_MAX} exercises.`);
      const items = input.exercises?.map((i): PlanItem => { const e = ensure(d, { id: i?.id, name: i?.name, kind: i?.kind }); return { ex: e.id, ...targetGiven(e.kind, i, d.setup.units) }; });
      const held = (p: Plan) => ({ name: p.name, exercises: p.items.map(({ ex, ...t }) => ({ id: ex, ...t })) });
      if (was) asLeft(was.name, input.expected, held(was));
      const plan: Plan = { id: was?.id ?? newId("p"), name: name ?? was?.name ?? "", items: items ?? was?.items ?? [] };
      d.plans = was ? d.plans.map((p) => (p === was ? plan : p)) : [...d.plans, plan];
      const undo: Undo = was ? { action: "workouts.plan.save.v1", input: { id: was.id, ...held(was), expected: leftAs(held(plan)) }, title: `Put ${was.name} back as it was`.slice(0, 80) } : { action: "workouts.plan.delete.v1", input: { id: plan.id }, title: `Take back ${plan.name}`.slice(0, 80) };
      return { plan: planOut(plan, d.exercises, d.setup.units), message: `${was ? "Saved" : "Added"} ${plan.name}.`, undo };
    });
  },

  async "workouts.plan.delete.v1"(input, ctx) {
    return change(ctx, [], (d) => {
      const plan = namedPlan(d, input), index = d.plans.indexOf(plan);
      d.plans = d.plans.filter((p) => p !== plan);
      d.bin({ id: plan.id, at: d.now, kind: "plan", plan, index });
      return { message: `Deleted ${plan.name}. Workouts done with it stay.`, undo: takeBack(plan.id, plan.name) };
    });
  },

  async "workouts.plan.order.v1"(input, ctx) {
    if (!Array.isArray(input?.ids)) throw refuse("ids must be the ids of the plans in their new order.");
    const place = (p: Plan): number => { const i = input.ids.indexOf(p.id); return i < 0 ? input.ids.length : i; };
    return change(ctx, [], (d) => { d.plans = [...d.plans].sort((a, b) => place(a) - place(b)); return { plans: plansOut(d) }; });
  },

  async "workouts.start.v1"(input, ctx) {
    const kept = await read(ctx), done = input?.workout === undefined ? undefined : await lookFor(ctx, idOf(input.workout));
    if (input?.workout !== undefined && !done) throw gone("workout");
    const starter = STARTERS.find((s) => s.id === input?.starter);
    if (input?.starter !== undefined && !starter) throw refuse("There is no such plan to begin with.", "not_found");
    const ids = [...(done?.items.map((i) => i.ex) ?? []), ...(starter?.exercises ?? []), ...(input?.plan === undefined ? [] : namedPlan(kept, kept.plans.some((p) => p.id === input.plan) ? { id: input.plan } : { name: input.plan }).items.map((i) => i.ex))];
    const last = await lastTimes(ctx, kept.used, ids);
    await change(ctx, [], (d) => {
      if (d.current) throw refuse("A workout is under way already. Finish or discard it first.", "conflict");
      let name = done?.name ?? "", items: PlanItem[] = done?.items.map((i) => ({ ex: i.ex })) ?? [];
      if (starter) {
        // It becomes a plan of the person's own, to change as they like.
        items = starter.exercises.map((id) => ({ ex: ensure(d, { id }).id }));
        ({ name } = starter);
        if (!d.plans.some((p) => nameKey(p.name) === nameKey(name)) && d.plans.length < PLANS_MAX) d.plans = [...d.plans, { id: newId("p"), name, items }];
      }
      if (input?.plan !== undefined) ({ name, items } = namedPlan(d, d.plans.some((p) => p.id === input.plan) ? { id: input.plan } : { name: input.plan }));
      d.current = {
        id: newId("w"), rev: 1, date: today(), startedAt: d.now, name, note: "",
        items: items.map(({ ex, ...target }, n): OpenItem => ({ key: `i${n}`, ex, ...(target.sets || target.each ? { target } : {}), sets: firstSets(d.exercise(ex)?.kind ?? "reps", target, last.get(ex)) })),
      };
    });
    return current(ctx);
  },

  async "workouts.current.get.v1"(_input, ctx) { return current(ctx); },

  async "workouts.current.save.v1"(input, ctx) {
    const { setup } = await read(ctx);
    const saved = await changeCurrent(ctx, (now, exercises) => {
      const next = underWayGiven(input?.current, setup.units, exercises);
      if (!now || now.id !== next.id) throw refuse("This workout is not under way any more.", "not_found");
      if (now.rev !== next.rev) throw refuse("This workout was changed in another window.", "conflict");
      return { ...next, rev: now.rev + 1 };
    });
    return { rev: saved.rev };
  },

  async "workouts.finish.v1"(_input, ctx) {
    const date = (await read(ctx)).current?.date;
    if (!date) throw refuse("No workout is under way.", "not_found");
    return change(ctx, [monthOf(date)], (d) => {
      const c = d.current;
      if (!c || c.date !== date) throw refuse("No workout is under way.", "not_found");
      const { items, begun } = doneItems(c.items, (ex) => d.exercise(ex)?.kind);
      if (!items.length) throw refuse("Nothing is written down yet. Fill in a set first, or discard the workout.");
      const w: Workout = { id: c.id, date: c.date, at: d.now, name: c.name, note: c.note, items };
      d.put(w);
      d.current = null;
      d.bin({ id: `open:${c.id}`, at: d.now, kind: "current", current: c });
      const workout = out(d, w);
      return { workout, leftOut: begun, message: savedWords("Saved", workout, today()), undo: { ...takeBack(`open:${c.id}`, workout.title), title: `Go on with ${workout.title}`.slice(0, 80) } };
    });
  },

  async "workouts.discard.v1"(_input, ctx) {
    return change(ctx, [], (d) => {
      const c = d.current;
      if (!c) throw refuse("No workout is under way.", "not_found");
      d.current = null;
      d.bin({ id: `open:${c.id}`, at: d.now, kind: "current", current: c });
      return { message: "The workout was discarded.", undo: takeBack(`open:${c.id}`, "the workout") };
    });
  },

  async "workouts.last.v1"(input, ctx) {
    if (!Array.isArray(input?.exercises)) throw refuse("exercises must be a list of ids.");
    const { used } = await read(ctx);
    return { last: lastOut(await lastTimes(ctx, used, input.exercises, isDay(input.upTo) ? input.upTo : undefined, input.except)) };
  },

  async "workouts.setup.get.v1"(_input, ctx) { return setupOut((await read(ctx)).setup); },

  async "workouts.setup.set.v1"(input, ctx) {
    const { weightUnit: w, distanceUnit: d, restSeconds: rest, guess, weekStart: week } = input ?? {};
    if (w !== undefined && w !== "kg" && w !== "lb") throw refuse("weightUnit must be kg or lb.");
    if (d !== undefined && d !== "km" && d !== "mi") throw refuse("distanceUnit must be km or mi.");
    if (rest !== undefined && (typeof rest !== "number" || !Number.isInteger(rest) || rest < 0 || rest > REST_MAX)) throw refuse(`restSeconds must be a whole number from 0 (off) to ${REST_MAX}.`);
    if (week !== undefined && !isWeekStart(week)) throw refuse("weekStart must be 1 (Monday), 6 (Saturday) or 7 (Sunday).");
    return change(ctx, [], (x) => {
      if (week !== undefined) x.setup = { ...x.setup, week };
      const { setup: s } = x;
      // A guess never takes the place of what the person chose or typed.
      if (guess === true && s.decided) return setupOut(s);
      x.setup = { ...s, units: { weight: w ?? s.units.weight, distance: d ?? s.units.distance }, rest: rest ?? s.rest, decided: s.decided || (guess !== true && (w !== undefined || d !== undefined)) };
      return setupOut(x.setup);
    });
  },

  async "workouts.export.v1"(_input, ctx) {
    const k = await read(ctx), all: WorkoutOut[] = [];
    await eachMonth(ctx, await listMonths(ctx), (_m, workouts) => { all.push(...workouts.map((w) => out(k, w))); });
    return { name: "workouts.csv", ...toCsv(all), workouts: all.length };
  },

  // What was done says something of a person's health: only what it is called and its day.
  async "workouts.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const ask = parseLinkedAsk(input), most = "keys" in ask ? ask.keys.length : ask.limit, now = today(), { plans, exercises } = await read(ctx);
    const found = linkedItems(input, plans.map((p) => ({ key: mineKey(p.id), title: p.name, kind: "Workout plan" }))).items;
    if (found.length < most) await eachMonth(ctx, await listMonths(ctx), (_m, workouts) => {
      found.push(...linkedItems(input, workouts.map((w): LinkedItem => ({ key: mineKey(w.id), title: titleOf(w.name, w.items.map((i) => nameIn(exercises, i.ex))), kind: "Workout", detail: dayTitle(w.date, now) }))).items);
      return found.length >= most;
    });
    return { items: found.slice(0, most) };
  },
  async "workouts.copy.list.v1"(_input, ctx) { return { copies: await listCopies(ctx) }; },
  async "workouts.copy.restore.v1"(input, ctx) { return bringBack(ctx, input?.id); },
  async "workouts.copy.file.v1"(input, ctx) { return copyFile(ctx, input?.id); },
  async "workouts.copy.delete.v1"(input, ctx) { return deleteCopy(ctx, input?.id); },
  async "workouts.import.preview.v1"(input, ctx) { return preview(ctx, input, today()); },
  async "workouts.import.v1"(input, ctx) { return run(ctx, input, today(), newId); },
  async "workouts.import.undo.v1"(input, ctx) {
    if (typeof input?.id !== "string" || !input.id) throw refuse("id is needed: workouts.import.last.v1 gives it.");
    return takeBackImport(ctx, input.id);
  },
  async "workouts.import.last.v1"(_input, ctx) { return lastImport(ctx); },

  async "workouts.launcher.start.v1"(_input, ctx) {
    const [k, r] = await Promise.all([read(ctx), recent(ctx, 100)]);
    const last = new Map<string, string>();
    for (const w of r.workouts) if (w.name && !last.has(w.name)) last.set(w.name, w.date);
    return startScreen(plansOut(k), underWayTitle(k), today(), last);
  },

  // Every exercise and plan, and the last workouts: Mini picks the ones that have the words.
  async "workouts.launcher.find.v1"(_input, ctx) {
    const [k, r] = await Promise.all([read(ctx), recent(ctx, FOUND_WORKOUTS)]);
    return findScreen(k.exercises, lastDays(k.used), plansOut(k), r.workouts.map((w) => out(k, w)), today());
  },

  async "workouts.widget.week.v1"(_input, ctx) {
    const [k, r] = await Promise.all([read(ctx), recent(ctx, 30)]);
    return weekWidget(r.workouts.map((w) => out(k, w)), underWayTitle(k), today(), k.setup.week);
  },
});

const underWayTitle = (k: Kept): string | null => k.current && titleOf(k.current.name, k.current.items.map((i) => k.exercises.find((e) => e.id === i.ex)?.name ?? "").filter(Boolean));
