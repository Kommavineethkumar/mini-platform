// Changing a routine in place (`recipes.routine.update.v1`): its name, its times, what it is given and what it tells the person. It
// keeps its id, its history and whether it is on; what is left out stays as it is.
//
// A routine is not only its words. It carries what the person gave it: the actions it may run without asking (`allow`), a chat's
// `mode`, the bot it triggers, and who made it (`createdBy`), by which a run counts as the person's own. Someone who could change what
// such a routine works on would have it do their errand with the person's yes. So:
//
//   anyone  who may use the action changes when it runs (and whether it waits for Focus to end), its name, and what it tells the person. None of that changes what it does.
//   inputs, prompt   only the person, or the agent or app that made the routine, as with resuming one. When its maker changes them, a
//           chat's mode goes back to Ask at most, which is where their own new routine would start: a looser one was the person's yes to
//           the words that were there. `allow` stays, because it only narrows a recipe's list (empty: all of it), so clearing it widens.
//   nobody  changes `allow`, `mode`, `createdBy`, the bot, the recipe, the chat or what it waits for here, and a paused one stays paused.
//   notes   a recipe note's schedule is the person's and is changed in Notes (`recipes.note.schedule.v1`), where its copy is taken.
//
// Who counts as the person is stricter here than elsewhere (worker.ts `callerOf`): a recipe's own step reaches Recipes as Recipes
// itself, and anyone may have made that recipe, so Recipes' own calls and anything inside an agent's task are not the person's.
// (The routine's sheet does not come this way: it saves the routine itself.)
//
// Pure: worker.ts reads, writes and tells the host.
import {
  type Creator, type Recipe, type Routine, type RoutineCreateInput, type ScheduleForm,
  APP_ID, type PersonClock, effectiveZone, hasClock, hasSchedule, hasTimeOfDay, isHeartbeat, modeForCreator, offsetFor, resolveInputs, resolveTz, scheduleFromArgs, validZone, zoneOffsetAt,
} from "./core";
import { monthStep } from "./calendar";
import { fillFor } from "./events";
import { waitsOn } from "./when";
import { overProblem } from "./once";
import { type ExpectedRoutine, KEPT_DAYS, type RecipesUndo, keptExpired, routineName, standsAt } from "./undo";

export type RoutineUpdateInput = Pick<RoutineCreateInput,
  "label" | "inputs" | "prompt" | "every" | "daily" | "days" | "weekdays" | "monthly" | "months" | "weeks" | "from" | "once" | "at" | "cron" | "timeZone" | "tzOffsetMinutes" | "catchUp" | "respectFocus" | "notify" | "cooldownSec">
  & { id: string; expectedRoutine?: ExpectedRoutine };

const fail = (code: string, message: string, id?: string) => Object.assign(new Error(message), { code, ...(id ? { detail: { routine: id } } : {}) });
const bad = (message: string) => fail("invalid_input", message);

const TIMES = ["every", "daily", "days", "weekdays", "monthly", "months", "weeks", "from", "once", "at", "cron"] as const;
export const FIELDS: ReadonlySet<string> = new Set([...TIMES, "id", "expectedRoutine", "label", "inputs", "prompt", "timeZone", "tzOffsetMinutes", "catchUp", "respectFocus", "notify", "cooldownSec"]);
const NOTIFY: ReadonlySet<unknown> = new Set(["toast", "island", "when-needed", "none"]);
const PROMPT_MAX = 8000;
const FROM = "from goes with weeks, or with months above 1.", MONTHS = "months goes with monthly, on a routine that runs on a day of the month.";

/** `false` and an empty list say no days, which is the same as not saying any. */
const given = (a: Record<string, unknown>, k: string): boolean => {
  const v = a[k];
  return v !== undefined && v !== null && v !== "" && v !== false && !(Array.isArray(v) && !v.length);
};

/** Who asks for the change, for this action only: see the top. */
export function editorOf(actor: { kind?: string; appId?: string } | undefined, task: unknown, caller: Creator): Creator {
  return caller === "you" && (!!task || (actor?.kind === "app" && actor.appId === APP_ID)) ? "agent" : caller;
}

/** Why `who` may not change what this routine works on, or null when they may. */
export const aimProblem = (r: Pick<Routine, "createdBy">, who: Creator): string | null => (who === "you" || (r.createdBy ?? "you") === who ? null
  : "Only the person can change what this routine works on, because it runs with what they allowed (Recipes, Routines). Its time, its name and its notices can be changed here.");

/**
 * The times a change asks for, or undefined when it asks for none. A whole new schedule is given as for a new routine; a part of one
 * (`at`, `days`, `weekdays`, `months`, `from`) changes only that part of what is there.
 */
