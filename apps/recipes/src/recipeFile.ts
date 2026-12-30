// "Share a recipe as a file" (`labsRecipeFile`): a recipe written to a `.mini-recipe.json` file, and one read back.
//
// Writing takes named fields only, so nothing else kept with a recipe can go along: no id, no dates, no past runs or
// personal ids. Portable schedules (`suggested` and optional `routines`) travel sanitized (without personal time zones,
// Bots, chats, or secrets), and imported routines always arrive paused until the person turns them on.
//
// Reading trusts nothing in the file. It is checked with `validateRecipe`, its mode is never more than Ask, characters that
// can't be seen are taken out, and a step too big to look over is refused, so what the review shows is what would be saved.
// What a step can do is always the host's word (`reviewRecipe` is handed the host's own list), never the file's.
//
// Pure: no DOM, nothing stored, nothing called.
import { type Mode, type Recipe, type RecipeInput, type RecipeStep, type Routine, type ScheduleForm, type SideEffect, AGENT_APP, APP_ID, APP_INFO, BOT_TRIGGER, STEP_EVENT, allowed, defaultCatchUp, mayRun, newId, OWN_THINGS, slugify, validateRecipe, validateSchedule } from "./core";
import { monthStep } from "./calendar";
import { knownEvent, FINISHED, RECORD, PAGE_EVENT } from "./events";
import { listedOf, practiceRight } from "./practice";
import { type QuestionInput, answerWords, isQuestion } from "./question";
import { eachAsks, eachLong, whenWords } from "./stepEach";
import { hidesValue, keyLabel, keyWords, maskSecrets, secretKey, secretPair } from "./readable";

export const FILE_FORMAT = "mini.recipe";
/**
 * 2 (since 2026-12-24) only for a recipe with a step's `each` or `when`: an older Mini would drop them and run it another way.
 * 3 only for one with a question to the person (question.ts), which an older Mini could not ask.
 * 4 for a recipe file that carries routines alongside the recipe.
 * 5 only for one with a schedule every 2, 3, 6 or 12 months: an older Mini would read it as every month.
 */
