// Move or copy an app to another workspace (docs/design/builder-carry.md): Builder offers it only to someone who has another workspace.
// It cannot see the person's workspaces, so the shell tells its frames yes or no, and never which or how many.
import { computed, effect } from "@preact/signals";
import { BUILDER_APP } from "../state/builderHook";
import { readMoves } from "../state/moveWork";
import { contexts } from "../state/store";
import { orderedWorkspaces } from "../state/workspaceStepModel";
import { broadcast } from "./bridge";
import { wireLabBroadcast } from "./labBroadcast";

/** The command Builder listens for (apps/builder/src/core/carried.ts). */
export const CARRY_COMMAND = "labs.carry";
const another = computed(() => orderedWorkspaces(contexts.value).length > 1);

let wired = false;
/** Keep Builder's frames told whether there is another workspace. Idempotent. */
export function wireCarryBuilder(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(another, CARRY_COMMAND, (id) => id === BUILDER_APP);
  // Once the workspaces are known, a move that a closed window cut off is finished. The steps are loaded only for that.
  const stop = effect(() => {
    if (!contexts.value) return;
    if (readMoves().going.some((g) => g.app === BUILDER_APP)) void import("./carryMove").then((m) => m.finishCut());
    queueMicrotask(() => stop());
  });
}

/** The window changed an app that Builder may have open: its frames look at what is kept, as they do when they are shown again. `away`: this
 *  one is not in its workspace any more, and a frame that has it open closes it. */
export const tellBuilderToLook = (away?: string): void => broadcast({ type: "command", name: CARRY_COMMAND, args: { on: another.peek(), look: true, ...(away ? { away } : {}) } }, (c) => c.appId === BUILDER_APP);
