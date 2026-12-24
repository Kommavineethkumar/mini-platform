// "Practice run" (Labs, `labsPractice`): go through a recipe's steps as a run would, but only read. A step is really called
// only when two things hold: the host lists its action as `sideEffect: "none"`, and it is one of Mini's own actions on the
// checked list below (`READS`). Every other step is left alone and says exactly what it would send. Nothing here saves,
// counts, sends an event or writes history.
//
// It runs in the view, not in a new worker action, on purpose:
//   - the view calls each reading step as this app (`mini.call`), which is what the worker's `ctx.invoke` does in a real run,
//     so the host applies the same grant, the same rules and the same questions to it;
//   - there is no action to call, so an agent, a schedule or another app cannot start a practice: only a press in the sheet can;
//   - Stop takes effect at once.
// The gates are the worker's (`runSteps`), in its order: the recipe's list of actions, an app that is missing (the run stops
// there), the recipe's mode, a step that asks first. Whether a step only reads is decided from the host's list as read when the
// practice starts and from `READS`, never from the recipe. An action the list does not vouch for counts as one that changes
// something. The host's word alone is not enough: "none" is what an app says of itself, and some actions listed so still
// change something (Focus ends a block that ran out, Team Board makes the first board, Check-in moves its schedules).
//
// Pure: the host's list and the calls are handed in.
import { type OnFail, type Recipe, type RecipeStep, type SideEffect, ASK_SKIPPED, BOT_TRIGGER, stepAllowed, composePrompt, eventContextBlock, fillInput, fillText, gateReason, mayRun, needsFailed, noResult, render, slimOutput, stepName, takesGaps, templateVars } from "./core";
import { askNow, shownQuestion } from "./asking";
import { type EachOutput, nameOfItem, namesOfItems } from "./runEach";
import { EACH_ASKS, MAX_EACH, eachAsks, eachThing, needOf, needsRun, whenWords } from "./stepEach";
import { DEEP, RUNS_RECIPE } from "./innerRuns";
import { isQuestion } from "./question";
import { gateStep } from "./stepGate";
import { fitInput, schemaOf } from "./fitInput";
import { STARTED_BY_PERSON } from "./privateReads";
import { type Part, Mixed, maskSecrets, secretKey } from "./readable";
import { type EventAnswers, type Happened, hideEvent } from "./whenFire";

/**
 * What became of a step in a practice:
 *   read     really run, because it only reads        failed   tried to read and could not; a real run would stop here
 *   held     not run: it would change something       asks     not run: it asks the person first in a real run
 *   waits    says it only reads, but a step that did not run gives what it needs or may change what it finds, or its app is not checked
 *   question it stops here to ask the person, and goes on with the answer
 *   screen   only moves what is on screen, so it is left alone
 *   skipped  a real run would skip it too (the recipe's list of actions, or its mode)
 *   missing  no installed app provides it; a real run would stop here
 *   after    a real run would have stopped before it  stopped  the person stopped the practice first
 *   reading  being read now                           todo     its turn has not come
 */
export type PracticeFate = "read" | "failed" | "held" | "asks" | "question" | "waits" | "screen" | "skipped" | "missing" | "after" | "stopped" | "reading" | "todo";

export interface PracticeStep {
  name: string;
  action: string;
  fate: PracticeFate;
  /** Why, or what it would do, in words. */
  why: string;
  /** What it was given, or would be: strings with a part from a step that did not run are `Mixed`. */
  input?: unknown;
  /** What it found (a step that was read). */
  output?: unknown;
  /** The step before it (1-based) that would have changed something first, so what it found is how things are now. */
  before?: number;
  /** A real run would leave it out because there is nothing for it to do. */
  quiet?: true;
  /** It failed, and a real run would carry on without it. */
  carried?: boolean;
  /** It runs another recipe: what each step of that one would do, and whether Mini's agent would do a part of it. */
  inside?: PracticeStep[];
  insideAgent?: true;
}

export interface PracticeAgent {
  /** Would it get its prompt? Not when a real run stops before it. */
  reached: boolean;
  parts: Part[];
  /** The steps (1-based) that did not run and whose results are added to the prompt in a real run. */
  later: number[];
}