export const FILE_VERSION = 5;
export const FILE_ENDING = ".mini-recipe.json";
/** A recipe at every limit of `validateRecipe` is well under this. */
export const MAX_FILE_BYTES = 256 * 1024;
/** The most a step may hold and still be looked over before it is added. */
export const MAX_STEP_ROWS = 60;
const MAX_FILE_ROUTINES = 10;
const MAX_DEPTH = 8;
const MAX_ACTIONS = 100;
const NOTIFY_MODES: ReadonlySet<unknown> = new Set(["toast", "island", "when-needed", "none"]);
const PERSONAL_EVENTS: ReadonlySet<string> = new Set([FINISHED, RECORD, PAGE_EVENT]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Portable routine definition that travels inside a `.mini-recipe.json` file. Never carries ids, Bots, chats, timeZones, or runs. */
export interface SharedRoutine {
  label: string;
  schedule: ScheduleForm;
  inputs?: Record<string, string>;
  catchUp?: boolean;
  notify?: Routine["notify"];
  triggerOnEvent?: string;
  eventInputs?: Record<string, string>;
  cooldownSec?: number;
  perDay?: number;
  respectFocus?: boolean;
}

/** Validates and strips personal location (`timeZone`) from a schedule before exporting or after importing. */
export function cleanScheduleForFile(raw: unknown): ScheduleForm | undefined {
  if (!isRecord(raw) || typeof raw.kind !== "string") return undefined;
  const form: ScheduleForm = { kind: raw.kind as ScheduleForm["kind"] };
  if (typeof raw.every === "number" && Number.isFinite(raw.every)) form.every = raw.every;
  if (typeof raw.at === "string") form.at = raw.at;
  if (Array.isArray(raw.days)) form.days = raw.days.filter((d): d is number => typeof d === "number" && Number.isInteger(d));
  if (typeof raw.cron === "string") form.cron = raw.cron;
  if (typeof raw.on === "string") form.on = raw.on;
  if (typeof raw.date === "string") form.date = raw.date;
  // Never export or trust a personal IANA time zone (location privacy); the recipient's own device zone applies.
  return validateSchedule(form) === null ? form : undefined;
}

/** Every 3 months, or once a year: what a Mini from before there was a choice takes for every month. */
export const runsMonthsApart = (f: ScheduleForm | undefined): boolean => f?.kind === "monthly" && monthStep(f) > 1;

// ---------------------------------------------------------------- writing

/** Fields that name a Bot, a chat or a run of the person's own. */
const OWN_ID = /^(?:bot|conversation|chat|thread|routine|run|session)(?:id|ids|title)$/;
const WHOLE_TEMPLATE = /^\s*\{\{[^{}]*\}\}\s*$/;
const TEMPLATE_PIECES = /(\{\{[^{}]*\}\})/;

/** A text without what looks like a password or key; its `{{templates}}` stay as they are. */
const noSecrets = (text: string): string => text.split(TEMPLATE_PIECES).map((s, i) => (i % 2 ? s : maskSecrets(s))).join("");

export interface RecipeFile {
  name: string;
  text: string;
  /** What was left out, each a sentence. */
  left: string[];
}

/** The values a file would carry for the recipe's inputs, for the person to look over first. */
export const fileDefaults = (recipe: Recipe): { label: string; value: string }[] =>
  recipe.inputs.filter((i) => i.default && !OWN_THINGS.has(i.type) && !secretInput(i)).map((i) => ({ label: i.label, value: noSecrets(i.default ?? "") }));

/** The values typed into a routine's inputs that a file could carry: not a password or key, nor something of the person's own. */
const typedInto = (recipe: Recipe, r: Routine): { name: string; label: string; value: string }[] =>
  recipe.inputs.flatMap((i) => {
    const value: unknown = isRecord(r.inputs) ? r.inputs[i.name] : undefined;
    return typeof value === "string" && value && !OWN_THINGS.has(i.type) && !secretInput(i) ? [{ name: i.name, label: i.label, value }] : [];
  });
/** Those of every routine that would go, for the person to look over first. */
export const routineValues = (recipe: Recipe, routines: readonly Routine[] = []): { label: string; value: string }[] =>
  shareableRoutinesOf(recipe, routines).flatMap((r) => typedInto(recipe, r).map((v) => ({ label: `${v.label}, in “${r.label}”`, value: noSecrets(v.value) })));

export const secretInput = (i: RecipeInput): boolean => secretKey(i.name) || secretKey(i.label);

/** "Digest: May/June" → "Digest May June.mini-recipe.json", a name every system takes. */
export function recipeFileName(title: string): string {
  const base = seen(title).replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  return `${[...base].slice(0, 60).join("").trim() || "Recipe"}${FILE_ENDING}`;
}

/** Routines belonging to `recipe` that can travel in a file (not heartbeats, recipe notes, or cover routines). */
export const shareableRoutinesOf = (recipe: Recipe, routines: readonly Routine[] = []): Routine[] =>
  routines.filter((r) => r.recipeId === recipe.id && !r.heartbeat && !r.note && !r.cover).slice(0, MAX_FILE_ROUTINES);

/**
 * `reader`: what the person at the other end does with it, for what is said of the things left out. `routineValues`: what was
 * typed into the routines goes along; absent, each goes without it.
 */
export function makeRecipeFile(recipe: Recipe, o: { defaults: boolean; reader?: string; routines?: readonly Routine[]; routineValues?: boolean }): RecipeFile {
  const reader = o.reader ?? "opens the file";
  const left: string[] = [];
  const say = (s: string) => { if (!left.includes(s)) left.push(s); };
  const words = (text: string, where: string): string => {
    const out = noSecrets(text);
    if (out !== text) say(`Part of ${where}, which looks like a password or key.`);
    return out;
  };
  const inputs = recipe.inputs.map((i) => {
    const secret = !!i.default && secretInput(i);
    const own = !!i.default && OWN_THINGS.has(i.type); // an id means nothing to anyone else
    if (own) say(`The ${i.type} chosen for “${i.label}”, which is yours alone. Whoever ${reader} picks one of theirs.`);
    else if (secret) say(`The value filled in for “${i.label}”, which looks like a password or key.`);
    return {
      name: i.name, label: words(i.label, `the input “${i.name}”`), type: i.type, ...(i.required ? { required: true } : {}),
      ...(o.defaults && i.default && !secret && !own ? { default: words(i.default, `the value of “${i.label}”`) } : {}),
      ...(i.options ? { options: i.options.map((x) => words(x, `the input “${i.name}”`)) } : {}),
      ...(i.placeholder ? { placeholder: words(i.placeholder, `the input “${i.name}”`) } : {}),
      ...(i.multiline ? { multiline: true } : {}),
    };
  });
  const steps = recipe.steps.map((s, n) => {
    const at = `step ${n + 1}`;
    const clean = (v: unknown, key: string): unknown => {
      const set = v !== undefined && v !== null && v !== "" && typeof v !== "boolean";
      if (key && set && !(typeof v === "string" && WHOLE_TEMPLATE.test(v))) {
        const id = OWN_ID.test(keyWords(key).join(""));
        if (id) {
          if (s.action === BOT_TRIGGER) say(`The Bot that ${at} starts. Whoever ${reader} picks one of theirs.`);
          else say(`“${keyLabel(key)}” in ${at}, which is yours alone. Whoever ${reader} fills in their own.`);
          return Array.isArray(v) ? [] : "";
        }
        if (secretKey(key) && hidesValue(key, v)) { say(`“${keyLabel(key)}” in ${at}, which looks like a password or key.`); return Array.isArray(v) ? [] : isRecord(v) ? {} : ""; }
      }
      if (typeof v === "string") return words(v, at);
      if (Array.isArray(v)) return v.map((x) => clean(x, ""));
      if (isRecord(v) && secretPair(v) && v.value && !(typeof v.value === "string" && WHOLE_TEMPLATE.test(v.value))) {
        // A header or a variable kept as a name and a value: { name: "Authorization", value: "…" }.
        say(`A value in ${at}, which looks like a password or key.`);
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "value" ? "" : clean(x, k)]));
      }
      if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, k)]));
      return v;
    };
    return { action: s.action, ...(s.label ? { label: words(s.label, at) } : {}), ...(s.input ? { input: clean(s.input, "") } : {}), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each ? { each: s.each } : {}), ...(s.when ? { when: { ...s.when, value: words(s.when.value, at) } } : {}) };
  });
  const suggested = cleanScheduleForFile(recipe.suggested);
  const sharedRoutines: SharedRoutine[] = [];
  for (const r of shareableRoutinesOf(recipe, o.routines)) {
    const schedule = cleanScheduleForFile(r.schedule);
    if (!schedule) continue;
    const portableEvent = r.triggerOnEvent && knownEvent(r.triggerOnEvent) && !PERSONAL_EVENTS.has(r.triggerOnEvent) ? r.triggerOnEvent : undefined;
    if (schedule.kind === "event" && !portableEvent) {
      say(`The trigger for “${r.label}”, which points to something on your Mini alone.`);
      continue;
    }
    if (r.botTrigger) say(`The Bot triggered after “${r.label}”. Whoever ${reader} picks one of theirs.`);
    const cleanInputs = Object.fromEntries(o.routineValues ? typedInto(recipe, r).map((v) => [v.name, words(v.value, `the routine “${r.label}”`)]) : []);
    const cleanEventInputs = portableEvent && isRecord(r.eventInputs)
      ? Object.fromEntries(Object.entries(r.eventInputs).filter(([k, v]) => typeof v === "string" && v && recipe.inputs.some((i) => i.name === k)))
      : undefined;
    sharedRoutines.push({
      label: words(r.label, "a routine name").slice(0, 80) || recipe.title.slice(0, 80),
      schedule,
      ...(Object.keys(cleanInputs).length ? { inputs: cleanInputs } : {}),
      ...(typeof r.catchUp === "boolean" ? { catchUp: r.catchUp } : {}),
      ...(NOTIFY_MODES.has(r.notify) ? { notify: r.notify } : {}),
      ...(portableEvent ? { triggerOnEvent: portableEvent } : {}),
      ...(cleanEventInputs && Object.keys(cleanEventInputs).length ? { eventInputs: cleanEventInputs } : {}),
      ...(typeof r.cooldownSec === "number" && Number.isFinite(r.cooldownSec) && r.cooldownSec >= 0 ? { cooldownSec: r.cooldownSec } : {}),
      ...(typeof r.perDay === "number" && Number.isInteger(r.perDay) && r.perDay > 0 ? { perDay: r.perDay } : {}),
      ...(r.respectFocus ? { respectFocus: true } : {}),
    });
  }
  const out = {
    format: FILE_FORMAT,
    version: [suggested, ...sharedRoutines.map((r) => r.schedule)].some(runsMonthsApart) ? FILE_VERSION : sharedRoutines.length > 0 ? 4 : recipe.steps.some(isQuestion) ? 3 : recipe.steps.some((s) => s.each || s.when) ? 2 : 1,
    recipe: {
      title: words(recipe.title, "the title"), description: words(recipe.description, "the description"), icon: recipe.icon, category: recipe.category, mode: recipe.mode,
      inputs, steps, prompt: words(recipe.prompt, "what the agent is asked"), apps: recipe.apps, actions: recipe.actions,
      ...(suggested ? { suggested } : {}),
    },
    ...(sharedRoutines.length > 0 ? { routines: sharedRoutines } : {}),
  };
  return { name: recipeFileName(recipe.title), text: `${JSON.stringify(out, null, 2)}\n`, left };
}

