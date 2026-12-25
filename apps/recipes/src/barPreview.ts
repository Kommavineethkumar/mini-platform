// "The bar knows the pane", a dry run in the Recipes pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files, the Browser, the Editor and Focus draw theirs; this is Recipes'. While the command bar is
// open over Recipes and the person arrows onto running a recipe, running a routine now, or pausing or resuming a routine,
// the shell asks Recipes to draw what it would do. These actions are declared local, so the bar runs them on Return with no
// confirm step, yet a recipe's steps can reach other apps: the dry run is the look before that press, step by step, in the
// same order and with the same gates the worker uses (the recipe's list of actions, the routine's list, its mode, steps that
// ask first, an app that is not installed).
//
// Since one undo came to Recipes (undo.ts), the strip also says whether Undo in the bar can take a pause or a resume back,
// and that of a run only the steps that can be undone come back.
//
// Pure: worked out only from what the view already holds (the recipes, routines and installed actions as last listed).
// Nothing is read, written, stored or sent. Return in the bar runs the action as before, through the usual path.
import { notHere } from "./whyFailed";
import {
  type Mode, type Recipe, type Routine, type SideEffect,
  BOT_TRIGGER, MODE_INFO, OWN_ACTIONS, stepAllowed, describeSchedule, describeWhen, formatWhen, gateReason, isHeartbeat, mayRun, nextRuns, stepName,
} from "./core";
import { isQuestion } from "./question";
import { ended, nextRunOf } from "./skip";
import { EACH_ASKS, eachAsks, eachLong, whenWords } from "./stepEach";
import { fillFor, needsEvent } from "./events";
import { eventOf } from "./when";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** A routine as the view lists it: the stored routine, with the host's next run when known. */
export type DryRoutine = Pick<Routine, "id" | "label" | "recipeId" | "enabled" | "schedule" | "tzOffsetMinutes" | "inputs" | "allow">
  & Partial<Pick<Routine, "kind" | "heartbeat" | "pausedReason" | "createdBy" | "botTrigger" | "mode" | "skipUntil" | "endsAt" | "when" | "triggerOnEvent" | "eventInputs">>
  & { host?: { nextAt?: number | null; pausedReason?: string | null } };

/** What the view holds when the shell asks. */
export interface RecipesDryContext {
  /** The recipes as last listed, or null before the first list. */
  recipes: readonly Recipe[] | null;
  /** The routines as last listed, or null before the first list. */
  routines: readonly DryRoutine[] | null;
  /** Installed actions and their side effects; empty until listed, and then side effects can't be told. */
  actions: readonly { id: string; sideEffect: SideEffect }[];
  /** The recipe open in the pane's panel, if any, to name its id when none is typed. */
  openRecipeId: string | null;
  /** The routine open (expanded or being edited), if any. */
  openRoutineId: string | null;
  /** Now, in milliseconds. */
  now: number;
  /** The device's offset from UTC in minutes, for times. */
  tz: number;
}

export type RecipesDryAction = "run" | "routineRun" | "pause" | "resume";

/** What happens to one step: it runs, or why it would not. */
export type StepFate = "runs" | "unknown" | "notAllowed" | "missing" | "without" | "mode" | "asks" | "after";
export interface DryStep { name: string; fate: StepFate; why: string }

/** The agent part of a run, when the recipe has a prompt. */
export type AgentPart = "none" | "answer" | "background" | "notReached";

export type RecipesDryRun =
  | { kind: "run"; title: string; mode: Mode; steps: DryStep[]; more: number; agent: AgentPart; inputProblem: string | null }
  | { kind: "routineRun"; label: string; title: string; mode: Mode; steps: DryStep[]; more: number; agent: AgentPart; inputProblem: string | null; paused: boolean; asAsk: boolean; bot: string | null }
  | { kind: "heartbeat"; label: string; chat: string; prompt: string; paused: boolean }
  | { kind: "pause"; label: string; already: boolean; next: string | null; schedule: string }
  | { kind: "resume"; label: string; already: boolean; next: string | null; schedule: string; reason: string | null }
  | { kind: "refused"; action: RecipesDryAction; problem: string; hint: string | null };