export interface PracticeResult {
  recipeId: string;
  steps: PracticeStep[];
  agent: PracticeAgent | null;
  stopped: boolean;
  /** One line for the whole practice. */
  line: string;
  /** Where its steps may change something: what is read there afterwards could be something else. */
  changes: string[];
}

export interface ListedAction { id: string; appId?: unknown; sideEffect?: unknown; /** Its JSON schema. */ input?: unknown }

export interface PracticeDeps {
  now: number;
  /** Minutes east of UTC, for the dates in templates. */
  tz: number;
  /** The host's list of actions, read when the practice starts. */
  list: () => Promise<readonly ListedAction[]>;
  /** Call one reading action as this app. */
  call: (action: string, input: unknown, signal: AbortSignal) => Promise<unknown>;
  explain: (e: unknown) => string;
  signal: AbortSignal;
  /** What a real run would do after this error, by the step's `onFail` (`afterError`, stepFail.ts). */
  failRules?: (onFail: RecipeStep["onFail"], error: unknown) => "stop" | OnFail;
  /**
   * As a routine that something started would run it (whenTry.ts): with its own list of allowed actions, no step that asks
   * first, and with the event and its answers as the run gets them (whenFire.ts `eventAnswers`).
   */
  routine?: { allow: string[]; event: Happened; answers: EventAnswers };
  /** The steps so far, after each change. */
  onSteps?: (steps: PracticeStep[]) => void;
  /** Look up a recipe that a step runs, to go through that one's steps too. Without it, or when it is not found, such a step only says that it runs one. */
  recipe?: (id: string) => Promise<Recipe | undefined>;
  /** Set for a recipe that a step of another one runs (`goInside`): the ids of the ones around it, the places those may have changed first, and whether its inputs hold what only a run knows. */
  within?: { above: readonly string[]; changed: readonly string[]; guess: boolean };
}

const SIDES: readonly SideEffect[] = ["none", "local", "external", "destructive"];
/**
 * Mini's own actions a practice may call: each one was read through and only reads. An action missing here is not run, so a new
 * one waits for a real run until somebody has checked it. Left out on purpose, though listed as reading: the ones a view
 * answers (calling one opens that app, and may load a page), all of the Agent's (some repair their lists or keep health
 * marks), `focus.digest.list` (ends a block that ran out), Team Board's and Check-in's (make the
 * first board, move schedules), and Recipes' routine lists (keep the schedule in step).
 */
const READS: ReadonlySet<string> = new Set([
  "articles.recipes.highlights.v1", "articles.recipes.unread.v1",
  "belongings.coming.v1", "belongings.insurance.v1", "bills.list.v1", "bills.upcoming.v1",
  "browser.bookmarks.list.v1", "browser.history.search.v1", "browser.tabs.export.v1", "browser.tabs.list.v1",
  "capital.analytics.weekly.v1", "capital.backlog.list.v1", "capital.hour.list.v1", "capital.task.list.v1",
  "chores.list.v1", "cookbook.shopping.needed.v1", "cookbook.week.needs.v1",
  "editor.files.recent.v1", "editor.read.v1",
  "files.bookmark.list.v1", "files.checkpoint.diff.v1", "files.checkpoint.list.v1", "files.large.v1", "files.list.v1", "files.read.v1", "files.search.v1", "files.tidy.plan.v1", "files.trash.list.v1",
  "flashcards.cards.read.v1", "flashcards.due.v1",
  "focus.presets.list.v1", "focus.session.digest.v1", "focus.widget.active.v1",
  "habits.list.v1", "habits.today.v1", "keepintouch.coming.v1",
  "moldable.page.read.v1", "moldable.pages.list.v1", "moldable.search.v1",
  "notes.about.v1", "notes.backup.v1", "notes.export.v1", "notes.get.v1", "notes.list.v1", "notes.meeting.find.v1", "notes.revisions.list.v1", "notes.search.v1", "notes.todos.dated.v1", "notes.todos.open.v1", "notes.todos.ticked.v1", "notes.trash.list.v1", "notes.unchanged.v1",
  "platform.activity.recent.v1", "platform.git.diff.v1", "platform.git.log.v1", "platform.git.status.v1", "platform.guide.v1", "platform.reminder.list.v1", "platform.store.get.v1", "platform.store.list.v1",
  "recipes.activity.v1", "recipes.find.v1", "recipes.kept.list.v1", "recipes.list.v1", "recipes.text.join.v1", "recipes.text.lines.v1", "recipes.text.list.v1",
  "schedule.event.get.v1", "schedule.events.list.v1", "sharedcosts.owed.v1", "spending.export.v1", "spending.month.v1",
  "sysmon.check.v1", "sysmon.report.v1", "sysmon.snapshot.v1",
  "teamboard.report.v1", "teamboard.task.get.v1",
  "terminal.sessions.v1",
  "trips.next.v1",
]);
/**
 * What a practice adds to a reading step's input so that it leaves no trace: Files puts a file it reads in Recent unless told
 * not to, and Focus ends a block that ran out before it adds up. And who asks: a practice is always the person's own press.
 */
