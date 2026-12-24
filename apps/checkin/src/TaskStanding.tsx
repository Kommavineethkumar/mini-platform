// Beside the task that a blocker became: where it stands now, and once it is done, one line to the person who wrote the blocker
// that it can come off their next check-in. That line is shown on one visit only, which this device remembers.
import { useEffect, useState } from "preact/hooks";
import { standsWords, type BoardNow } from "./boardNow";
import { key as keyOf, type Client } from "./service";
import type { Context } from "./core";

/** The blockers this person was told about, the oldest going first past this many. */
const TOLD_MAX = 100;
const readTold = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** `yours`: the blocker is in this person's own latest check-in. `seen`: the page is on screen. */
export function TaskStanding({ board, task, blocker, me, yours, seen, ctx, client }: { board: BoardNow | null | undefined; task: string; blocker: string; me: string | null; yours: boolean; seen: boolean; ctx: Context; client: Client }) {
  const now = board?.tasks.get(task), done = !!now?.done, ask = done && yours && seen && !!me;
  const [tell, setTell] = useState(false);
  useEffect(() => {
    if (!ask || tell) return;
    let live = true;
    const at = keyOf(ctx, `blockers-done:${encodeURIComponent(me ?? "")}`);
    client.get<unknown>(at).then(v => {
      const told = readTold(v);
      if (!live || told.includes(blocker)) return;
      setTell(true);
      // Not kept: it is said once more next time, which does no harm.
      void client.set(at, [...told, blocker].slice(-TOLD_MAX)).catch(() => {});
    }, () => { /* cannot tell whether it was said, so it stays with "Done" */ });
    return () => { live = false; };
  }, [ask, tell, ctx, client, me, blocker]);
  if (!board) return null;
  const words = done && yours && tell ? "Done: remove it from your next check-in" : standsWords(board, task, me);
  return words ? <span class="task-stands muted" data-done={done ? "" : undefined}>{words}</span> : null;
}
