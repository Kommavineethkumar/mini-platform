// "2 conflicts to settle" in the status bar: a press goes to the next one. When the last one is settled it says so, with the next
// file that has some, or the way to mark this one as fixed.
import { formatShortcut, Icon } from "@mini/kit";
import { basename } from "../paths";
import { toSettle } from "./find";
import type { Conflicts } from "./useConflicts";

/** `onMark`: the commit's list is on, and git still counts this file as in conflict. */
export function ConflictStatus({ conflicts, onFile, onMark }: { conflicts: Conflicts; onFile(path: string): void; onMark?: () => void }) {
  const { left, done, next } = conflicts.told;
  return <>
    {left > 0 && <span class="sb ed-conflicts left"><button type="button" title={`Go to the next conflict (${formatShortcut("F8")})`} onClick={() => conflicts.step(1)}><Icon name="warn" size={11} />{toSettle(left)}</button></span>}
    <span role="status" style={{ display: "contents" }}>{left > 0 && <span class="sr-only">{toSettle(left)}</span>}{done && <span class="sb ed-conflicts"><Icon name="check" size={11} />No conflicts left{next ? " here" : ""}</span>}</span>
    {done && next && <span class="sb ed-conflicts"><button type="button" class="go" title={`${next.path} has conflicts too${next.more ? `, and so ${next.more === 1 ? "does 1 more file" : `do ${next.more} more files`}` : ""}`} onClick={() => onFile(next.path)}><span>Go on to {basename(next.path)}</span></button></span>}
    {done && next === null && onMark && <span class="sb ed-conflicts"><button type="button" class="go" title="Save the file first. git counts it as in conflict until it is marked as fixed." onClick={onMark}><span>Mark as fixed…</span></button></span>}
  </>;
}
