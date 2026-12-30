// A ready-made recipe offered filled in (`recipes.offer.v1`), and the view params that open it so: `{recipeId, inputs, routine}`.
// With `routine` the new-routine sheet opens, else the recipe's own sheet. What arrives in the params may come from any app, so it
// is checked field by field here and anything else is dropped; nothing is saved and nothing runs until the person presses Save or
// Run there. Pure.
import { type Recipe, type RoutineCreateInput, type ScheduleForm, allowed, hasSchedule, resolveInputs, scheduleDays, scheduleFromArgs, validateSchedule } from "./core";
import { CALENDAR_KINDS, isCalendarKind, monthStep } from "./calendar";
import { PAGE_EVENT, fillFor, isAppEvent, knownEvent, startsItself, suggestedFill } from "./events";
import type { RecordStart } from "./recordStart";
import type { AfterRef } from "./chainWords";
import { type WatchRef, readWatch } from "./pageChange";
import { tickedIn, unticked } from "./pageWords";
import { promiseOf } from "./gallery";
import { scheduleWords, startWords } from "./routineWords";

const LABEL_MAX = 80;
const TEXT_MAX = 200;
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\s\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\ufeff]+/gu, " ").trim().slice(0, max).trim() : "");

/** When, as an agent gives it to `recipes.routine.create.v1`. */
export type OfferWhen = Pick<RoutineCreateInput, "every" | "daily" | "days" | "weekdays" | "cron" | "monthly" | "months" | "weeks" | "from" | "once" | "at">;
export function whenArgs(f: ScheduleForm): OfferWhen {
  switch (f.kind) {
    case "minutes": return { every: `${f.every}m` };
    case "hours": return { every: `${f.every}h` };
    case "daily": return { daily: f.at };
    case "weekdays": return { daily: f.at, weekdays: true };
    case "days": return { daily: f.at, days: scheduleDays(f) };
    case "cron": return { cron: f.cron };
    case "monthly": return { monthly: f.on, ...(monthStep(f) > 1 ? { months: f.every, from: f.date } : {}), at: f.at };
    case "weeks": return { weeks: f.every, from: f.date, at: f.at };
    case "once": return { once: f.date, at: f.at };
    default: return {};
  }
}

/** What the new-routine sheet starts with, before the person changes or saves it. */
export interface RoutineStart {
  /** What it waits for in an app the person made. Only Recipes itself fills this in (madeIdeas.ts), never a link. */
  record?: RecordStart; label?: string; schedule?: ScheduleForm; event?: string; eventInputs?: Record<string, string>; /** With a page change: which of the pages the person watches. */ watch?: WatchRef; /** The recipe to run after, from "Then do…" here; never from a link. */ after?: AfterRef; /** Open the routine that does this already, if there is one (onlyOne.ts). */ onlyOne?: true }

const KINDS: readonly ScheduleForm["kind"][] = ["minutes", "hours", "daily", "weekdays", "days", "cron", ...CALENDAR_KINDS];
function scheduleOf(v: unknown): ScheduleForm | undefined {
  const o = rec(v), kind = KINDS.find((k) => k === o.kind);
  if (!kind) return undefined;
  // What a routine every 3 months is given: without its months it would run every month.
  const apart = kind === "monthly" && o.every !== undefined && Number(o.every) !== 1;
  const form: ScheduleForm = isCalendarKind(kind) ? { kind, at: line(o.at, 5), ...(kind === "monthly" ? { on: line(o.on, 40) } : {}), ...(kind !== "monthly" || apart ? { date: line(o.date, 10) } : {}), ...(kind === "weeks" || apart ? { every: Number(o.every) } : {}) } : kind === "minutes" || kind === "hours" ? { kind, every: Number(o.every) } : kind === "cron" ? { kind, cron: line(o.cron, 100) }
    : { kind, at: line(o.at, 5), ...(kind === "days" ? { days: Array.isArray(o.days) ? o.days.map(Number) : [] } : {}) };
  return validateSchedule(form) ? undefined : form;
}

/** `params.routine` as the sheet may use it; undefined when the link asks for no routine. */
export function readRoutineStart(raw: unknown): RoutineStart | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const o = rec(raw), label = line(o.label, LABEL_MAX), schedule = scheduleOf(o.schedule);
  const event = typeof o.event === "string" && isAppEvent(o.event) ? o.event : undefined;
  const watch = event === PAGE_EVENT ? readWatch(o.watch) : undefined;
  // Whether a recipe may use what a page says is ticked in the sheet: a link cannot do that for the person.
  const fill = unticked(event, Object.fromEntries(Object.entries(rec(o.eventInputs)).filter((e): e is [string, string] => typeof e[1] === "string")));
  return { ...(label ? { label } : {}), ...(schedule ? { schedule } : {}), ...(event ? { event, eventInputs: fill } : {}), ...(watch ? { watch } : {}), ...(o.onlyOne === true ? { onlyOne: true } : {}) };
}