const ACTIONS: Record<string, RecipesDryAction> = {
  "recipes.run.v1": "run",
  "recipes.routine.run.v1": "routineRun",
  "recipes.routine.pause.v1": "pause",
  "recipes.routine.resume.v1": "resume",
};
/** The ids this module dry-runs, so the manifest declares a preview on exactly these. */
export const DRY_ACTIONS = Object.keys(ACTIONS);

/** This app's own step actions, which the worker runs in-process (worker.ts `OWN`). */
const OWN_SIDE: Record<string, SideEffect> = Object.fromEntries(OWN_ACTIONS.map((a) => [a.id, a.sideEffect]));

/** Steps listed in the strip; the rest are counted. */
export const STEPS_SHOWN = 4;
const LABEL_MAX = 120;
const NAME_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** A name as the bar shows it: one line, invisible characters made visible, long ones cut. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(HIDDEN, "�").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? `${(tries[tries.length - 1] ?? "").slice(0, LABEL_MAX - 1)}…`;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const q = (s: string) => `“${short(s)}”`;

/** Up to two ids close to what was typed, by id or title, to say which one may have been meant. */
function closeTo(typed: string, items: readonly { id: string; name: string }[]): string | null {
  const t = typed.trim().toLowerCase();
  if (!t) return null;
  const hits = items.filter((i) => i.id.toLowerCase().includes(t) || i.name.toLowerCase().includes(t) || t.includes(i.id.toLowerCase())).slice(0, 2);
  return hits.length ? `Did you mean ${hits.map((h) => `${q(h.name)} (${h.id})`).join(" or ")}?` : null;
}

const refused = (action: RecipesDryAction, problem: string, label: string, hint: string | null = null) =>
  ({ run: { kind: "refused", action, problem, hint } as RecipesDryRun, label: fitLabel(label) });

/** Whether the inputs would pass the worker's check (core `resolveInputs`), and what it would say when not. */
function inputProblem(recipe: Recipe, given: Readonly<Record<string, string>>): string | null {
  for (const i of recipe.inputs) {
    const v = (given[i.name] ?? "").trim() || i.default || "";
    if (!v && i.required) return `${i.label} is required, and the bar sends no inputs, so the run would stop before any step.`;
    if (v && i.type === "url" && !/^https?:\/\/\S+$/i.test(v)) return `${i.label} must be a web address, so the run would stop before any step.`;
    if (v && i.type === "choice" && i.options && !i.options.includes(v)) return `${i.label} must be one of its choices, so the run would stop before any step.`;
  }
  return null;
}

/**
 * Each step's fate, in the worker's order (worker.ts `runSteps`): the recipe's and the routine's lists of actions, an app
 * that is not installed (the run stops there), the recipe's mode, then a step that asks first (never said yes to from here).
 */
