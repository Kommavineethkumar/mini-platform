// Copy an app to another workspace (Labs, docs/design/builder-carry.md): Builder offers it only to someone who has another workspace.
// It cannot see the person's workspaces, so the shell tells its frames yes or no, and never which or how many.
import { computed } from "@preact/signals";
import { BUILDER_APP } from "../state/builderHook";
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
}

/** The window changed an app that Builder may have open: its frames look at what is kept, as they do when they are shown again. */
export const tellBuilderToLook = (): void => broadcast({ type: "command", name: CARRY_COMMAND, args: { on: another.peek(), look: true } }, (c) => c.appId === BUILDER_APP);