// ---------------------------------------------------------------- reading

/**
 * Characters that take no room on screen but change what a text says or hide more text in it: controls, direction
 * overrides, zero-width, tag and variation characters, and letters drawn as nothing.
 */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: each of these is looked for on its own
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;
/** New lines and tabs, and the few format characters that are drawn (Arabic number signs and the like). */
const DRAWN = /^[\n\r\t\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2]$/;
const ONE_UNSEEN = new RegExp(UNSEEN.source, "u");
/** Is there a character here, and does it show? */
const shows = (c: string | undefined): boolean => !!c && !/\s/.test(c) && !ONE_UNSEEN.test(c);
/**
 * The two joiners stay between two characters that show, because several languages and emoji are written with them, and so
 * does the mark for how an emoji or a Mongolian letter is drawn. More than one in a row can only be hiding something.
 */
export function seen(text: string): string {
  return text.replace(UNSEEN, (c: string, at: number) => {
    if (DRAWN.test(c)) return c;
    const before = text.slice(Math.max(0, at - 2), at);
    if (c === "\ufe0e" || c === "\ufe0f") return shows([...before].at(-1)) ? c : "";
    if (c >= "\u180b" && c <= "\u180f") return /[\u1820-\u18aa]$/.test(before) ? c : "";
    if (c !== "\u200c" && c !== "\u200d") return "";
    return shows([...before.replace(/\ufe0f$/, "")].at(-1)) && shows([...text.slice(at + 1, at + 3)][0]) ? c : "";
  }).replace(/\r(?!\n)/g, "\n");
}

