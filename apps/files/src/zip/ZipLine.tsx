// Open and make zip files (Labs): the line of a zip job. How far it is, with Stop; then what happened, with Undo.
import { Button, Icon, IconButton, ProgressLine } from "@mini/kit";
import type { Failed } from "./takeout";

export interface Running { what: "out" | "in"; /** The zip, or where it will be. */ zip: string; files: number; total: number; bytes: number; size: number; stopping: boolean }
export interface Ended { what: "out" | "in"; zip: string; words: string; failed: Failed[]; /** What Undo moves to Trash. */ made: string[]; show?: { path: string; dir: boolean }; wrong: boolean; undone?: boolean }
const SHOWN = 100;

export function ZipLine({ running, ended, busy, onStop, onUndo, onShow, onDismiss }: { running?: Running; ended?: Ended; busy: boolean; onStop: () => void; onUndo: () => void; onShow?: () => void; onDismiss: () => void }) {
  if (running) {
    const words = `${running.what === "out" ? "Taking out" : "Packing"} ${Math.min(running.files + 1, Math.max(1, running.total)).toLocaleString("en-US")} of ${Math.max(1, running.total).toLocaleString("en-US")}`;
    return <div class="pick-bar" data-mini-region="zip/job" data-mini-region-label="Progress">
      <div class="pick-head"><span class="pick-grow">{running.stopping ? "Stopping…" : `${words}…`}</span><Button size="sm" disabled={running.stopping} onClick={onStop}>Stop</Button></div>
      <ProgressLine value={running.size ? running.bytes / running.size : running.total ? running.files / running.total : 0} label={words} color="var(--ink2)" />
    </div>;
  }
  if (!ended) return null;
  const { failed } = ended;
  return <div class="pick-bar" data-mini-region="zip/job-result" data-mini-region-label="What happened">
    <div class="pick-head pick-result">
      <Icon name={ended.wrong ? "warn" : ended.undone ? "trash" : "check"} size={14} />
      <span class="pick-grow">{ended.words}</span>
      {onShow && !ended.undone && <Button size="sm" onClick={onShow}>{ended.show?.dir ? "Open folder" : "Show it"}</Button>}
      {ended.made.length > 0 && <Button size="sm" disabled={busy} onClick={onUndo}>{ended.undone ? "Try again" : "Undo"}</Button>}
      <IconButton icon="x" label="Dismiss" onClick={onDismiss} />
    </div>
    {failed.length > 0 && <details class="pick-failed" open={failed.length < 3}>
      <summary>{`${failed.length} ${failed.length === 1 ? "problem" : "problems"}`}</summary>
      <ul>{failed.slice(0, SHOWN).map((f, i) => <li key={`${i}:${f.name}`}><strong>{f.name}</strong> <span>{f.why}</span></li>)}{failed.length > SHOWN && <li>And {failed.length - SHOWN} more.</li>}</ul>
    </details>}
  </div>;
}
