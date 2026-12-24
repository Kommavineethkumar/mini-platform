// The Stop on a run's entry in the island or the menu bar (runActivity.ts), on an older Mini that does not run its action by itself:
// the press comes to this app as `command activity.action {id, action}`; that Mini opens Recipes for it when no view of it is open.
import type { mini } from "@mini/sdk";
import { STOP, runOfActivity } from "../runActivity";

/** Listens for presses. The handler returns at once: the shell waits about 2.5 s for an answer, and a refusal is said here. */
export function watchRunStop(
  m: { activities: Pick<typeof mini.activities, "onAction"> },
  stop: (runId: string) => Promise<{ stopping: boolean }>,
  say: (text: string) => void,
): () => void {
  return m.activities.onAction(({ id, action }) => {
    const run = runOfActivity(id);
    if (action !== STOP || run === null) return;
    void stop(run).then((r) => { if (!r.stopping) say("That run is already over."); }, () => say("The run could not be stopped. Try again."));
  });
}