const QUIET: Readonly<Record<string, Record<string, unknown>>> = { "files.read.v1": { trackRecent: false }, "focus.session.digest.v1": { asIs: true }, "articles.recipes.highlights.v1": STARTED_BY_PERSON, "articles.recipes.unread.v1": STARTED_BY_PERSON };
/** Agent actions that start a Bot or the agent, whatever they are listed as. */
const STARTS_AGENT = /^agent\.(?:ask|bot\.(?:trigger|test))(?:\.|$)/;
/** Listed as reading because they keep nothing, but they move, open or close what is on screen. */
const SCREEN_WORDS: ReadonlySet<string> = new Set(["open", "goto", "toggle", "dismiss", "hover", "scroll", "navigate", "focus", "picker"]);

/** What the host says of an action: what it does, and the app it belongs to. */
export interface Listed { side: SideEffect | "unknown"; app: string }

/**
 * What the host says each action does. An id listed twice takes the more serious of the two (and belongs to nobody when two
 * apps claim it), and anything but the four known words is `unknown`: it is there, but nothing vouches for it.
 */
export function listedOf(actions: readonly ListedAction[]): Map<string, Listed> {
  const rank = (s: Listed["side"]) => (s === "unknown" ? 4 : SIDES.indexOf(s));
  const out = new Map<string, Listed>();
  for (const a of actions) {
    if (typeof a?.id !== "string" || !a.id) continue;
    const side = SIDES.includes(a.sideEffect as SideEffect) ? (a.sideEffect as SideEffect) : "unknown";
    const app = typeof a.appId === "string" ? a.appId : "";
    const had = out.get(a.id);
    out.set(a.id, had ? { side: rank(side) > rank(had.side) ? side : had.side, app: had.app === app ? app : "" } : { side, app });
  }
  return out;
}

export type PracticeRight = "read" | "screen" | "held" | "unchecked";
/** May a practice really call this action? Only one the host lists as reading, from Mini's own app, that is on the checked list. */
export function practiceRight(action: string, { side, app }: Listed): PracticeRight {
  if (side !== "none" || action === BOT_TRIGGER || STARTS_AGENT.test(action)) return "held";
  const [name = "", ...words] = action.split(".");
  if (READS.has(action)) return app === `dev.mini.${name}` ? "read" : "unchecked";
  if (name === "recipes") return "held";
  return name !== "mcp" && words.some((w) => SCREEN_WORDS.has(w)) ? "screen" : "unchecked";
}

/** Apps that work on the same files: a change by one is what another reads. */
const ON_FILES: ReadonlySet<string> = new Set(["editor", "files", "platform", "terminal"]);
/** What a step reads or changes, told by its app: a read after a change in the same place would find something else in a real run. */
const placeOf = (action: string): string => { const name = action.split(".")[0] ?? ""; return ON_FILES.has(name) ? "files" : name; };

function heldWhy(action: string, side: SideEffect | "unknown"): string {
  if (action === BOT_TRIGGER) return "It would start a Bot.";
  if (STARTS_AGENT.test(action)) return "It would start Mini's agent.";
  if (action.startsWith("recipes.") && side === "none") return "Recipes' own actions wait for the real run.";
  switch (side) {
    case "local": return "It would change something on this device.";
    case "external": return "It would send something outside Mini.";
    case "destructive": return "It would delete or replace something.";
    default: return "Mini doesn't say what this step changes, so it was left alone.";
  }
}