export interface OpenedRecipe {
  /** Checked, but not yet a saved recipe: its id is only a placeholder, and `bots` still need a Bot. */
  recipe: Recipe;
  /** The file asked for Full mode. */
  askedFull: boolean;
  /** Characters that can't be seen were taken out. */
  hadHidden: boolean;
  /** The steps (0-based) that start a Bot: the person picks which. */
  bots: number[];
  /** Portable schedules/routines included in the file. Imported routines always start paused until enabled. */
  routines: SharedRoutine[];
}

const NOT_ONE = "This file isn’t a recipe saved from Mini.";

/** A recipe file's text as a recipe to look over, or an error in plain words. */
export function readRecipeFile(text: string): OpenedRecipe {
  if (text.length > MAX_FILE_BYTES) throw new Error("This file is too big to be a recipe.");
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\ufeff/, "")); } catch { throw new Error(NOT_ONE); }
  if (!isRecord(raw) || raw.format !== FILE_FORMAT || !isRecord(raw.recipe)) throw new Error(NOT_ONE);
  if (typeof raw.version !== "number" || raw.version < 1) throw new Error(NOT_ONE);
  if (raw.version > FILE_VERSION) throw new Error("This recipe was saved by a newer Mini. Update Mini, then open it again.");
  let hadHidden = false;
  const clean = (v: unknown, depth = 0): unknown => {
    if (typeof v === "string") { const s = seen(v); if (s !== v) hadHidden = true; return s; }
    if (typeof v !== "object" || v === null) return v;
    if (depth > MAX_DEPTH + 4) throw new Error(TOO_MUCH);
    if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), clean(x, depth + 1)]));
  };
  const f = clean(raw.recipe) as Record<string, unknown>;
  const oneLine = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  if (list(f.actions).length > MAX_ACTIONS || list(f.actions).some((a) => typeof a !== "string" || a.length > 120)) throw new Error("This recipe names more actions than can be looked over here.");
  const bots: number[] = [];
  const suggested = cleanScheduleForFile(f.suggested);
  const recipe = validateRecipe({
    title: oneLine(f.title), description: oneLine(f.description), category: f.category, prompt: f.prompt,
    icon: typeof f.icon === "string" && /^[a-z0-9-]{1,32}$/.test(f.icon) ? f.icon : "wand",
    mode: f.mode === "full" ? "ask" : f.mode,
    apps: f.apps, actions: f.actions,
    ...(suggested ? { suggested } : {}),
    inputs: list(f.inputs).map((i) => (isRecord(i) ? { name: i.name, label: oneLine(i.label), type: i.type, required: i.required, default: i.default, placeholder: oneLine(i.placeholder), multiline: i.multiline, options: list(i.options).map((o) => String(oneLine(o)).slice(0, 200)) } : i)),
    // A Bot is the person's own: which one a step starts is never taken from a file.
    steps: list(f.steps).map((s, n) => {
      if (!isRecord(s)) return s;
      const step = { action: s.action, label: oneLine(s.label), ask: s.ask, onFail: s.onFail, input: s.input, each: s.each, when: s.when };
      if (s.action !== BOT_TRIGGER) return step;
      bots.push(n);
      const given = isRecord(s.input) ? s.input : {};
      return { ...step, input: { event: given.event, payload: given.payload, botId: "?" } };
    }),
  });
  for (const [n, s] of recipe.steps.entries()) {
    if (bots.includes(n)) { const { botId: _b, ...rest } = s.input ?? {}; s.input = rest; }
    if (stepRows(s.input).length > MAX_STEP_ROWS) throw new Error(TOO_MUCH);
  }
  const routines: SharedRoutine[] = [];
  if (Array.isArray(raw.routines)) {
    const cleanedRoutines = clean(raw.routines) as unknown[];
    const inputNames = new Set(recipe.inputs.map((i) => i.name));
    for (const item of cleanedRoutines.slice(0, MAX_FILE_ROUTINES)) {
      if (!isRecord(item)) continue;
      const schedule = cleanScheduleForFile(item.schedule);
      if (!schedule) continue;
      const triggerOnEvent = typeof item.triggerOnEvent === "string" && knownEvent(item.triggerOnEvent) && !PERSONAL_EVENTS.has(item.triggerOnEvent) ? item.triggerOnEvent : undefined;
      if (schedule.kind === "event" && !triggerOnEvent) continue;
      const label = typeof item.label === "string" && oneLine(item.label) ? String(oneLine(item.label)).slice(0, 80) : recipe.title.slice(0, 80);
      const inputs: Record<string, string> = {};
      if (isRecord(item.inputs)) {
        for (const [k, v] of Object.entries(item.inputs)) {
          if (inputNames.has(k) && typeof v === "string" && v.length <= 2000) inputs[k] = v;
        }
      }
      const eventInputs: Record<string, string> = {};
      if (triggerOnEvent && isRecord(item.eventInputs)) {
        for (const [k, v] of Object.entries(item.eventInputs)) {
          if (inputNames.has(k) && typeof v === "string" && v.length <= 120) eventInputs[k] = v;
        }
      }
      routines.push({
        label,
        schedule,
        ...(Object.keys(inputs).length ? { inputs } : {}),
        ...(typeof item.catchUp === "boolean" ? { catchUp: item.catchUp } : {}),
        ...(NOTIFY_MODES.has(item.notify) ? { notify: item.notify as Routine["notify"] } : {}),
        ...(triggerOnEvent ? { triggerOnEvent } : {}),
        ...(Object.keys(eventInputs).length ? { eventInputs } : {}),
        ...(typeof item.cooldownSec === "number" && Number.isFinite(item.cooldownSec) && item.cooldownSec >= 0 && item.cooldownSec <= 86400 ? { cooldownSec: item.cooldownSec } : {}),
        ...(typeof item.perDay === "number" && Number.isInteger(item.perDay) && item.perDay > 0 && item.perDay <= 500 ? { perDay: item.perDay } : {}),
        ...(item.respectFocus === true ? { respectFocus: true } : {}),
      });
    }
  }
  return { recipe, askedFull: f.mode === "full", hadHidden, bots, routines };
}

