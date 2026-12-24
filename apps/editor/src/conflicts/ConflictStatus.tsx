// "2 conflicts to settle" in the status bar: a press goes to the next one. With "Finish a merge in the Editor" on, the bar
// over the file says what comes next (ConflictBar.tsx). Without it this does: that none is left, with the next file that has some,
// or the way to mark this one as fixed; and the way back from git's own marks.
import { formatShortcut, Icon } from "@mini/kit";
import { basename } from "../paths";
import type { Conflicts } from "./useConflicts";
import { toSettle } from "./words";
import "./status.css";

/** `onMark`: the commit's list is on, and git still counts this file as in conflict. */
export function ConflictStatus({ conflicts: c, onMark }: { conflicts: Conflicts; onMark?: () => void }) {
  const files = c.on && !c.left ? c.files : 0, { done } = c, next = done?.next;
  return <>
    {(c.left > 0 || files > 0) && <span class="sb ed-conflicts left"><button type="button" title={`Go to the next conflict (${formatShortcut("F8")})`} onClick={() => c.go(1)}><Icon name="warn" size={11} />{files ? `${files.toLocaleString("en-US")} ${files === 1 ? "file" : "files"} to settle` : toSettle(c.left)}</button></span>}
    {!c.on && c.raw && c.left > 0 && <span class="sb ed-conflicts"><button type="button" class="go" onClick={() => c.marks(false)}><span>Show the two sides</span></button></span>}
    <span role="status" style={{ display: "contents" }}>{done && <span class="sb ed-conflicts"><Icon name="check" size={11} />No conflicts left{next ? " here" : ""}</span>}</span>
    {next && <span class="sb ed-conflicts"><button type="button" class="go" title={`${next.path} has conflicts too${next.more ? `, and so ${next.more === 1 ? "does 1 more file" : `do ${next.more} more files`}` : ""}`} onClick={() => c.start([next.path])}><span>Go on to {basename(next.path)}</span></button></span>}
    {done && next === null && onMark && <span class="sb ed-conflicts"><button type="button" class="go" title="Save the file first. git counts it as in conflict until it is marked as fixed." onClick={onMark}><span>Mark as fixed…</span></button></span>}
  </>;
}
