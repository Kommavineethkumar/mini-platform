// "The bar knows the pane", a dry run in the Editor's pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over the Editor and the person arrows onto "Write a workspace file" or "Open a file in the editor", what it would do is
// drawn in the pane before anything runs: the open tab it touches is outlined, a file that would open in a new tab shows as
// a dashed ghost tab, and a strip along the bottom of the editor area (the bar covers the top) says what would happen, with
// the lines a write would change or the line an open would land on. Only drawn: nothing here can be pressed, nothing is
// read, written or stored, and the drawing goes when the shell says so (the row moved, the bar closed, or the action is
// about to run).
//
// The bar's Undo row for a write draws the same way: the lines putting the file back would change, or why the Editor would
// leave it as it is. For that the view reads the copies the Editor keeps for Undo from its own storage on this device (read
// only, held in the view's memory while the Editor shows), and the strip says so when it can't tell yet.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { changeWords, editorDryRun, type DryAsk, type EditorDryContext, type EditorDryRun } from "./barPreview";
import { basename } from "./paths";
import { UNDO_ACTION, type KeptWrite } from "./undo";

/** The part of `mini.bar` the Editor uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/**
 * Where the view reads the copies the Editor keeps for the bar's Undo (undo.ts): the workspace in front, and a read of that
 * workspace's copies from the Editor's own storage on this device. Only read, never written: the worker keeps and drops them.
 */
export interface KeptSource { workspace(): string; load(workspace: string): Promise<readonly KeptWrite[]> }

/** How long after a write's dry run ends the view reads the copies again, so a write the person just ran from the bar is there. */
export const KEPT_REREAD_MS = 800;

/**
 * The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). For the bar's Undo row
 * the view also reads its kept copies when asked, draws at once from what it read last, and redraws once the read is in.
 */
export function useBarDryRun(read: () => EditorDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar, kept?: KeptSource): EditorDryRun | null {
  const [cur, setCur] = useState<{ token: object; run: EditorDryRun } | null>(null);
  const held = useRef(read);
  held.current = read;
  const source = useRef(kept);
  source.current = kept;
  /** The copies as last read, for one workspace. Held in the view's memory only, and only while the Editor shows. */
  const copies = useRef<{ workspace: string; list: readonly KeptWrite[] } | null>(null);
  useEffect(() => {
    if (!bar?.onPreview) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Read the copies again; true once a read for this workspace is in. Never throws. */
    const reload = async (): Promise<boolean> => {
      const src = source.current;
      if (!src) return false;
      const ws = src.workspace();
      try {
        const list = await src.load(ws);
        if (!alive || source.current?.workspace() !== ws) return false;
        copies.current = { workspace: ws, list };
        return true;
      } catch { return false; }
    };
    const compute = (req: DryAsk, checked: boolean) => {
      const ctx = held.current();
      const ws = source.current?.workspace();
      const kept = (id: string): KeptWrite | null | undefined => {
        const c = copies.current;
        const k = c && c.workspace === ws ? c.list.find((x) => x.id === id) : undefined;
        return k ?? (checked ? null : undefined);
      };
      return editorDryRun(req, { ...ctx, kept });
    };
    const off = bar.onPreview((req) => {
      const r = compute(req, false);
      if (!r) return null;
      const token = {};
      setCur({ token, run: r.run });
      if (req.action === UNDO_ACTION) {
        void reload().then((ok) => {
          if (!ok || !alive) return;
          const again = compute(req, true);
          if (again) setCur((c) => (c?.token === token ? { token, run: again.run } : c));
        });
      }
      return {
        label: r.label,
        end: () => {
          setCur((c) => (c?.token === token ? null : c));
          // The press that runs a write ends its dry run first: read the copies again shortly, so the Undo row it leaves is known.
          if (req.action === "editor.write.v1") { clearTimeout(timer); timer = setTimeout(() => void reload(), KEPT_REREAD_MS); }
        },
      };
    });
    void reload();
    return () => { alive = false; clearTimeout(timer); off(); setCur(null); copies.current = null; };
  }, [bar]);
  return cur?.run ?? null;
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
    case "undo":
      switch (run.state) {
        case "back": case "large": return run.again ? `“${name(run.path)}” would be written again` : `“${name(run.path)}” would go back as it was`;
        case "same": return `“${name(run.path)}” already reads like that`;
        case "behind": return `The tab for “${name(run.path)}” hasn't caught up with the write`;
        case "changed": return `“${name(run.path)}” changed since the write`;
        case "closed": return `“${name(run.path)}” isn't open here`;
        case "gone": return `The Editor no longer keeps that text`;
        default: return `Undo would put “${name(run.path)}” back`;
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
    case "undo": {
      const unsaved = run.dirty ? " Your unsaved edits in its tab stay there, and the Editor will say the file changed on disk so you can compare." : "";
      const checks = " The Editor checks the file again when you press Undo, and leaves it as it is if it no longer holds what the write left.";
      const kept = run.again ? "the text the write left, which the Editor kept when you put the file back" : "the text it held before the write, which the Editor keeps on this device for 10 minutes";
      switch (run.state) {
        case "back": return `${run.change ? `${changeWords(run.change)}, compared with the file as last read here. ` : ""}It would hold ${kept}.${checks} Undo would then offer the other way once more.${unsaved}`;
        case "large": return `It is too long to compare here. It would hold ${kept}.${checks}${unsaved}`;
        case "same": return `Its open tab already shows ${kept}.${checks}`;
        case "behind": return `Its open tab still shows the file from before the write, which is what Undo would put back.${checks}${unsaved}`;
        case "changed": return `The file as last read here holds something other than what the write left, so Undo would leave it as it is and change nothing.${unsaved}`;
        case "closed": return `It would hold ${run.lines === null ? "" : `${count(run.lines, "line", "lines")}, `}${kept}.${checks}`;
        case "gone": return "It keeps that text for 10 minutes, or until the file is put back, so Undo would leave the file as it is and change nothing.";
        default: return `The Editor is still reading the copy it keeps on this device.${checks}`;
      }
    }
    case "refused": return run.problem;
  }
}

/** The strip along the bottom of the editor area: what would happen, and the lines a write would change or the line an open lands on. */
export function BarDryRunView({ run }: { run: EditorDryRun }) {
  const change = run.kind === "write" || run.kind === "undo" ? run.change : null;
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
