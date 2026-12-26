// Why a run stopped, for a person: what happened and what it means, in one sentence ("The folder Invoices is not there any more, so
// nothing was tidied."). Decided from the error's code, what the step was given and which apps are here; an app's or the host's
// own words are matched only where they come with no code that says it. What fits none of these keeps the app's words as they are.
//
// Worked out once, when the run ends (worker.ts), and kept with it as `fail` beside the sentence in `summary`: the notification,
// the routine's row, the widget and the history all say the same. The one step that puts it right is in whyFailed.ts. Pure.
import { type InputType, type Recipe, type RecipeStep, type RunRecord, appInfo, stepName } from "./core";
import { switchFor } from "./privateReads";

export type StopCause =
  /** The folder, file, note, task or event it uses is not there, or is in Trash. */
  | "gone" | "trash"
  /** The board has no column of that name. */
  | "column"
  /** The app is off or removed; it is here and no longer has the action. */
  | "app" | "action"
  /** The app had to be open. */
  | "closed"
  | "offline" | "slow" | "full" | "locked"
  /** The person said no; nobody answered; a rule says no; an app lost an access it had. */
  | "no" | "unanswered" | "rule" | "access"
  /** An answer the recipe asks for is empty, or not one it takes. */
  | "empty" | "answer"
  | "recipe";

export interface RunFail {
  cause: StopCause;
  /** 1-based, when a step stopped it. */
  step?: number;
  /** The app to open or turn on. */
  app?: string;
  /** The recipe's own input that has to change, by name, and what it was: once it is another value, the fix is made. */
  input?: string;
  value?: string;
  /** A step before it changed something, which stays. */
  part?: true;
  /** An organisation's rule, which nobody can change here. */
  org?: true;
}

