// What a run keeps so that it can be shown and taken back later ("What this run did", runDid.ts; "Undo this run",
// runUndo.ts). `slimOutput` cuts a long answer, so two small things are kept beside it on the step, read from the whole
// answer when the run ends:
//
//   undo   the app's own way back (`undo {action, input?, title?}`, CONTRACT "Undo from the bar"), with the limits the shell's
//          bar (ui/shell/src/frame/palette/barUndo.ts) and the Agent's Replay (core/undo-hint.ts, core/replay-inverse.ts) use:
//          a plain action id of the same app, an input of at most 8 KB with nothing secret in it, one line of words, and never
//          an action that sends something outside Mini. Anything else is dropped, which only means the step has no way back.
//   made   what it made or changed, by name, and where one of Mini's own apps opens it.
//
// Pure: nothing is run or stored here, and nothing kept here runs without the person's press.
import { cardNumbersIn } from "@mini/sdk/stain-number";
import type { RunOutput, RunRecord, StepResult } from "./core";
import { type ListedAction, listedOf, practiceRight } from "./practice";
import { QUESTION } from "./question";
import { itemTitle, maskSecrets, secretKey, secretPair } from "./readable";

/** The largest undo input kept, as JSON (the contract's 8 KB), and the most one run keeps in all. */
export const UNDO_INPUT_MAX = 8 * 1024;
export const RUN_HINTS_MAX = 16 * 1024;
/** The longest line an app may give for what its undo does. */
export const UNDO_LINE_MAX = 80;
/** How long a run can be taken back, as Recipes' other ways back (undo.ts `KEPT_DAYS`). */
export const UNDO_DAYS = 30;
/** The action that takes a run back. A recipe's step never runs it. */
export const RUN_UNDO = "recipes.run.undo.v1";
/** The same for a run whose way back deletes something: declared so, and Mini asks before it runs. */
export const RUN_UNDO_ALL = "recipes.run.undo.delete.v1";
const RUN_UNDOS: ReadonlySet<string> = new Set([RUN_UNDO, RUN_UNDO_ALL]);
export const undoesRun = (action: string): boolean => RUN_UNDOS.has(action);
const NAME_MAX = 80;

/** A step's kept way back: one of the same app's own actions, its input and what it does in a line. */
export interface StepUndo { action: string; input: Record<string, unknown>; title?: string }
/** What a step made or changed: its name, and how to open it. */
export interface StepMade { name?: string; open?: { app: string; params: Record<string, string> } }
/** What was taken back from a run: which steps (by index), when, and what was left and why. `final`: another try can't help. */
export interface RunUndone { at: number; steps: number[]; left?: LeftStep[] }
export interface LeftStep { step: number; why: string; final?: true; /** A step that went through a list: some of what it did was taken back. */ partly?: true }
/** Every way back a step has, in the order it did things: one, or one for each thing in a list. */
export const waysBack = (s: Pick<StepResult, "undo" | "undos">): readonly StepUndo[] => (s.undo ? [s.undo] : s.undos ?? []);
/** A step without its ways back. */
export const withoutWays = ({ undo: _u, undos: _l, ...s }: StepResult): StepResult => s;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const ACTION_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/** One plain line of an app's words, without anything that looks like a secret, or undefined. */
export function plainLine(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = maskSecrets(v.slice(0, 4000)).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  const chars = [...t];
  return !t ? undefined : chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : t;
}

function holdsSecret(v: unknown, depth = 0): boolean {
  if (depth > 5) return true;
  if (typeof v === "string") return maskSecrets(v) !== v || cardNumbersIn(v).length > 0;
  if (Array.isArray(v)) return v.some((x) => holdsSecret(x, depth + 1));
  if (isObj(v)) return secretPair(v) || Object.entries(v).some(([k, x]) => secretKey(k) || holdsSecret(x, depth + 1));
  return false;
}

/** The first part of an action id (`notes` for `notes.revisions.restore.v1`). */
export const rootOf = (action: string): string => (action.includes(".") ? action.split(".")[0] ?? "" : "");

