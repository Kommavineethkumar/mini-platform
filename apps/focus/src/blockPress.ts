// The buttons on the block's entry in the island (blockActivity.ts). A press comes to Focus as `activity.action {id, action}`
// (Mini opens Focus for it when no Focus view is open) and runs the same action as the button in the app.
import type { mini } from "@mini/sdk";
import { BLOCK_ACTIVITY, MORE, PAUSE, RESUME } from "./blockActivity";

const RUNS: Record<string, string> = { [PAUSE]: "focus.session.pause.v1", [RESUME]: "focus.session.resume.v1", [MORE]: "focus.session.extend.v1" };

/** Listens for presses. The handler returns at once, and a refusal ("A focus block can be at most 180 minutes long.") is said. */
export function watchBlockPress(m: { activities: Pick<typeof mini.activities, "onAction"> }, run: (action: string) => Promise<unknown>, say: (text: string) => void): () => void {
  return m.activities.onAction(({ id, action }) => {
    const target = id === BLOCK_ACTIVITY && Object.hasOwn(RUNS, action) ? RUNS[action] : undefined;
    if (target) void run(target).catch((e: unknown) => say((e as { message?: string } | null)?.message || "Focus could not do that. Try again."));
  });
}
