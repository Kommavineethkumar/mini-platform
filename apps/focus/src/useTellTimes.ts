// While Focus is open it hands its worker the times the person is in (togetherTimes.ts), so that the island can say when one begins.
import { mini, type CollabScope } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import type { PlansEntry } from "./repeatPlans";
import { readTimes, timesOf, TIMES_KEY } from "./togetherTimes";

/** `entries`: undefined until the room is known to be up to date. `look`: changes whenever a line may have changed by the clock. */
export function useTellTimes(entries: readonly PlansEntry[] | undefined, team: CollabScope | undefined, look: unknown): void {
  const sent = useRef(""), me = team?.self?.id, place = team?.key, workspace = team?.workspaceId;
  useEffect(() => {
    if (!entries || !me || !place || !workspace) return;
    const now = Date.now(), times = timesOf(entries, me, now).map((t) => ({ ...t, place })), what = JSON.stringify(times), key = `${place} ${what}`;
    if (key === sent.current) return;
    sent.current = key;
    void (async () => {
      // Most people are in none, and what the worker has already is not told again: each telling is a line in their activity.
      const kept = await mini.cap<{ value?: { times?: unknown } | null }>("storage.kv", "get", { key: TIMES_KEY });
      if (sent.current !== key || JSON.stringify(readTimes(kept?.value?.times, now).filter((t) => t.place === place)) === what) return;
      await mini.call("focus.together.times.v1", { times, place, expectedWorkspace: workspace });
      // Not told, the page itself still says it, and the next change is told again.
    })().catch(() => { if (sent.current === key) sent.current = ""; });
  }, [entries, me, place, workspace, look]);
}