/** Turns routines imported from a recipe file into paused (`enabled: false`) routines attached to `recipe`. */
export function routinesToAdd(opened: OpenedRecipe, recipe: Recipe, tzOffsetMinutes: number, now = Date.now()): Routine[] {
  return opened.routines.map((r): Routine => ({
    id: newId("rt"),
    kind: "recipe",
    recipeId: recipe.id,
    createdBy: "you",
    label: r.label || recipe.title.slice(0, 80),
    inputs: { ...r.inputs },
    schedule: r.schedule,
    ...(r.triggerOnEvent ? { triggerOnEvent: r.triggerOnEvent } : {}),
    ...(r.eventInputs ? { eventInputs: { ...r.eventInputs } } : {}),
    ...(r.cooldownSec !== undefined ? { cooldownSec: r.cooldownSec } : {}),
    ...(r.perDay !== undefined ? { perDay: r.perDay } : {}),
    ...(r.respectFocus ? { respectFocus: true } : {}),
    catchUp: r.catchUp ?? defaultCatchUp(r.schedule),
    notify: r.notify ?? "when-needed",
    // A file carries no routine-specific action override; use the recipe’s reviewed allowance.
    allow: [],
    tzOffsetMinutes,
    enabled: false,
    pausedReason: "Imported from a recipe file — turn it on when you are ready.",
    createdAt: now,
    updatedAt: now,
  }));
}

