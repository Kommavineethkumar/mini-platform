// The buttons on the block's entry in the island (blockActivity.ts), on an older Mini that does not run their actions by itself: a
// press comes to Focus as `activity.action {id, action}` (that Mini opens Focus for it when no Focus view is open) and runs the same.
import type { mini } from "@mini/sdk";
import { BLOCK_ACTIVITY, RUNS } from "./blockActivity";

/** Listens for presses. The handler returns at once, and a refusal ("A focus block can be at most 180 minutes long.") is said. */
export function watchBlockPress(m: { activities: Pick<typeof mini.activities, "onAction"> }, run: (action: string) => Promise<unknown>, say: (text: string) => void): () => void {
  return m.activities.onAction(({ id, action }) => {
    const target = id === BLOCK_ACTIVITY && Object.hasOwn(RUNS, action) ? RUNS[action] : undefined;
    if (target) void run(target).catch((e: unknown) => say((e as { message?: string } | null)?.message || "Focus could not do that. Try again."));
  });
}