/** The way back in `output`, checked, when it names an action that may be `action`'s own app's. The catalog has the last word (`mayUndoWith`). */
export function undoHintOf(action: string, output: unknown): StepUndo | undefined {
  if (!isObj(output) || !isObj(output.undo)) return undefined;
  const u = output.undo;
  if (typeof u.action !== "string" || !ACTION_ID.test(u.action) || undoesRun(u.action)) return undefined;
  if (!rootOf(action) || rootOf(u.action) !== rootOf(action)) return undefined;
  if (u.input !== undefined && !isObj(u.input)) return undefined;
  let input: Record<string, unknown>;
  try {
    const json = JSON.stringify(u.input ?? {});
    if (new TextEncoder().encode(json).length > UNDO_INPUT_MAX) return undefined;
    input = JSON.parse(json) as Record<string, unknown>;
  } catch { return undefined; }
  if (holdsSecret(input)) return undefined;
  const title = plainLine(u.title, UNDO_LINE_MAX);
  return { action: u.action, input, ...(title ? { title } : {}) };
}

/** Why a way back must not run, going by the host's list: gone, another app's, or one that sends something out. Null when it may. */
export function undoProblem(action: string, undo: StepUndo, actions: readonly ListedAction[]): string | null {
  const list = listedOf(actions);
  const own = list.get(action);
  const back = list.get(undo.action);
  if (!own || !back || !own.app) return "Its app doesn't offer a way to undo it now.";
  if (own.app !== back.app) return "Its way back belongs to another app, so it was not used.";
  if (back.side === "external" || back.side === "unknown") return "Undoing it would send something outside Mini, so it was not done.";
  return null;
}

/** Does the host list this way back as one that deletes or replaces something? It then waits for the person's own yes. */
export const undoDeletes = (undo: StepUndo, actions: readonly ListedAction[]): boolean => listedOf(actions).get(undo.action)?.side === "destructive";

// ---------------------------------------------------------------- what a step made

const HOLDERS = ["note", "task", "item", "event", "session", "routine", "recipe", "bookmark", "page"] as const;
const idText = (v: unknown): string | undefined => (typeof v === "string" && /^[\w:.@-]{1,128}$/.test(v) ? v : undefined);
/** A path inside the workspace folder, as Files takes it. */
const insidePath = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= 512 && !/^[/\\~]|[\p{Cc}\p{Cf}]|(^|[/\\])\.\.([/\\]|$)/u.test(v) ? v : undefined);