const TOO_MUCH = "A step in this file holds more than can be looked over here, so it can’t be opened.";

/** A step's input as lines a person can read, every value in full. Throws when it is nested too deep to show. */
export function stepRows(input: unknown): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const walk = (v: unknown, path: string[]) => {
    if (path.length > MAX_DEPTH) throw new Error(TOO_MUCH);
    if (Array.isArray(v) && v.length) { v.forEach((x, i) => { walk(x, [...path, String(i + 1)]); }); return; }
    if (isRecord(v) && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) walk(x, [...path, keyLabel(k)]); return; }
    if (!path.length) return;
    const value = typeof v === "string" ? v : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" ? String(v) : "";
    out.push({ label: path.join(", "), value });
  };
  walk(input, []);
  return out;
}

// ---------------------------------------------------------------- looking it over

/** What the host lists for an action. */
export interface ReviewAction { id: string; appId: string; appName?: string; title: string; sideEffect?: unknown }

/**
 * What a step can do: the host's word for it, or `claims` (its app says it only reads, which nobody checked), `bot` (starts
 * one), `question` (asks the person, and calls no app), `unknown` (the host doesn't say), `missing` (not listed).
 */
export type ReviewDoes = SideEffect | "claims" | "bot" | "question" | "unknown" | "missing";