export function planSteps(recipe: Recipe, allow: readonly string[], actions: RecipesDryContext["actions"], inventoryKnown = actions.length > 0): DryStep[] {
  const sides = new Map(actions.map((a) => [a.id, a.sideEffect] as const));
  const out: DryStep[] = [];
  let stopped = false;
  for (const step of recipe.steps) {
    const name = step.action === BOT_TRIGGER && typeof step.input?.botTitle === "string" && !step.label
      ? `Trigger ${short(step.input.botTitle)}` : short(stepName(step));
    if (stopped) { out.push({ name, fate: "after", why: "not reached, because the run stops before it" }); continue; }
    if (!stepAllowed(recipe.actions, step.action) || (allow.length && !stepAllowed([...allow], step.action))) {
      out.push({ name, fate: "notAllowed", why: "skipped: it is not on the list of allowed actions" });
      continue;
    }
    const side = OWN_SIDE[step.action] ?? sides.get(step.action);
    if (!side) {
      if (!inventoryKnown) { out.push({ name, fate: "unknown", why: "Recipes hasn't listed the installed apps yet, so it can't tell" }); continue; }
      if (step.onFail === "carry") { out.push({ name, fate: "without", why: `left out: ${notHere(step.action)}` }); continue; }
      out.push({ name, fate: "missing", why: `${notHere(step.action)}, so the run would stop here` });
      stopped = true;
      continue;
    }
    if (!mayRun(recipe.mode, side)) { out.push({ name, fate: "mode", why: `skipped: ${gateReason(side)}` }); continue; }
    if (eachAsks(step, side)) { out.push({ name, fate: "asks", why: `skipped: ${EACH_ASKS}` }); continue; }
    if (step.ask) { out.push({ name, fate: "asks", why: "skipped: it asks you first, and the bar can't say yes to it" }); continue; }
    if (isQuestion(step)) { out.push({ name, fate: "runs", why: `would stop here and wait for your answer${step.when ? `, ${whenWords(step.when, recipe.inputs)}` : ""}` }); continue; }
    const extras = [...(step.each ? [eachLong(step.each)] : []), ...(step.when ? [whenWords(step.when, recipe.inputs)] : [])].map((x) => `, ${x}`).join("");
    out.push({ name, fate: "runs", why: `${side === "none" ? "would run, reading only" : side === "local" ? "would run, changing things on this device" : side === "external" ? "would run, and it reaches outside Mini" : "would run, and it deletes"}${extras}` });
  }
  return out;
}

const stopsEarly = (steps: readonly DryStep[]) => steps.some((s) => s.fate === "missing");
const countRuns = (steps: readonly DryStep[]) => steps.filter((s) => s.fate === "runs").length;
const countSkipped = (steps: readonly DryStep[]) => steps.filter((s) => s.fate === "notAllowed" || s.fate === "without" || s.fate === "mode" || s.fate === "asks").length;

function recipeRun(ask: DryAsk, ctx: RecipesDryContext) {
  const recipes = ctx.recipes;
  const typed = typeof ask.input.id === "string" ? ask.input.id.trim() : "";
  if (recipes === null) return refused("run", "Recipes hasn't listed its recipes yet, so it can't tell what this would run.", "Recipes can't tell yet what this would run");
  if (!typed) {
    const open = ctx.openRecipeId ? recipes.find((r) => r.id === ctx.openRecipeId) : undefined;
    const hint = open ? `The recipe open here is ${q(open.title)}, id ${open.id}.` : null;
    return refused("run", "Type the id of the recipe to run.", "Type a recipe's id to see what it would run", hint);
  }
  const recipe = recipes.find((r) => r.id === typed);
  if (!recipe) {
    const hint = closeTo(typed, recipes.map((r) => ({ id: r.id, name: r.title })));
    return refused("run", `There is no recipe with the id ${q(typed)}, so the run would stop with an error.`, `Recipes would refuse this: there is no recipe ${q(typed)}`, hint);
  }
  const steps = planSteps(recipe, [], ctx.actions);
  const problem = inputProblem(recipe, {});
  const headless = ask.input.headless === true;
  const agent: AgentPart = !recipe.prompt.trim() ? "none" : problem || stopsEarly(steps) ? "notReached" : headless ? "background" : "answer";
  const run: RecipesDryRun = { kind: "run", title: recipe.title, mode: recipe.mode, steps: steps.slice(0, STEPS_SHOWN), more: Math.max(0, steps.length - STEPS_SHOWN), agent, inputProblem: problem };
  const name = q(recipe.title);
  const label = problem
    ? fitLabel(`${name} would stop before its first step: ${problem.split(",")[0]}`, `The recipe would stop before its first step`)
    : fitLabel(runLabel(name, steps, agent), runLabel("The recipe", steps, agent));
  return { run, label };
}