export function newTimes(was: ScheduleForm, a: Record<string, unknown>): ScheduleForm | undefined {
  const asked = TIMES.filter((k) => given(a, k));
  if (!asked.length) return undefined;
  if (was.kind === "event") throw bad("This routine runs when something happens, not at a time. The person can change that in Recipes, or make a new routine with a time.");
  const has = (k: string) => (asked as string[]).includes(k), picksDays = has("days") || has("weekdays");
  const { timeZone: _z, ...old } = was;
  const at = has("at") ? a.at : was.at;
  let args: Record<string, unknown>;
  if (hasSchedule(a)) {
    if (picksDays && !has("daily")) throw bad("days and weekdays go with daily.");
    if (has("from") && !has("weeks") && !has("monthly")) throw bad(FROM);
    if (has("at") && !has("monthly") && !has("weeks") && !has("once")) throw bad("at goes with monthly, weeks and once, or alone to change only the time of day.");
    // Another day of the month on one that runs every 3 months: it still runs every 3 months, until months says otherwise.
    const kept = has("monthly") && was.kind === "monthly" ? { months: was.every, from: was.date } : has("weeks") && was.kind === "weeks" ? { from: was.date } : {};
    args = { ...kept, ...Object.fromEntries(Object.entries(a).filter(([k]) => given(a, k))), ...(at !== undefined ? { at } : {}) };
  } else if (picksDays) {
    if (has("from")) throw bad(FROM);
    if (has("months")) throw bad(MONTHS);
    if (was.kind !== "daily" && was.kind !== "weekdays" && was.kind !== "days") throw bad("This routine does not run on days of the week. Give daily with days or weekdays.");
    args = { daily: at, days: a.days, weekdays: a.weekdays };
  } else if (has("months") || has("from")) {
    if (has("months") && was.kind !== "monthly") throw bad(MONTHS);
    if (was.kind !== "weeks" && (was.kind !== "monthly" || (!has("months") && monthStep(was) === 1))) throw bad(FROM);
    const from = has("from") ? a.from : was.date;
    args = was.kind === "weeks" ? { weeks: was.every, from, at } : { monthly: was.on, months: has("months") ? a.months : was.every, from, at };
  } else {
    if (!hasTimeOfDay(was)) throw bad("This routine has no time of day to change. Give a whole schedule, like daily 08:30.");
    // As it is, with another time: written back through the same check, whatever its kind.
    args = was.kind === "monthly" ? { monthly: was.on, months: was.every, from: was.date, at } : was.kind === "weeks" ? { weeks: was.every, from: was.date, at } : was.kind === "once" ? { once: was.date, at }
      : { daily: at, days: old.days, weekdays: was.kind === "weekdays" };
  }
  try { return scheduleFromArgs(args); } catch (e) { throw bad((e as Error).message); }
}

export interface Clocked { schedule: ScheduleForm; tz: number; /** Nobody gave a zone and no view recorded one, so the times go by the computer's clock. */ guessed: boolean }
/**
 * The times by the right clock. The zone given, else the one the routine has by the time of day it had, else the device's, as for a
 * new routine. `form`: the new times, or undefined when only the zone changes.
 */
export function clocked(r: Pick<Routine, "schedule" | "tzOffsetMinutes">, form: ScheduleForm | undefined, a: Pick<RoutineUpdateInput, "timeZone" | "tzOffsetMinutes">, device: PersonClock, now: number): Clocked {
  const { timeZone: _z, ...plain } = form ?? r.schedule;
  const calendar = hasClock(plain);
  const zone = a.timeZone || undefined, offset = a.tzOffsetMinutes ?? undefined;
  if (zone !== undefined && !validZone(zone)) throw bad(`“${String(zone).slice(0, 64)}” is not a time zone. Give one like Europe/Berlin.`);
  if (zone !== undefined && !calendar) throw bad("A time zone goes with a time of day, like daily 08:30.");
  if (offset !== undefined && !(typeof offset === "number" && Number.isFinite(offset))) throw bad("tzOffsetMinutes is minutes east of UTC, like 330.");
  if (offset !== undefined && !calendar) throw bad("A time zone goes with a time of day, like daily 08:30.");
  const keeps = !calendar || hasTimeOfDay(r.schedule) || !!effectiveZone(r.schedule) || (plain.kind === "cron" && r.schedule.kind === "cron");
  const iana = zone ?? (offset !== undefined ? undefined : keeps ? effectiveZone(r.schedule) : device.timeZone);
  if (iana && calendar) return { schedule: { ...plain, timeZone: iana }, tz: zoneOffsetAt(iana, now), guessed: zone === undefined && !keeps && device.source === "computer" };
  if (offset === undefined && keeps) return { schedule: plain, tz: calendar ? offsetFor(r.schedule, r.tzOffsetMinutes, now) : r.tzOffsetMinutes, guessed: false };
  const from = resolveTz(offset, device);
  return { schedule: plain, tz: from.tz, guessed: offset === undefined && device.source === "computer" };
}

