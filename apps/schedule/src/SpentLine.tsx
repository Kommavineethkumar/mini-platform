// "Write the launch post is done, and its time today at 3 PM is still taken." with Free it and Leave it (spent.ts): one line above
// Week and Day, where the line about a meeting that landed on planned time stands, and the same in the window of the block itself.
import { Button, Icon } from "@mini/kit";
import { Words } from "./LandedLine";
import { spentSaid, whySaid, type Spent, type Why } from "./spent";
import type { SpentUse } from "./useSpent";

export function SpentLine({ use, now, hour12 }: { use: SpentUse; now: number; hour12: boolean }) {
  const spent: Spent[] = use.line, it = spent.length === 1 ? "it" : "them";
  if (spent.length === 0) return null;
  return (
    <section class="hold-line spent-line" aria-label="Time you no longer need">
      <Icon name="check" size={13} />
      <span class="hold-said" role="status"><Words said={spentSaid(spent, now, hour12)} /></span>
      <span class="landed-acts">
        <Button size="sm" disabled={use.freeing} onClick={() => void use.free(spent.map((s) => s.block))}>{`Free ${it}`}</Button>
        <Button size="sm" kind="ghost" disabled={use.freeing} onClick={() => use.leave(spent)}>{`Leave ${it}`}</Button>
      </span>
    </section>
  );
}

/** Under the line that names the task, in the event's window. `free` is left out for time that has begun, or that repeats. */
export function SpentMore({ why, free, freeing }: { why: Why; free?: (() => void) | undefined; freeing: boolean }) {
  return (
    <div class="task-row">
      <span class="task-row-said">{why.is === "done" && <Icon name="check" size={14} />}{whySaid(why)}</span>
      {free && <Button type="button" size="sm" disabled={freeing} onClick={free}>Free this time</Button>}
    </div>
  );
}