// ---------------------------------------------------------------- templates with parts that are not known yet

const TEMPLATE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/** The step (0-based) a template path reads that did not run, or undefined. `{{steps}}` alone reads all of them. */
function unknownStep(path: string, unknown: ReadonlySet<number>): number | undefined {
  const [head, at] = path.split(".");
  if (head !== "steps") return undefined;
  if (at === undefined) return unknown.size ? Math.min(...unknown) : undefined;
  return /^\d+$/.test(at) && unknown.has(Number(at)) ? Number(at) : undefined;
}

/** Among the values, the step (0-based) a list that is not known yet comes from. No template can name it. */
const ITEM_FROM = "item from";

/** A template filled in as far as it can be: known text, and which step each missing piece comes from. */
export function renderParts(template: string, vars: Record<string, unknown>, unknown: ReadonlySet<number>): Part[] {
  const out: Part[] = [];
  const add = (text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && "text" in last) last.text += text;
    else out.push({ text });
  };
  let at = 0;
  for (const m of template.matchAll(TEMPLATE)) {
    add(template.slice(at, m.index));
    at = (m.index ?? 0) + m[0].length;
    // A thing from a list that is not known yet comes from the step that finds the list.
    const from = /^item(?:Number)?(?:\.|$)/.test(m[1] ?? "") && typeof vars[ITEM_FROM] === "number" ? vars[ITEM_FROM] : unknownStep(m[1] ?? "", unknown);
    if (from === undefined) add(render(m[0], vars));
    else out.push({ from: from + 1 });
  }
  add(template.slice(at));
  return out;
}

/** A step's input filled in as a run fills it, with `Mixed` where a string needs a step that did not run; `needs` is the first such step. */
export function renderInput(v: unknown, vars: Record<string, unknown>, unknown: ReadonlySet<number>, action = ""): { value: unknown; needs?: number } {
  let needs: number | undefined;
  const walk = (x: unknown, key = ""): unknown => {
    if (typeof x === "string") {
      const parts = renderParts(x, vars, unknown);
      const from = parts.find((p): p is { from: number } => "from" in p);
      if (!from) return fillText(x, vars, action, key);
      needs ??= from.from;
      return new Mixed(parts);
    }
    if (Array.isArray(x)) return x.map((y) => walk(y));
    if (typeof x === "object" && x !== null) return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y, k)]));
    return x;
  };
  const value = walk(v);
  return { value, ...(needs !== undefined ? { needs } : {}) };
}

/** What the person typed into an input named like a secret, so it is never shown back. */
function secretValues(recipe: Recipe, values: Record<string, string>): string[] {
  return recipe.inputs.filter((i) => secretKey(i.name) || secretKey(i.label)).map((i) => values[i.name] ?? "").filter((v) => v.length > 0);
}

function without(v: unknown, secrets: readonly string[]): unknown {
  if (!secrets.length) return v;
  const cut = (s: string) => secrets.reduce((t, x) => t.split(x).join("(hidden)"), s);
  if (typeof v === "string") return cut(v);
  if (v instanceof Mixed) return new Mixed(v.parts.map((p) => ("text" in p ? { text: cut(p.text) } : p)));
  if (Array.isArray(v)) return v.map((x) => without(x, secrets));
  if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, without(x, secrets)]));
  return v;
}

// ---------------------------------------------------------------- a recipe that a step runs