/** What is known of the error that stopped a run. */
export interface StopFacts {
  code: string;
  message: string;
  /** The error's own detail: the host's, or an app's (which the host hands on inside its own). */
  detail?: unknown;
  /** The step, 0-based. Absent: it stopped before the first. */
  step?: number;
  /** The apps that have an action here. Unknown: undefined. */
  apps?: ReadonlySet<string>;
  /** The host lists no such action. */
  missing?: boolean;
  /** The inputs the run had, and the ones among them that came from what started it. */
  values: Readonly<Record<string, string>>;
  given?: readonly string[] | undefined;
  /** A step before it changed something, which stays (and can be undone). */
  changed?: boolean;
  /** A routine ran it: what it names was there once. */
  routine?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fact = (detail: unknown, key: string): unknown => {
  if (!isObj(detail)) return undefined;
  return detail[key] ?? (isObj(detail.detail) ? detail.detail[key] : undefined);
};
const appOf = (action: string): string => `dev.mini.${action.split(".")[0] ?? ""}`;
const nameOf = (app: string): string => appInfo(app).name;

const NOBODY = /No installed app provides ([a-z][\w-]*(?:\.[\w-]+)+?)(?: here)?\.(?=\s|$)/;
const NOT_OPEN = /did not answer within \d+ s\. Is its view open\?/;
const NO_SPACE = /No space left on device|not enough space on the disk|\bos error (?:28|112)\b/i;
const READ_ONLY = /Read-only file system|permission denied by the operating system/i;
const NO_NET = /\bcould not reach\b|\bno such address\b|\bfailed to lookup address\b/i;

/** The inputs of these kinds hold a thing of this app. */
const HOLDS: Readonly<Record<string, readonly InputType[]>> = { files: ["folder", "path"], editor: ["path"], notes: ["note"], teamboard: ["task"], schedule: ["event"] };

/** The inputs a step uses, by name: named in it, or in the steps it takes from. */
function inputsOf(recipe: Pick<Recipe, "steps">, at: number, seen = new Set<number>()): Set<string> {
  const out = new Set<string>(), step = recipe.steps[at];
  if (!step || seen.has(at)) return out;
  seen.add(at);
  for (const [, path = ""] of JSON.stringify([step.input ?? {}, step.each ?? ""]).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
    const from = /^steps\.(\d+)\./.exec(path);
    if (from) for (const n of inputsOf(recipe, Number(from[1]), seen)) out.add(n);
    else out.add(path.replace(/^inputs\./, ""));
  }
  return out;
}

const KIND: Partial<Record<InputType, string>> = { folder: "folder", path: "file", note: "note", task: "task", event: "event" };
const shown = (path: string): string => path.replace(/^\$\{workspace\}\//, "").replace(/\/+$/, "");
const cut = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** The input that names what an app could not find, and which thing: with several on lines of their own, the one the app names. */
function thingOf(recipe: Pick<Recipe, "steps" | "inputs">, f: StopFacts): { input: string; type: InputType; name: string } | undefined {
  if (f.step === undefined) return undefined;
  const kinds = HOLDS[recipe.steps[f.step]?.action.split(".")[0] ?? ""] ?? [], used = inputsOf(recipe, f.step);
  const fits = recipe.inputs.filter((i) => used.has(i.name) && kinds.includes(i.type) && f.values[i.name]?.trim());
  const found = fits.flatMap((i) => (f.values[i.name] ?? "").split("\n").map((v) => ({ input: i.name, type: i.type, name: shown(v.trim()) }))).filter((x) => x.name);
  return found.length === 1 ? found[0] : found.find((x) => x.name !== "." && f.message.includes(x.name));
}

/** What was not done, by the first step left that changes something. */
const UNDONE: Readonly<Record<string, string>> = {
  "files.tidy.apply.v1": "nothing was tidied", "files.copy.v1": "nothing was copied", "files.move.v1": "nothing was moved", "files.trash.v1": "nothing was moved",
  "files.write.many.v1": "nothing was saved", "files.write.v1": "nothing was saved", "files.folder.create.v1": "no folder was made",
  "notes.append.v1": "nothing was written", "notes.create.v1": "nothing was written", "notes.copy.v1": "nothing was copied", "notes.update.v1": "nothing was written",
  "teamboard.task.create.v1": "no task was added", "teamboard.task.update.v1": "no task was changed", "platform.reminder.set.v1": "no reminder was set",
  "focus.session.start.v1": "no focus block was started", "browser.page.compare.v1": "the page was not checked", "flashcards.cards.add.v1": "no cards were added",
};
function left(steps: readonly RecipeStep[], at: number, changed: boolean | undefined): string {
  if (changed) return "it stopped part way";
  return steps.slice(at).map((s) => (Object.hasOwn(UNDONE, s.action) ? UNDONE[s.action] : undefined)).find(Boolean) ?? "nothing was done";
}

/** The access an app lost, in the host's own words ("change files in this workspace"), which its error gives only as a sentence. */
const accessOf = (message: string): string => /is not allowed to (.+?)\. You can allow it\b/.exec(message)?.[1] ?? "do this";

function causeOf(recipe: Pick<Recipe, "steps" | "inputs">, f: StopFacts): { fail: RunFail; what: string; next?: string } | null {
  const step = f.step === undefined ? undefined : recipe.steps[f.step], action = step?.action ?? "", app = appOf(action);
  const at = f.step === undefined ? {} : { step: f.step + 1 };
  const does = step ? `“${cut(stepName(step), 60)}”` : "it";
  const reason = fact(f.detail, "reason");

  const wrong = fact(f.detail, "input");
  const asked = typeof wrong === "string" ? recipe.inputs.find((i) => i.name === wrong) : undefined;
  if (f.code === "invalid_input" && asked) {
    if (f.given?.includes(asked.name)) return null; // what started it gave this answer, and its own words say what is wrong with it
    const value = f.values[asked.name] ?? "", fixes = { input: asked.name, value };
    return value.trim() ? { fail: { cause: "answer", ...at, ...fixes }, what: `“${asked.label}” can’t be “${cut(value.trim(), 60)}”` } : { fail: { cause: "empty", ...at, ...fixes }, what: `“${asked.label}” is empty` };
  }

  const nobody = f.missing ? action : f.code === "not_found" ? NOBODY.exec(f.message)?.[1] : undefined;
  if (nobody) {
    const its = appOf(nobody);
    if (f.apps?.has(its)) return { fail: { cause: "action", ...at, app: its }, what: `${nameOf(its)} can no longer do ${does}` };
    return { fail: { cause: "app", ...at, app: its }, what: `${nameOf(its)} is turned off or not installed` };
  }
  switch (f.code) {
    case "request_denied": return { fail: { cause: "no", ...at }, what: `The answer to ${does} was no` };
    case "request_expired": return { fail: { cause: "unanswered", ...at }, what: `Mini asked about ${does} and nobody answered in time` };
    case "denied_by_rule": return fact(f.detail, "policy") !== undefined
      ? { fail: { cause: "rule", ...at, org: true }, what: `Your organisation does not allow ${does}` } : { fail: { cause: "rule", ...at }, what: `One of your rules does not allow ${does}` };
    case "capability_not_granted": return { fail: { cause: "access", ...at, app }, what: `${nameOf(app)} is no longer allowed to ${accessOf(f.message)}` };
    case "timeout":
      if (fact(f.detail, "request") !== undefined) return { fail: { cause: "unanswered", ...at }, what: `Mini asked about ${does} and nobody answered in time` };
      if (NOT_OPEN.test(f.message)) return { fail: { cause: "closed", ...at, app }, what: `${nameOf(app)} was not open` };
      return { fail: { cause: "slow", ...at }, what: `${step ? does[0] + does.slice(1) : "It"} took too long` };
  }
  if (reason === "disk_full" || NO_SPACE.test(f.message)) return { fail: { cause: "full", ...at }, what: "The disk is full", next: "Make some room, then run it again." };
  if (reason === "offline" || f.code === "network_error" || (f.code === "upstream_error" && NO_NET.test(f.message))) {
    const host = /could not reach `([^`]+)`/i.exec(f.message)?.[1];
    return { fail: { cause: "offline", ...at }, what: `${host ? `Mini could not reach ${host}` : "There was no internet"}`, next: "Check that you are online, then run it again." };
  }
  const off = switchFor(action, f.message);
  if (off) return null; // the app's own sentence names its switch, and its button opens it (whyFailed.ts)

  if (reason === "no_column") {
    const name = fact(f.detail, "column"), from = recipe.inputs.find((i) => JSON.stringify(step?.input ?? {}).includes(`{{${i.name}}}`) && f.values[i.name]?.trim() === name);
    return { fail: { cause: "column", ...at, app, ...(from && !f.given?.includes(from.name) ? { input: from.name, value: f.values[from.name] ?? "" } : {}) }, what: `The column ${typeof name === "string" ? cut(name, 60) : "it uses"} is not on the board${f.routine ? " any more" : ""}` };
  }
  const locked = reason === "read_only" || READ_ONLY.test(f.message);
  if (f.code !== "not_found" && reason !== "in_trash" && !locked) return null;
  const thing = thingOf(recipe, f);
  if (!thing) return null;
  const fixes = f.given?.includes(thing.input) ? {} : { input: thing.input, value: f.values[thing.input] ?? "" };
  const kind = KIND[thing.type] ?? "thing";
  // A note, a task or an event is known here by its id only, which is no name.
  if (thing.type === "event") return { fail: { cause: "gone", ...at, ...fixes }, what: "The event it uses is gone, or only you can see it" };
  const named = thing.type !== "folder" && thing.type !== "path" ? `The ${kind} it uses` : thing.name === "." ? "The workspace folder" : `The ${kind} ${cut(thing.name, 80)}`;
  if (locked) return { fail: { cause: "locked", ...at, ...fixes }, what: `${named} can’t be changed` };
  if (reason === "in_trash") return { fail: { cause: "trash", ...at, ...fixes }, what: `${named} is in Trash` };
  return { fail: { cause: "gone", ...at, ...fixes }, what: `${named} is not there${f.routine ? " any more" : ""}` };
}

/** Why it stopped and the sentence that says so, or null when the app's own words say it best. */
export function whyStopped(recipe: Pick<Recipe, "steps" | "inputs">, f: StopFacts): { fail: RunFail; say: string } | null {
  const c = causeOf(recipe, f);
  if (!c) return null;
  return { fail: { ...c.fail, ...(f.changed ? { part: true as const } : {}) }, say: `${c.what}, so ${left(recipe.steps, f.step ?? 0, f.changed)}.${c.next ? ` ${c.next}` : ""}` };
}

/** How a run went, for its mark: one that only looked at things before it stopped did no part of its work, so it failed. */
export const howItWent = (run: Pick<RunRecord, "status" | "fail">): RunRecord["status"] => (run.status === "partial" && run.fail && !run.fail.part ? "error" : run.status);

/** What the app or Mini itself said, for the details under the sentence. */
export const ownWords = (run: Pick<RunRecord, "steps" | "error" | "fail">): string => (run.fail?.step ? run.steps[run.fail.step - 1]?.error : run.error) ?? "";

/** Mini paused it because it kept failing, not because the person did. The words are Mini's own: worker.ts's here, and the host's scheduler's. */
export const pausedByFailing = (r: { enabled: boolean; pausedReason?: string; host?: { pausedReason?: string | null } }): boolean =>
  !r.enabled && /^Paused after \d+ failed runs? in a row/.test(r.pausedReason ?? r.host?.pausedReason ?? "");