function runLabel(who: string, steps: readonly DryStep[], agent: AgentPart): string {
  const runs = countRuns(steps);
  const skipped = countSkipped(steps);
  const parts = [steps.length ? `${who} would run ${plural(runs, "step", "steps")}` : `${who} has no steps`];
  if (skipped) parts.push(`skip ${skipped}`);
  if (stopsEarly(steps)) parts.push("and stop where an app is missing");
  const tail = agent === "background" ? ", then the agent would run its prompt" : agent === "answer" ? ", then answer with its prompt" : "";
  return `${parts.join(", ")}${tail}`;
}

function findRoutine(action: RecipesDryAction, ask: DryAsk, ctx: RecipesDryContext) {
  const routines = ctx.routines;
  const typed = typeof ask.input.id === "string" ? ask.input.id.trim() : "";
  if (routines === null) return { refusal: refused(action, "Recipes hasn't listed its routines yet, so it can't tell.", "Recipes can't tell yet which routine this is") };
  if (!typed) {
    const open = ctx.openRoutineId ? routines.find((r) => r.id === ctx.openRoutineId) : undefined;
    return { refusal: refused(action, "Type the id of the routine.", "Type a routine's id to see what this would do", open ? `The routine open here is ${q(open.label)}, id ${open.id}.` : null) };
  }
  const routine = routines.find((r) => r.id === typed);
  if (!routine) {
    const hint = closeTo(typed, routines.map((r) => ({ id: r.id, name: r.label })));
    return { refusal: refused(action, `There is no routine with the id ${q(typed)}, so this would stop with an error.`, `Recipes would refuse this: there is no routine ${q(typed)}`, hint) };
  }
  return { routine };
}

function routineRun(ask: DryAsk, ctx: RecipesDryContext) {
  const found = findRoutine("routineRun", ask, ctx);
  if (!found.routine) return found.refusal;
  const r = found.routine;
  const paused = !r.enabled;
  if (isHeartbeat(r) && r.heartbeat) {
    const chat = r.heartbeat.chatTitle || "its chat";
    const run: RecipesDryRun = { kind: "heartbeat", label: r.label, chat, prompt: short(r.heartbeat.prompt, 80), paused };
    return { run, label: fitLabel(`${q(r.label)} would send its message into ${q(chat)} now`, `The routine would send its message into its chat now`) };
  }
  const recipe = ctx.recipes?.find((x) => x.id === r.recipeId);
  if (ctx.recipes === null) return refused("routineRun", "Recipes hasn't listed its recipes yet, so it can't tell what this would run.", "Recipes can't tell yet what this would run");
  if (!recipe) {
    return refused("routineRun", `Its recipe ${q(r.recipeId)} was deleted, so nothing would run and the routine would be paused, saying why.`, `${q(r.label)} would not run: its recipe was deleted`);
  }
  const steps = planSteps(recipe, r.allow ?? [], ctx.actions);
  const problem = (r.when ? needsEvent(eventOf(r), recipe.inputs, r.inputs ?? {}, fillFor(eventOf(r), recipe.inputs, r.eventInputs)) : null) ?? inputProblem(recipe, r.inputs ?? {});
  const agent: AgentPart = !recipe.prompt.trim() ? "none" : problem || stopsEarly(steps) ? "notReached" : "background";
  const asAsk = (r.createdBy ?? "you") !== "you";
  const bot = r.botTrigger ? short(r.botTrigger.botTitle || "a bot") : null;
  const run: RecipesDryRun = {
    kind: "routineRun", label: r.label, title: recipe.title, mode: recipe.mode, steps: steps.slice(0, STEPS_SHOWN), more: Math.max(0, steps.length - STEPS_SHOWN),
    agent, inputProblem: problem, paused, asAsk, bot,
  };
  const label = problem
    ? fitLabel(`${q(r.label)} would stop before its first step: ${problem.split(",")[0]}`, `The routine would stop before its first step`)
    : fitLabel(runLabel(q(r.label), steps, agent), runLabel("The routine", steps, agent));
  return { run, label };
}