/** Go through the recipe a step runs, as that step would run it: no step of it that asks first, and nothing read that an earlier step may change. Undefined: which one it is can't be told. */
async function goInside(recipe: Recipe, given: unknown, d: PracticeDeps, listed: readonly ListedAction[], changed: readonly string[], needs: boolean): Promise<{ title: string; result: PracticeResult } | { stops: string } | undefined> {
  const input = given as { id?: unknown; inputs?: unknown; headless?: unknown };
  if (!d.recipe || typeof input.id !== "string" || !input.id.trim()) return undefined;
  const above = [...(d.within?.above ?? []), recipe.id];
  const inner = await d.recipe(input.id.trim()).catch(() => undefined);
  if (!inner) return undefined;
  if (above.includes(inner.id)) return { stops: `“${inner.title}” would run itself again and never end, so a real run would stop here.` };
  if (above.length >= DEEP) return undefined;
  const values: Record<string, string> = {}, typed = (typeof input.inputs === "object" && input.inputs !== null ? input.inputs : {}) as Record<string, unknown>;
  for (const i of inner.inputs) { const v = typed[i.name]; values[i.name] = v instanceof Mixed ? "…" : v === undefined || v === null || v === "" ? i.default ?? "" : String(v); }
  const missing = needs ? undefined : inner.inputs.find((i) => i.required && !values[i.name]?.trim());
  if (missing) return { stops: `“${inner.title}” needs “${missing.label}”, which this step leaves empty, so a real run would stop here.` };
  const { routine: _r, onSteps: _s, ...rest } = d;
  const result = await practise({ ...inner, prompt: input.headless === true ? inner.prompt : "" }, values, { ...rest, list: async () => listed, within: { above, changed, guess: needs || !!d.within?.guess } });
  return { title: inner.title, result };
}

// ---------------------------------------------------------------- the practice