export const DOES_WORDS: Record<ReviewDoes, string> = {
  none: "Only reads",
  claims: "Its app says it only reads",
  local: "Changes things in Mini",
  external: "Sends something outside Mini",
  destructive: "Deletes or replaces something",
  bot: "Starts a Bot",
  question: "Asks you a question and waits for your answer",
  unknown: "Mini doesn’t say what this step changes",
  missing: "No app here can do this step, so a run stops here",
};

export interface ReviewStep {
  /** The app's own name for the action, or its id when no app here has it. */
  title: string;
  /** What the file calls the step, when that is something else. */
  called?: string;
  action: string;
  does: ReviewDoes;
  /** More that a run would do with it. */
  notes: string[];
  rows: { label: string; value: string }[];
}

export interface ReviewApp { id: string; name: string; here: boolean }
export interface ReviewUse { id: string; title: string; sub: string; here: boolean }

export interface RecipeReview {
  steps: ReviewStep[];
  apps: ReviewApp[];
  /** What the agent may use, or null when the recipe has no agent part. An empty list means it is not held to one. */
  agent: ReviewUse[] | null;
  /** With no agent part: what is on the recipe's list of actions and no step uses. It would count once somebody adds one. */
  spare: ReviewUse[];
}

const MODE_WORD: Record<Mode, string> = { read: "Look only", ask: "Make changes in Mini", full: "Run every step" };
const tally = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/** The fields of a step that were left out because they were the sender's own or a secret, so the person fills in theirs. */
function toFill(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(toFill);
  if (!isRecord(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => ((OWN_ID.test(keyWords(k).join("")) || secretKey(k)) && (x === "" || (Array.isArray(x) && !x.length)) ? [keyLabel(k)] : toFill(x)));
}

/** What a recipe from a file would do here, going by the host's own list of actions. */
export function reviewRecipe(recipe: Recipe, actions: readonly ReviewAction[]): RecipeReview {
  const listed = listedOf(actions);
  const sides = new Map([...listed].map(([id, l]) => [id, l.side] as const));
  const byId = new Map(actions.map((a) => [a.id, a] as const));
  const does = (id: string): ReviewDoes => {
    const l = listed.get(id);
    if (!l) return "missing";
    if (id === BOT_TRIGGER) return "bot";
    return l.side === "none" && practiceRight(id, l) !== "read" ? "claims" : l.side;
  };
  const steps = recipe.steps.map((s): ReviewStep => {
    if (isQuestion(s)) {
      const q = s.input as unknown as QuestionInput;
      return { title: q.question, action: s.action, does: "question", notes: s.when ? [`Runs ${whenWords(s.when, recipe.inputs)}`] : [], rows: [{ label: "Answer", value: answerWords(q) }, ...(q.start ? [{ label: "Starts with", value: q.start }] : [])] };
    }
    const d = does(s.action);
    const title = byId.get(s.action)?.title?.trim() || s.action;
    const side = sides.get(s.action);
    const notes: string[] = [];
    if (s.ask) notes.push("Asks you first, every run");
    if (side && !mayRun(recipe.mode, side === "unknown" ? undefined : side)) notes.push(`A run skips it with “${MODE_WORD[recipe.mode]}”`);
    if (s.onFail) notes.push(s.onFail === "retry" ? (d === "none" ? "Set to try again if it fails" : "Set to try again if it fails, which only steps that just read can do") : "Set to carry on without it if it fails");
    if (s.each) notes.push(`Runs ${eachLong(s.each)}`);
    if (s.when) notes.push(`Runs ${whenWords(s.when, recipe.inputs)}`);
    if (eachAsks(s, side)) notes.push("Turn on “Ask me first” for it in Edit, or a run skips it");
    const fill = s.action === BOT_TRIGGER ? [] : toFill(s.input);
    if (fill.length) notes.push(`Fill in its ${fill.join(" and ")} in Edit before you run it`);
    return { title, ...(s.label && s.label !== title ? { called: s.label } : {}), action: s.action, does: d, notes, rows: stepRows(s.input) };
  });

  const apps = new Map<string, ReviewApp>();
  const here = new Map(actions.map((a) => [a.appId, a.appName] as const));
  // An app that isn't here is named by its id unless Mini knows it: the last part of an id can pass for another app.
  const need = (id: string) => { if (id && id !== APP_ID && !apps.has(id)) apps.set(id, { id, name: here.get(id) || APP_INFO[id]?.name || id, here: here.has(id) }); };
  for (const p of recipe.actions) for (const a of actions) if (allowed([p], a.id)) need(a.appId);
  for (const id of recipe.apps) need(id);
  const hasAgent = !!recipe.prompt.trim();
  if (hasAgent || recipe.steps.some((s) => s.action === BOT_TRIGGER)) need(AGENT_APP);

  const use = (p: string): ReviewUse => {
    if (!p.endsWith(".*")) {
      const d = does(p);
      return { id: p, title: byId.get(p)?.title?.trim() || p, sub: d === "missing" ? "Not here" : DOES_WORDS[d], here: d !== "missing" };
    }
    const hit = [...sides].filter(([id]) => allowed([p], id));
    const n = (...s: (SideEffect | "unknown")[]) => hit.filter(([, side]) => s.includes(side)).length;
    const owner = new Set(actions.filter((a) => allowed([p], a.id)).map((a) => here.get(a.appId) || APP_INFO[a.appId]?.name || a.appId));
    const sub = [...tally(n("none"), "reads", "read"), ...tally(n("local"), "changes things in Mini", "change things in Mini"), ...tally(n("external"), "sends something outside", "send something outside"), ...tally(n("destructive"), "deletes or replaces", "delete or replace"), ...tally(n("unknown"), "doesn’t say what it changes", "don’t say what they change")].join(", ");
    return { id: p, title: hit.length ? `Everything in ${[...owner].join(" and ")}` : p, sub: hit.length ? `${sub}, and anything it adds later` : "Not here", here: hit.length > 0 };
  };
  return {
    steps, apps: [...apps.values()],
    agent: hasAgent ? recipe.actions.map(use) : null,
    spare: hasAgent ? [] : recipe.actions.filter((p) => !recipe.steps.some((s) => s.action === p)).map(use),
  };
}

/** A new id for a recipe from a file: never one that is taken, so nothing the person has is written over. */
export function newRecipeId(title: string, taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `${slugify(title).slice(0, 30).replace(/-+$/, "")}-${newId("f").slice(2)}`;
    if (!taken.has(id)) return id;
  }
}

/** The recipe as it would be kept: yours, with a new id and the Bots you picked (by step, 0-based). */
export function recipeToAdd(opened: OpenedRecipe, taken: ReadonlySet<string>, picked: Readonly<Record<number, { id: string; title: string }>>, apps: readonly ReviewApp[]): Recipe {
  const steps = opened.recipe.steps.map((s, n): RecipeStep => {
    if (!opened.bots.includes(n)) return s;
    const bot = picked[n];
    if (!bot?.id) throw new Error(`Choose a Bot for step ${n + 1} first.`);
    return { ...s, input: { event: STEP_EVENT, ...s.input, botId: bot.id, ...(bot.title ? { botTitle: bot.title } : {}) } };
  });
  return validateRecipe({ ...opened.recipe, id: newRecipeId(opened.recipe.title, taken), steps, apps: [...new Set([...opened.recipe.apps, ...apps.filter((a) => a.here && a.id !== AGENT_APP).map((a) => a.id)])] });
}