function nextOf(r: DryRoutine, ctx: RecipesDryContext): number | null {
  return nextRuns(r.schedule, r.tzOffsetMinutes, ctx.now, 1).find((t) => ended(r, ctx.now) || t < (r.endsAt ?? Infinity)) ?? null;
}

function pauseOrResume(op: "pause" | "resume", ask: DryAsk, ctx: RecipesDryContext) {
  const found = findRoutine(op, ask, ctx);
  if (!found.routine) return found.refusal;
  const r = found.routine;
  const zone = r.schedule.timeZone;
  const itself = r.schedule.kind === "event" ? "by itself" : "on its schedule";
  const schedule = r.schedule.kind === "event" ? describeWhen(r) : describeSchedule(r.schedule);
  // As the view shows times (the device's offset), with "Today" and "Tomorrow" in lower case to sit inside a sentence.
  const when = (ms: number) => formatWhen(ms, ctx.tz, ctx.now, zone).replace(/^(Today|Tomorrow)\b/, (w) => w.toLowerCase());
  if (op === "pause") {
    const already = !r.enabled;
    const nextAt = already ? null : (nextRunOf(r, ctx.now) ?? nextOf(r, ctx));
    const run: RecipesDryRun = { kind: "pause", label: r.label, already, next: nextAt === null ? null : when(nextAt), schedule };
    const label = already ? fitLabel(`${q(r.label)} is already paused, so nothing would change`)
      : nextAt !== null ? fitLabel(`${q(r.label)} would stop running on its schedule, so the run due ${when(nextAt)} would not happen`, `The routine would stop running ${itself}`)
        : fitLabel(`${q(r.label)} would stop running ${itself}`);
    return { run, label };
  }
  const already = r.enabled;
  const nextAt = already ? (nextRunOf(r, ctx.now) ?? nextOf(r, ctx)) : nextOf(r, ctx);
  const reason = already ? null : (r.pausedReason ?? r.host?.pausedReason ?? null);
  const run: RecipesDryRun = { kind: "resume", label: r.label, already, next: nextAt === null ? null : when(nextAt), schedule, reason };
  const label = already ? fitLabel(`${q(r.label)} is already on, so nothing would change`)
    : nextAt !== null ? fitLabel(`${q(r.label)} would run on its schedule again, next ${when(nextAt)}`, `The routine would run ${itself} again`)
      : fitLabel(`${q(r.label)} would run ${itself} again`);
  return { run, label };
}

/**
 * What Recipes would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Recipes does not dry-run (its reads, widgets, saving, creating and the scheduled entry point).
 */
export function recipesDryRun(ask: DryAsk, ctx: RecipesDryContext): { run: RecipesDryRun; label: string } | null {
  const op = ACTIONS[ask.action];
  if (!op) return null;
  if (op === "run") return recipeRun(ask, ctx);
  if (op === "routineRun") return routineRun(ask, ctx);
  return pauseOrResume(op, ask, ctx);
}

/** The item the dry run touches, to outline it in the pane: a recipe's card or a routine's row. */
export function dryTarget(ask: DryAsk, run: RecipesDryRun): { recipe?: string; routine?: string } | null {
  if (run.kind === "refused") return null;
  const id = typeof ask.input.id === "string" ? ask.input.id.trim() : "";
  return run.kind === "run" ? { recipe: id } : { routine: id };
}