/**
 * The routine as the change leaves it (its `updatedAt` aside), or an error in words. `recipe`: the one it runs, needed only for new
 * inputs. Whether `who` may is asked first, so that a refusal does not depend on the rest being right.
 */
export function updated(r: Routine, input: RoutineUpdateInput, o: { who: Creator; recipe?: Recipe | undefined; device: PersonClock; now: number }): { routine: Routine; guessed: boolean } {
  const a = input as unknown as Record<string, unknown>;
  if (r.note) throw fail("forbidden", "This is the schedule of a recipe note. Only the person can change it, in Notes.", r.id);
  const other = Object.keys(a).find((k) => a[k] !== undefined && !FIELDS.has(k));
  if (other !== undefined) throw bad(`“${other.slice(0, 40)}” can’t be changed here. ${other === "enabled" ? "Use recipes.routine.pause.v1 or recipes.routine.resume.v1." : "The person can change the rest in Recipes, under Routines."}`);
  const aims = a.inputs !== undefined || a.prompt !== undefined;
  const no = aims ? aimProblem(r, o.who) : null;
  if (no) throw fail("forbidden", no, r.id);

  const next: Routine = { ...r };
  let guessed = false;
  if (a.label !== undefined) {
    const label = typeof a.label === "string" ? a.label.replace(/\s+/g, " ").trim() : "";
    if (!label) throw bad("Give the routine a name.");
    next.label = label.slice(0, 80);
  }
  if (a.notify !== undefined) {
    if (!NOTIFY.has(a.notify)) throw bad("notify is toast, island, when-needed or none.");
    next.notify = a.notify as Routine["notify"];
  }
  const form = newTimes(r.schedule, a);
  if (form || given(a, "timeZone") || (a.tzOffsetMinutes ?? undefined) !== undefined) {
    const c = clocked(r, form, input, o.device, o.now);
    const over = overProblem(c.schedule, c.tz, o.now);
    if (over) throw bad(over);
    next.schedule = c.schedule;
    next.tzOffsetMinutes = c.tz;
    guessed = c.guessed;
    if (c.schedule.kind === "once") delete next.skipUntil; // as its sheet does: its one run is never one to skip
  }
  if (a.catchUp !== undefined) {
    if (typeof a.catchUp !== "boolean") throw bad("catchUp is true or false.");
    if (r.schedule.kind === "event") throw bad("This routine has no times it could miss, so there is nothing to catch up on.");
    next.catchUp = a.catchUp;
  }
  if (a.respectFocus !== undefined) {
    if (typeof a.respectFocus !== "boolean") throw bad("respectFocus is true or false.");
    if (r.schedule.kind === "event") throw bad("This routine runs when something happens, not at a time, so it has no run to hold until Focus ends.");
    if (a.respectFocus) next.respectFocus = true; else delete next.respectFocus; // off is kept as it always was: not there
  }
  if (a.cooldownSec !== undefined) {
    if (typeof a.cooldownSec !== "number" || !Number.isFinite(a.cooldownSec) || a.cooldownSec < 0) throw bad("cooldownSec is a number of seconds, 0 or more.");
    if (!r.triggerOnEvent) throw bad("Only a routine that an app’s event starts has a pause between two runs.");
    next.cooldownSec = a.cooldownSec;
  }
  if (a.prompt !== undefined) {
    if (!isHeartbeat(r) || !r.heartbeat) throw bad("This routine runs a recipe, so it has no message of its own. Change its inputs instead.");
    const prompt = typeof a.prompt === "string" ? a.prompt.trim() : "";
    if (!prompt) throw bad("prompt is required: what to send into the chat each time.");
    if (prompt.length > PROMPT_MAX) throw bad(`prompt is longer than ${PROMPT_MAX} characters.`);
    if (prompt !== r.heartbeat.prompt) {
      next.heartbeat = { ...r.heartbeat, prompt };
      if (o.who !== "you") next.mode = modeForCreator(r.mode, o.who);
    }
  }
  if (a.inputs !== undefined) {
    if (isHeartbeat(r)) throw bad("This routine sends a message into a chat, so it has no inputs. Change its prompt instead.");
    if (typeof a.inputs !== "object" || a.inputs === null || Array.isArray(a.inputs)) throw bad("inputs are values by name, like { \"folder\": \"docs\" }.");
    const recipe = o.recipe;
    if (!recipe) throw fail("not_found", "The recipe this routine runs was deleted, so its inputs can’t be changed.", r.id);
    const names = recipe.inputs.map((i) => i.name), wrong = Object.keys(a.inputs).find((n) => !names.includes(n));
    if (wrong !== undefined) throw bad(`“${recipe.title}” has no input called “${wrong.slice(0, 40)}”.${names.length ? ` It has ${names.join(", ")}.` : ""}`);
    // An answer that what happened gives needs none here, as for a new routine.
    const fill = fillFor(waitsOn(r), recipe.inputs, r.eventInputs);
    try {
      next.inputs = resolveInputs({ ...recipe, inputs: recipe.inputs.map((i) => (fill[i.name] ? { ...i, required: false } : i)) }, { ...r.inputs, ...(a.inputs as Record<string, unknown>) });
    } catch (e) { throw bad((e as Error).message); }
  }
  return { routine: next, guessed };
}