const aborted = Symbol("stopped");
/** The call's answer, or `aborted` as soon as the person stops, whatever the call is still waiting for. */
function orStop<T>(p: Promise<T>, signal: AbortSignal): Promise<T | typeof aborted> {
  if (signal.aborted) { p.catch(() => undefined); return Promise.resolve(aborted); }
  return new Promise((resolve, reject) => {
    const stop = () => resolve(aborted);
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Practise a recipe with inputs already checked (`resolveInputs`). Rejects only when the host's list could not be read. */
export async function practise(recipe: Recipe, values: Record<string, string>, d: PracticeDeps): Promise<PracticeResult> {
  const secrets = secretValues(recipe, values);
  const ev = d.routine;
  // The agent reads a step's name with every value from the event pointed at the quoted block, as in a run (worker.ts).
  const own = recipe.inputs.some((i) => i.name === "event");
  const named = (step: RecipeStep): string => (ev && step.label ? hideEvent(step.label, own) : step.label ?? step.action);
  const steps: PracticeStep[] = recipe.steps.map((s) => ({ name: stepName(s), action: s.action, fate: "todo", why: "" }));
  const tell = () => d.onSteps?.(steps.map((s) => ({ ...s })));
  const put = (i: number, s: Partial<PracticeStep>) => { steps[i] = { ...(steps[i] as PracticeStep), ...s }; tell(); };
  tell();
  const listed = await orStop(d.list(), d.signal);
  if (listed !== aborted && !listed.length) throw new Error("Mini listed no actions.");
  const actions = listedOf(listed === aborted ? [] : listed);

  const results: { output?: unknown; error?: string }[] = [];
  const vars: Record<string, unknown> = { ...(ev ? { event: ev.event.facts } : {}), ...templateVars(values, d.now, d.tz), steps: results };
  const unknown = new Set<number>();
  const quiet = new Set<number>(); // nothing to do (stepGate.ts)
  const passed = new Set<number>(); // passed over after they failed, or needing one that was
  const lostNotes: string[] = [];
  const notes: string[] = [];
  let changedFirst: number | undefined;
  /** Where a step that did not run may change something, and the first such step (1-based). */
  const changed = new Map<string, number>();
  let ends = false;

  for (const [i, step] of recipe.steps.entries()) {
    if (d.signal.aborted) { put(i, { fate: "stopped", why: "You stopped the practice." }); continue; }
    if (ends) { put(i, { fate: "after", why: "A real run would stop before this step." }); continue; }
    const skip = (why: string) => { results.push({ error: "skipped" }); put(i, { fate: "skipped", why: `A real run skips it: ${why}.` }); };
    const leave = (fate: "held" | "asks" | "question" | "waits" | "screen", why: string, input: unknown, mayChange = fate === "held") => {
      results.push({});
      unknown.add(i);
      if (mayChange) {
        changedFirst ??= i + 1;
        if (!changed.has(placeOf(step.action))) changed.set(placeOf(step.action), i + 1);
      }
      put(i, { fate, why, input: without(input, secrets) });
    };
    if (!stepAllowed(recipe.actions, step.action)) { skip("it is not on this recipe's list of allowed actions"); continue; }
    if (ev?.allow.length && !stepAllowed(ev.allow, step.action)) { skip("it is not on this routine's list of allowed actions"); continue; }
    const known: Listed | undefined = isQuestion(step) ? { side: "none", app: "" } : actions.get(step.action);
    if (!known && step.onFail === "carry") {
      results.push({ error: "skipped" });
      if (recipe.builtin) quiet.add(i); else { passed.add(i); lostNotes.push(noResult(step.label ?? step.action, true)); }
      put(i, { fate: "missing", carried: true, why: "No installed app provides it, so a real run goes on without it." });
      continue;
    }
    if (!known) { ends = true; put(i, { fate: "missing", why: "No installed app provides it, so a real run would stop here." }); continue; }
    const { side } = known;
    if (!mayRun(recipe.mode, side === "unknown" ? undefined : side)) { skip(gateReason(side === "unknown" ? undefined : side)); continue; }
    const gate = gateStep(step, vars, { quiet, passed, unknown, unrun: new Set(steps.flatMap((s, k) => (s.fate === "skipped" && !quiet.has(k) && !passed.has(k) && results[k]?.error ? [k] : []))) }, recipe.inputs);
    if (gate.does === "skip") { skip(needsRun(gate.needs)); continue; }
    if (gate.does === "nothing") {
      if (gate.empty) results.push({ output: { count: 0, done: 0, items: [] } satisfies EachOutput });
      else { quiet.add(i); results.push({ error: "skipped" }); }
      put(i, { fate: "skipped", quiet: true, why: `There is nothing for it to do now: ${gate.why}.` });
      continue;
    }
    if (eachAsks(step, side)) { skip(EACH_ASKS); continue; }
    if ((ev || d.within) && step.ask) { skip(ASK_SKIPPED); continue; }
    const lost = needOf([step.each, step.when?.value, takesGaps(step.action) ? undefined : step.input], passed);
    if (lost !== undefined) { passed.add(i); skip(needsFailed(lost)); lostNotes.push(noResult(named(step), false)); continue; }
    // For a step that goes through a list: how many times it would run and for what, and its input for the first of them.
    const list = Array.isArray(gate.list) ? gate.list : undefined;
    if (step.each && !list && gate.waits === undefined) { ends = true; put(i, { fate: "failed", why: "There is no list to go through, so a real run would stop here." }); continue; }
    const first = list ? { ...vars, item: list[0], itemNumber: 1 } : step.each ? { ...vars, [ITEM_FROM]: (needOf(step.each, unknown) ?? 1) - 1 } : vars;
    const schema = schemaOf(step.action, listed === aborted ? [] : listed);
    const { value: filled, needs: inputNeeds } = renderInput(step.input ?? {}, first, unknown, step.action);
    // Shown as the person chose it ("Kind and month"); only a list takes the place of the text it would read as.
    const value = Object.fromEntries(Object.entries(fitInput(filled as Record<string, unknown>, schema, { raw: step.input, vars: first })).map(([k, v]) => [k, typeof v === "object" ? v : (filled as Record<string, unknown>)[k]]));
    const needs = inputNeeds ?? gate.waits;
    const extra = [
      ...(gate.found ? [`It runs because ${gate.found}.`] : gate.waits !== undefined && step.when ? [`It runs ${whenWords(step.when, recipe.inputs)}.`] : []),
      ...(list ? [`It would do this for ${list.length === 1 ? "1 thing" : `${Math.min(list.length, MAX_EACH)} things`}: ${namesOfItems(list.slice(0, 3).map((x, k) => nameOfItem(x, k + 1)), Math.min(list.length, MAX_EACH))}.${list.length > MAX_EACH ? ` ${list.length - MAX_EACH} more would be left out, as a step does at most ${MAX_EACH} in a run.` : ""}${list.length > 1 ? " Shown for the first." : ""}`]
        : step.each ? [`It would do this once for each ${eachThing(step.each)}.`] : []),
    ];
    if (isQuestion(step)) {
      const a = inputNeeds === undefined ? askNow(step, i, vars, [], d.now) : undefined;
      if (a?.does === "nothing") { quiet.add(i); results.push({ error: "skipped" }); put(i, { fate: "skipped", why: `There is nothing for it to do now: ${a.why}.` }); continue; }
      if (a?.does === "fail") { ends = true; put(i, { fate: "failed", why: `${a.why} A real run would stop here.` }); continue; }
      leave("question", ["It asks you this, and the run waits there for your answer.", ...extra].join(" "), shownQuestion(value, a?.does === "ask" ? a.asked : undefined));
      continue;
    }
    const leaveHere: typeof leave = (fate, why, input, mayChange) => leave(fate, [why, ...extra].join(" "), input, mayChange);
    const right = practiceRight(step.action, known);
    if (step.ask) { leaveHere("asks", "It asks you first each time, so it waits for a real run.", value, right !== "read" && right !== "screen"); continue; }
    if (step.action === RUNS_RECIPE && right === "held") {
      const went = await orStop(goInside(recipe, value, d, listed === aborted ? [] : listed, [...new Set([...(d.within?.changed ?? []), ...changed.keys()])], inputNeeds !== undefined || (!!step.each && !list) || (list?.length ?? 0) > 1), d.signal);
      if (went === aborted) { put(i, { fate: "stopped", why: "You stopped the practice." }); continue; }
      if (went && "stops" in went) { ends = true; put(i, { fate: "failed", why: went.stops, input: without(value, secrets) }); continue; }
      if (went) {
        const { result } = went, stops = result.steps.some((s) => (s.fate === "failed" || s.fate === "missing") && !s.carried);
        const would = result.changes.length > 0 || !!result.agent?.reached || result.steps.some((s) => s.fate === "held" || s.fate === "question" || s.inside?.length);
        leave(would ? "held" : "waits", [`It runs “${went.title}”${would ? "" : ", which only reads"}.`, ...extra].join(" "), value, false);
        for (const place of result.changes) { changedFirst ??= i + 1; if (!changed.has(place)) changed.set(place, i + 1); }
        put(i, { inside: result.steps.map((s) => ({ ...s, input: without(s.input, secrets), output: without(s.output, secrets) })), ...(result.agent?.reached ? { insideAgent: true } : {}) });
        if (stops) ends = true;
        continue;
      }
    }
    if (right === "held") { leaveHere("held", heldWhy(step.action, side), value); continue; }
    if (right === "screen") { leaveHere("screen", "It only moves what is on screen, so it was left alone.", value); continue; }
    if (right === "unchecked") { leaveHere("waits", "Its app says it only reads. Mini hasn't checked that, so it waits for a real run.", value, true); continue; }
    if (needs !== undefined) { leaveHere("waits", `It only reads, but it needs what step ${needs} gives, so it waits for a real run.`, value); continue; }
    if (d.within?.guess) { leaveHere("waits", "It only reads, but what it is given comes from a step that did not run, so it waits for a real run.", value); continue; }
    if (d.within?.changed.includes(placeOf(step.action))) { leaveHere("waits", "It only reads, but a step before this recipe may change what it finds, so it waits for a real run.", value); continue; }
    const after = changed.get(placeOf(step.action));
    if (after !== undefined) { leaveHere("waits", `It only reads, but step ${after} may change what it finds, so it waits for a real run.`, value); continue; }

    const ask = (at: Record<string, unknown>) => orStop(d.call(step.action, { ...fitInput(fillInput(step.action, step.input ?? {}, at) as Record<string, unknown>, schema, { raw: step.input, vars: at }), ...QUIET[step.action] }, d.signal), d.signal);
    /** Read for each thing in the list, as a run does, into one answer. */
    const askEach = async (all: readonly unknown[]) => {
      const items: unknown[] = [];
      for (const [k, item] of all.slice(0, MAX_EACH).entries()) {
        const out = await ask({ ...vars, item, itemNumber: k + 1 });
        if (out === aborted) return aborted;
        items.push(slimOutput(out, 600) ?? null);
      }
      return { count: all.length, done: items.length, items } satisfies EachOutput;
    };
    put(i, { fate: "reading", why: "Reading now.", input: without(value, secrets) });
    try {
      const output = await (list ? askEach(list) : ask(vars));
      if (output === aborted) { put(i, { fate: "stopped", why: "You stopped the practice while it was reading." }); continue; }
      results.push({ output });
      const said = typeof output === "string" ? output : JSON.stringify(output);
      notes.push(`- ${named(step)}: ${said}`.slice(0, 4000));
      put(i, { fate: "read", why: [changedFirst === undefined ? "It was read. Reading changes nothing." : `It was read as things are now, before step ${changedFirst} has run.`, ...(list ? [`It read ${list.length === 1 ? "1 thing" : `${Math.min(list.length, MAX_EACH)} things`}, one by one.`] : []), ...(gate.found ? [`It ran because ${gate.found}.`] : [])].join(" "), output: without(output, secrets), ...(changedFirst !== undefined ? { before: changedFirst } : {}) });
    } catch (e) {
      if (d.signal.aborted) { put(i, { fate: "stopped", why: "You stopped the practice while it was reading." }); continue; }
      const said = maskSecrets(String(without(d.explain(e), secrets)));
      const rule = d.failRules?.(step.onFail, e);
      if (rule === "carry") {
        passed.add(i);
        lostNotes.push(noResult(named(step), true));
        results.push({ error: "failed" });
        put(i, { fate: "failed", carried: true, why: `It could not be read. A real run would carry on without it: ${said}` });
        continue;
      }
      ends = true;
      put(i, { fate: "failed", why: `It could not be read, so a real run would ${rule === "retry" ? "try again, then stop here" : "stop here"}: ${said}` });
    }
  }

  const stopped = d.signal.aborted;
  let agent: PracticeAgent | null = null;
  if (recipe.prompt.trim()) {
    const parts = ev ? renderParts(hideEvent(recipe.prompt.trim(), own), { ...templateVars(ev.answers.prompt, d.now, d.tz), steps: results }, unknown) : renderParts(recipe.prompt.trim(), vars, unknown);
    if (ev) parts.push({ text: `\n\n${eventContextBlock(ev.event.context)}${ev.answers.note}` });
    const tail = composePrompt(recipe, "", [...notes, ...lostNotes]);
    const last = parts[parts.length - 1];
    if (last && "text" in last) last.text = `${last.text.trimEnd()}${tail}`; else parts.push({ text: tail });
    agent = {
      reached: !ends && !stopped,
      parts: (without(new Mixed(parts), secrets) as Mixed).parts,
      later: [...unknown].map((i) => i + 1),
    };
  }
  return { recipeId: recipe.id, steps, agent, stopped, line: practiceLine(steps, agent, stopped), changes: [...changed.keys()] };
}

const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

/** "2 steps read, 1 would change something, nothing was changed." */
export function practiceLine(list: readonly PracticeStep[], agent: PracticeAgent | null, stopped: boolean): string {
  const bits: string[] = [];
  const count = (say: string | ((n: number) => string), ...f: PracticeFate[]) => {
    const n = list.filter((s) => f.includes(s.fate)).length;
    if (n) bits.push(`${bits.length ? n : steps(n)} ${typeof say === "string" ? say : say(n)}`);
  };
  count("read", "read");
  count("would change something", "held");
  count("would ask you first", "asks");
  count("would ask you a question", "question");
  count((n) => `${n === 1 ? "waits" : "wait"} for a real run`, "waits", "screen");
  count("would be skipped", "skipped");
  count("could not be read", "failed");
  count((n) => `${n === 1 ? "needs" : "need"} an app that isn't here`, "missing");
  count("would not be reached", "after");
  if (agent?.reached) bits.push("the agent part was not sent");
  bits.push("nothing was changed");
  const line = bits.join(", ");
  return `${stopped ? `Practice stopped: ${line}` : line.charAt(0).toUpperCase() + line.slice(1)}.`;
}

/** Which of Recipes' inputs a practice was made with, to tell when they changed since. */
export const sameInputs = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? "") === (b[k] ?? ""));
};
