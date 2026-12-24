// Which changes Mini can put back by itself, known before they are made: the person reads "can't be put back" on the list they say
// yes to (core/together.ts), so it can't wait for the answer that names the undo. Two ways exist: the copy Mini keeps of a file or a
// note (core/snapshots.ts), and the app's own action, which its answer names (`undo`, core/undo-hint.ts). An app says so beforehand
// with `undo` in its action's output (docs/CONTRACT.md "Undo from the bar"); test/way-back.test.ts holds Mini's own apps to that.
// "Can be undone" on an action's card says less: it may mean by hand, in the app, after teammates have read it.
import { keepsCopy } from "./files";
import { isCommand } from "./going-back";
import type { ActionInfo } from "./types";

/** Actions whose answer names an undo while their output does not say so yet. New ones say so in their app's manifest instead. */
const UNSAID: ReadonlySet<string> = new Set([
  ..."add complete delete restore update".split(" ").map((n) => `capital.backlog.${n}.v1`), ..."close delete done plan restore".split(" ").map((n) => `capital.hour.${n}.v1`),
  "creative.idea.add.v1", "files.bookmark.add.v1", "files.bookmark.remove.v1", "focus.together.start.v1", "people.add.v1", "tables.forget.v1",
]);
/** They name an undo for what they wrote down, but a run may do anything. */
const RUNS: ReadonlySet<string> = new Set(["recipes.run.v1", "recipes.routine.run.v1"]);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Whether an action's output has room for `{action, input, title}`. Some apps answer with a bare id under the same name: that is no undo. */
function saysUndo(output: unknown): boolean {
  const undo = isObj(output) && isObj(output.properties) ? output.properties.undo : undefined;
  return isObj(undo) && [undo.type].flat().includes("object");
}

export const unsaid = (): readonly string[] => [...UNSAID];

/** Whether Mini can put this change back. What goes out of Mini, and what a command did, never can be. */
export function hasWayBack(action: Pick<ActionInfo, "id" | "sideEffect"> & { output?: unknown }): boolean {
  if (action.sideEffect === "external" || isCommand(action.id) || RUNS.has(action.id)) return false;
  return keepsCopy(action.id) || saysUndo(action.output) || UNSAID.has(action.id);
}