/** The heading of the strip: what would happen, in a few words. */
export function dryCaption(run: RecipesDryRun): string {
  switch (run.kind) {
    case "run": return `${q(run.title)} would run`;
    case "routineRun": return `${q(run.label)} would run now`;
    case "heartbeat": return `${q(run.label)} would send its message now`;
    case "pause": return run.already ? `${q(run.label)} is already paused` : `${q(run.label)} would pause`;
    case "resume": return run.already ? `${q(run.label)} is already on` : `${q(run.label)} would resume`;
    case "refused": return run.action === "run" || run.action === "routineRun" ? "Recipes can't run this" : "Recipes can't do this";
  }
}

/**
 * Whether Undo in the bar could take the change back (undo.ts), or null when there is nothing to say (nothing would
 * change, or Recipes would refuse). The undo is kept only for a change run from the bar, which is the only place this
 * strip shows.
 */
export function dryUndo(run: RecipesDryRun): string | null {
  switch (run.kind) {
    case "pause": return run.already ? null : "For 10 minutes, Undo in the bar can turn it back on, if it has not changed since.";
    case "resume": return run.already ? null
      : run.reason ? "For 10 minutes, Undo in the bar can pause it again, if it has not changed since, but the note on why it was paused would not come back."
        : "For 10 minutes, Undo in the bar can pause it again, if it has not changed since.";
    case "run":
    case "routineRun": return "For 10 minutes, Undo in the bar takes back the steps that can be undone. The others stay as they are.";
    case "heartbeat": return "Undo in the bar can't take this back: the message would already be in the chat.";
    case "refused": return null;
  }
}

/** The lines under it: what is kept, what the agent does, what changes. Steps are drawn apart (`run.steps`). */
export function dryDetail(run: RecipesDryRun): string[] {
  switch (run.kind) {
    case "run":
    case "routineRun": {
      const lines: string[] = [];
      if (run.kind === "routineRun") {
        lines.push(`It runs the recipe ${q(run.title)} with the routine's saved inputs and keeps the result in its history.`);
        if (run.paused) lines.push("It is paused, but running it now from here still runs it once. It stays paused.");
        lines.push("If it is already running, this run is skipped.");
      }
      if (run.inputProblem) lines.push(run.inputProblem);
      else if (!run.steps.length && run.more === 0) lines.push("It has no steps of its own.");
      const mode = `with “${MODE_INFO[run.mode].label}”`;
      if (run.agent === "background") lines.push(`Then the agent would run its prompt in the background, ${run.kind === "routineRun" && run.asAsk ? "and ask you first, since someone else made the routine" : mode}.`);
      else if (run.agent === "answer") lines.push("Its prompt would come back in the answer. The agent part runs only from Recipes' own Run.");
      else if (run.agent === "notReached") lines.push("Its prompt would not reach the agent, because the run stops first.");
      if (run.kind === "routineRun" && run.bot) {
        if (run.inputProblem) lines.push(`The follow-up Bot ${q(run.bot)} would not run because the saved inputs need attention.`);
        else if (!mayRun(run.mode, "local")) lines.push(`“Look only” skips the follow-up Bot ${q(run.bot)}.`);
        else lines.push(`Afterwards it would trigger ${q(run.bot)}.`);
      }
      return lines;
    }
    case "heartbeat": return [
      `It would send ${q(run.prompt)} into ${q(run.chat)} as the next message, and the agent would answer there.`,
      ...(run.paused ? ["It is paused, but running it now from here still runs it once. It stays paused."] : []),
    ];
    case "pause": return run.already ? ["Nothing would change."]
      : [`${run.schedule}. ${run.next !== null ? `The run due ${run.next} would not happen. ` : ""}Its history and settings are kept, and Resume turns it back on.`];
    case "resume": return run.already ? ["Nothing would change."]
      : [
        `${run.schedule}${run.next !== null ? `, next ${run.next}` : ""}. Its count of failed runs starts again from none.`,
        ...(run.reason ? [`The note on why it was paused would go: “${short(run.reason, 80)}”.`] : []),
      ];
    case "refused": return [run.problem, ...(run.hint ? [run.hint] : [])];
  }
}