/** Everything a change may touch, and so all that its way back puts back. */
const TOUCHED = ["label", "notify", "schedule", "tzOffsetMinutes", "skipUntil", "catchUp", "respectFocus", "cooldownSec", "heartbeat", "mode", "inputs"] as const satisfies readonly (keyof Routine)[];
type Touched = Pick<Routine, "label" | "notify" | "schedule" | "tzOffsetMinutes" | "inputs"> & Partial<Pick<Routine, (typeof TOUCHED)[number]>>;

/** Whether the change changed anything. */
export const differs = (a: Routine, b: Routine): boolean => TOUCHED.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
/** Whether the host's schedule entry has to be written again: only these are in it (worker.ts `hostSet`). */
export const hostDiffers = (a: Routine, b: Routine): boolean => (["enabled", "label", "schedule", "tzOffsetMinutes", "catchUp"] as const).some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** A routine as it was before a change, as the worker keeps it for `KEPT_DAYS`: the hint never carries its words (undo.ts). */
export interface KeptEdit { id: string; was: Touched; keptAt: number; /** Who changed it (`editorOf`). */ by: Creator }
export const KEPT_EDIT = "kept-edit:";
export const keptEditKey = (id: string, keptAt: number) => `${KEPT_EDIT}${id}:${keptAt}`;
/** The most changes kept per routine; one past them lets go of the oldest. */
export const KEPT_EDITS = 5;

export function editKept(r: Routine, keptAt: number, by: Creator): KeptEdit {
  return { id: r.id, was: Object.fromEntries(TOUCHED.flatMap((k): [string, unknown][] => (k === "respectFocus" ? [[k, r[k] === true]] : r[k] === undefined ? [] : [[k, r[k]]]))) as unknown as Touched, keptAt, by };
}

/** The routine with what a change touched as it was; whether it is on, and what its runs left on it, stay as they are now. */
export function editUndone(r: Routine, k: KeptEdit): Routine {
  const next = { ...r } as Record<string, unknown>;
  // One kept before a change could touch "Wait for Focus to end" says nothing of it: then it stays as it is.
  const { respectFocus = r.respectFocus === true, ...was } = k.was;
  for (const key of TOUCHED) delete next[key];
  return { ...next, ...was, ...(respectFocus ? { respectFocus } : {}) } as Routine;
}

/** A routine just changed: put it back as it was before, only while it is as the change left it. */
export function undoUpdate(changed: Pick<Routine, "id" | "label" | "enabled" | "updatedAt">, before: Pick<Routine, "updatedAt" | "stands">, keptAt: number): RecipesUndo {
  return { action: "recipes.routine.restore.v1", input: { id: changed.id, keptAt, expectedRoutine: { updatedAt: changed.updatedAt, enabled: changed.enabled, was: standsAt(before) } }, title: `Change ${routineName(changed.label)} back` };
}

/** Why a change can't be taken back for `who`, or null: nothing kept, too old, or neither the person nor the one that made the change. */
export function editRestoreProblem(k: KeptEdit | null, keptAt: unknown, who: Creator, now: number): { code: string; message: string } | null {
  if (!k || typeof keptAt !== "number" || k.keptAt !== keptAt || keptExpired(k, now)) return { code: "not_found", message: `How that routine was before is no longer kept (${KEPT_DAYS} days at most), so it can’t be changed back.` };
  if (who !== "you" && k.by !== who) return { code: "forbidden", message: "Only the person can take back a change they made to a routine (Recipes, Routines)." };
  return null;
}
