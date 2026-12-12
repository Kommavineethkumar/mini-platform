// "The bar knows the pane", a dry run in the Editor's pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over the Editor and the person arrows onto "Write a workspace file" or "Open a file in the editor", what it would do is
// drawn in the pane before anything runs: the open tab it touches is outlined, a file that would open in a new tab shows as
// a dashed ghost tab, and a strip along the bottom of the editor area (the bar covers the top) says what would happen, with
// the lines a write would change or the line an open would land on. Only drawn: nothing here can be pressed, nothing is
// read, written or stored, and the drawing goes when the shell says so (the row moved, the bar closed, or the action is
// about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { changeWords, editorDryRun, type DryAsk, type EditorDryContext, type EditorDryRun } from "./barPreview";
import { basename } from "./paths";

/** The part of `mini.bar` the Editor uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => EditorDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): EditorDryRun | null {
  const [run, setRun] = useState<EditorDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = editorDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

const name = (p: string) => basename(p) || "the workspace folder";
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function caption(run: EditorDryRun): string {
  switch (run.kind) {
    case "write":
      switch (run.state) {
        case "same": return `“${name(run.path)}” already holds this text`;
        case "change": return `“${name(run.path)}” would change`;
        case "new": case "newdirs": return `“${name(run.path)}” would be created`;
        case "nofolder": return `Writing “${name(run.path)}” would fail`;
        case "unseen": return `“${name(run.path)}” would be written`;
        default: return `“${name(run.path)}” would be replaced`;
      }
    case "open":
      switch (run.state) {
        case "front": return `“${name(run.path)}” is already in front`;
        case "switch": return `The tab for “${name(run.path)}” would come to the front`;
        case "missing": return `No “${name(run.path)}” in that folder`;
        default: return `“${name(run.path)}” would open in a new tab`;
      }
    case "refused": return "The Editor would refuse this";
  }
}

const noCheckpoint = " The Editor writes it straight to disk and keeps no checkpoint first.";

/** Whether Undo in the bar could take the write back (CONTRACT "Undo from the bar"; undo.ts). */
function undoWords(undo: Extract<EditorDryRun, { kind: "write" }>["undo"]): string {
  switch (undo) {
    case "yes": return " For 10 minutes, Undo in the bar can put it back as it is now, if nothing else changes it first.";
    case "large": return " It is too large for Undo in the bar to put back.";
    case "maybe": return " If the file is there as plain text under 256 KB, Undo in the bar can put it back for 10 minutes.";
    case "new": return " Undo in the bar can't take a new file away.";
    default: return "";
  }
}

function detail(run: EditorDryRun): string {
  switch (run.kind) {
    case "write": {
      const unsaved = run.dirty ? " Your unsaved edits in its tab stay there, and the Editor will say the file changed on disk so you can compare." : run.open ? " Its open tab would show the new text." : "";
      const undo = undoWords(run.undo);
      switch (run.state) {
        case "same": return `Nothing in it would change.${unsaved}`;
        case "change": return `${run.change ? `${changeWords(run.change)}, compared with the file as last saved here.` : ""}${noCheckpoint}${undo}${unsaved}`;
        case "large": return `It is too long to compare here.${noCheckpoint}${undo}${unsaved}`;
        case "new": return `It would hold ${count(run.lines, "line", "lines")}.${undo}`;
        case "newdirs": return `It would hold ${count(run.lines, "line", "lines")}, and the folders it needs would be made.${undo}`;
        case "nofolder": return "Its folder isn't in the file tree. Nothing would be written unless the write may make folders.";
        case "unseen": return `That folder isn't open in the file tree, so the Editor can't tell whether the file is there. It would hold ${count(run.lines, "line", "lines")}.${noCheckpoint}${undo}`;
        default: return `It isn't open here, so the Editor can't show what changes. It would hold ${count(run.lines, "line", "lines")}.${noCheckpoint}${undo}`;
      }
    }
    case "open": {
      if (run.state === "missing") return "The Editor would look again when it runs, and say so if it is not there.";
      if (run.state === "unseen") return "That folder isn't open in the file tree, so the Editor checks the file only when it runs.";
      const tail = run.state === "new" ? "Your other tabs stay as they are." : "Nothing in the file changes.";
      if (!run.line) return tail;
      if (run.lastLine && run.line > run.lastLine) return `It has only ${count(run.lastLine, "line", "lines")}, so the cursor would go to the last one. ${tail}`;
      return `The cursor would go to line ${run.line.toLocaleString("en-US")}. ${tail}`;
    }
    case "refused": return run.problem;
  }
}

/** The strip along the bottom of the editor area: what would happen, and the lines a write would change or the line an open lands on. */
export function BarDryRunView({ run }: { run: EditorDryRun }) {
  const change = run.kind === "write" ? run.change : null;
  const at = run.kind === "open" && run.lineText !== null && run.line ? Math.min(run.line, run.lastLine ?? run.line) : null;
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{caption(run)}. Nothing has run yet.</span></div>
      {change && change.lines.length > 0 && (
        <div class="bar-dry-lines">
          {change.lines.map((l, i) => (
            <div key={i} class={`bar-dry-line ${l.sign === "+" ? "add" : "del"}`}><span class="bar-dry-sign">{l.sign === "+" ? "+" : "−"}</span><code>{l.text || " "}</code></div>
          ))}
          {change.more > 0 && <div class="bar-dry-more">and {count(change.more, "more changed line", "more changed lines")}</div>}
        </div>
      )}
      {at !== null && run.kind === "open" && (
        <div class="bar-dry-lines"><div class="bar-dry-line at"><span class="bar-dry-num">{at.toLocaleString("en-US")}</span><code>{run.lineText || " "}</code></div></div>
      )}
      <div class="bar-dry-sub">{detail(run)}</div>
    </div>
  );
}