/** A note's title as Notes names it: its own, else its first line. */
function noteName(note: Record<string, unknown>): string | undefined {
  const given = plainLine(note.title, NAME_MAX);
  if (given || typeof note.text !== "string") return given;
  return plainLine(note.text.slice(0, 2000).split("\n").find((l) => l.trim())?.replace(/^\s*#{1,6}\s+/, ""), NAME_MAX);
}

/** What `output` says the step made or changed. Only Mini's own apps get a place to open; `open` is checked against the catalog when it is drawn. */
export function madeOf(action: string, output: unknown, undo?: StepUndo): StepMade | undefined {
  if (!isObj(output)) return undefined;
  const root = rootOf(action);
  const holder = HOLDERS.map((k) => output[k]).find(isObj);
  const it = holder ?? output;
  const id = idText(it.id) ?? idText(output.id);
  let name: string | undefined;
  let params: Record<string, string> | undefined;
  let app = `dev.mini.${root}`;
  if (root === "notes") {
    name = isObj(output.note) ? noteName(output.note) : undefined;
    if (isObj(output.note) && id) params = { noteId: id };
  } else if ((root === "files" || root === "editor") && !holder) {
    const path = insidePath(output.path);
    name = plainLine(output.path, NAME_MAX);
    app = "dev.mini.files";
    if (path) params = { path };
  } else if (root === "teamboard" && isObj(output.task) && id) params = { task: id };
  else if (root === "recipes" && isObj(output.routine) && id) params = { tab: "routines", routineId: id };
  else if (root === "recipes" && isObj(output.recipe) && id) params = { recipeId: id };
  name ??= plainLine(itemTitle(it)?.title, NAME_MAX);
  // A change that answers only that it was done ("deleted: true") is named in its way back: Take “Standup” out of Trash.
  name ??= plainLine(/“([^”]+)”/.exec(undo?.title ?? "")?.[1], NAME_MAX);
  if (!name && !params) return undefined;
  return { ...(name ? { name } : {}), ...(params ? { open: { app, params } } : {}) };
}

// ---------------------------------------------------------------- keeping it with the run

/** Mini's own actions that are listed as changing something, though they only answer how things are. */
const ONLY_LOOKS: ReadonlySet<string> = new Set(["focus.session.status.v1", QUESTION]);
/** Is this one of Mini's own actions known to only read? For a step whose app is not listed (any more), and to skip work. */
export const knownRead = (action: string): boolean => ONLY_LOOKS.has(action) || practiceRight(action, { side: "none", app: `dev.mini.${rootOf(action)}` }) === "read";

/**
 * A finished run with each step's way back and what it made, read from its whole answers. `list` is asked only when a step
 * gave a way back; when the host can't say, the ways back are kept and checked when they are used. A step that went through a
 * list (runEach.ts) has gathered one for each thing, also when it stopped partway: as many of the last ones as there is room for are kept.
 */
export async function withHints<T extends RunRecord | RunOutput>(run: T, list: () => Promise<readonly ListedAction[]>): Promise<T> {
  const found = run.steps.map((s) => (s.status === "ok" && !s.reused && !knownRead(s.action) ? undoHintOf(s.action, s.output) : undefined));
  const actions = found.some(Boolean) || run.steps.some((s) => s.undos) ? await list().catch(() => null) : null;
  let room = RUN_HINTS_MAX;
  // Newest first, as they would run: when there is no room for all, the ones that come first in an undo are kept.
  const kept = new Map<number, StepUndo>();
  const lists = new Map<number, StepUndo[]>();
  for (let i = run.steps.length - 1; i >= 0; i--) {
    const s = run.steps[i];
    const undo = found[i];
    if (s?.undos) {
      const list: StepUndo[] = [];
      let full = false;
      for (let k = s.undos.length - 1; k >= 0; k--) {
        const u = s.undos[k];
        if (!u || (actions && undoProblem(s.action, u, actions))) continue;
        const size = new TextEncoder().encode(JSON.stringify(u)).length;
        if (size > room) { full = true; break; }
        room -= size;
        list.unshift(u);
      }
      lists.set(i, list);
      if (full) break;
      continue;
    }
    if (!s || !undo || (actions && undoProblem(s.action, undo, actions))) continue;
    const size = new TextEncoder().encode(JSON.stringify(undo)).length;
    if (size > room) break;
    room -= size;
    kept.set(i, undo);
  }
  const steps = run.steps.map((s, i): StepResult => {
    if (s.reused) return s; // what it did is the earlier run's, and is undone there
    if (s.undos) { const list = lists.get(i); return { ...withoutWays(s), ...(list?.length ? { undos: list } : {}) }; }
    if (s.times) return s;
    if (s.status !== "ok" || knownRead(s.action)) return s;
    const undo = kept.get(i);
    const made = madeOf(s.action, s.output, undo);
    return { ...s, ...(undo ? { undo } : {}), ...(made ? { made } : {}) };
  });
  return { ...run, steps };
}

/** An answer without its way back, for the history: a checked copy is kept beside it, and it is nothing to read. */
export function withoutHint(output: unknown): unknown {
  if (!isObj(output) || !isObj(output.undo)) return output;
  const { undo: _u, ...rest } = output;
  return rest;
}

export const tooOldToUndo = (run: Pick<RunRecord, "at">, now: number): boolean => now - run.at > UNDO_DAYS * 86_400_000;

/** The kept runs, with the ways back of those past their time let go. */
export function lettingGo(runs: readonly RunRecord[], now: number): RunRecord[] {
  return runs.map((r) => (tooOldToUndo(r, now) && r.steps.some((s) => waysBack(s).length) ? { ...r, steps: r.steps.map(withoutWays) } : r));
}