/** `params.inputs` as the sheets may use them: text only. */
export function readInputs(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  return Object.fromEntries(Object.entries(raw).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : typeof v === "number" || typeof v === "boolean" ? [[k, String(v)]] : [])));
}

// ---------------------------------------------------------------- recipes.offer.v1

export type OfferInput = OfferWhen & { recipeId: string; inputs?: Record<string, unknown>; label?: string; triggerOnEvent?: string; watch?: { id: string; title?: string }; eventInputs?: Record<string, string> };
export interface OfferOutput {
  recipeId: string;
  title: string;
  /** What it does, in a sentence. */
  does: string;
  /** When it would run by itself; absent when it is offered to be run once. */
  when?: string;
  filled: { label: string; value: string }[];
  /** What the person still has to fill in, by its label. */
  toFill: string[];
  /** What was asked for and left out, and why. */
  leftOut: string[];
  open: { app: "dev.mini.recipes"; view: "main"; params: { recipeId: string; inputs: Record<string, string>; routine?: RoutineStart } };
  /** How it stands, for the caller to pass on. */
  text: string;
}

export function offerRecipe(recipe: Recipe, input: OfferInput): OfferOutput {
  const leftOut: string[] = [];
  const event = typeof input.triggerOnEvent === "string" ? input.triggerOnEvent.trim() : "";
  if (event && !isAppEvent(event)) throw new Error(`There is no event “${line(event, 60)}”. recipes.find.v1 lists the ones a recipe can start on.`);
  const itself = startsItself(event, (a) => allowed(recipe.actions, a));
  if (itself) throw new Error(itself);
  const watch = event === PAGE_EVENT ? readWatch(input.watch) : undefined;
  if (input.watch !== undefined && !watch) throw new Error("watch: give the id of a page the person watches, with triggerOnEvent browser.page.changed.");
  const args = input as unknown as Record<string, unknown>;
  if (event && hasSchedule(args)) throw new Error("Give a schedule or triggerOnEvent, not both. The person can add the other one themselves.");
  const schedule = hasSchedule(args) ? scheduleFromArgs(args) : undefined;
  const eventInputs = event ? { ...suggestedFill(event, recipe.inputs, readInputs(input.inputs) ?? {}), ...unticked(event, fillFor(event, recipe.inputs, input.eventInputs)) } : {};
  for (const name of Object.keys(tickedIn(event, fillFor(event, recipe.inputs, input.eventInputs)))) leftOut.push(`${line(name, 40)}: only the person can let a recipe use what a web page says. They tick it in the sheet that opens.`);

  const given = readInputs(input.inputs) ?? {}, inputs: Record<string, string> = {};
  for (const name of Object.keys(given)) if (!recipe.inputs.some((i) => i.name === name)) leftOut.push(`${line(name, 40)}: this recipe does not ask for it.`);
  for (const i of recipe.inputs) {
    if (!given[i.name]?.trim()) continue;
    // One that does not fit is left for the person to fill in, with why, rather than refusing the whole offer.
    try { inputs[i.name] = resolveInputs({ ...recipe, inputs: [i] }, given)[i.name] as string; } catch (e) { leftOut.push((e as Error).message); }
  }

  const useOf = (key: string): string => knownEvent(event)?.things.find((t) => t.key === key)?.use ?? "";
  const filled = recipe.inputs.flatMap((i) => {
    const key = eventInputs[i.name], value = inputs[i.name] ?? i.default;
    if (key) return [{ label: i.label, value: useOf(key) }];
    // A note is kept by its id, which says nothing to a person.
    return value ? [{ label: i.label, value: i.type === "note" ? "a note you have" : i.type === "folder" && value === "." ? "the whole workspace" : line(value, TEXT_MAX) }] : [];
  });
  const toFill = recipe.inputs.filter((i) => i.required && !i.default && !inputs[i.name] && !eventInputs[i.name]).map((i) => i.label);
  const label = line(input.label, LABEL_MAX);
  const routine: RoutineStart | undefined = event ? { ...(label ? { label } : {}), event, eventInputs, ...(watch ? { watch } : {}) } : schedule ? { ...(label ? { label } : {}), schedule } : undefined;
  const when = event ? startWords({ schedule: { kind: "event" }, triggerOnEvent: event, ...(watch ? { watch } : {}) }) : schedule ? scheduleWords(schedule) : undefined;
  return {
    recipeId: recipe.id, title: recipe.title, does: promiseOf(recipe), ...(when ? { when } : {}), filled, toFill, leftOut,
    open: { app: "dev.mini.recipes", view: "main", params: { recipeId: recipe.id, inputs, ...(routine ? { routine } : {}) } },
    text: `Nothing is saved or run yet. The person opens “${recipe.title}” filled in and presses ${routine ? "Save" : "Run"} there themselves.${toFill.length ? ` They still fill in: ${toFill.join(", ")}.` : ""}`,
  };
}
