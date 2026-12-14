// "The bar knows the pane", a dry run in Files' pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is open
// over Files and the person arrows onto one of Files' own actions, what it would do is drawn in the pane before anything
// runs: the row it touches is outlined (with its new name, for a rename), a new file shows as a dashed ghost row, and a strip
// along the bottom (the bar covers the top) says what would happen, with the lines a write or a restore would change. Only
// drawn: nothing here can be pressed, nothing is read, written or stored, and the drawing goes when the shell says so (the
// row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { checkpointNameShown } from "./checkpointName";
import { dryUndo, filesDryRun, MAX_BOOKMARKS, type DryAsk, type DryChange, type FilesDryContext, type FilesDryRun } from "./barPreview";

/** The part of `mini.bar` Files uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => FilesDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): FilesDryRun | null {
  const [run, setRun] = useState<FilesDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = filesDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

const name = (p: string | null) => (p ? p.slice(p.lastIndexOf("/") + 1) || "the workspace folder" : "");
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function caption(run: FilesDryRun): string {
  switch (run.kind) {
    case "rename":
      if (run.state === "same") return `“${name(run.from)}” already has that name`;
      if (run.state === "taken") return `“${name(run.to)}” is already in this folder`;
      if (run.state === "missing") return `No “${name(run.from)}” in the folder on screen`;
      return `${run.dir ? "The folder " : ""}“${name(run.from)}” would be renamed “${name(run.to)}”`;
    case "create": return run.state === "taken" ? `“${name(run.path)}” is already in this folder` : `“${name(run.path)}” would be created`;
    case "write":
      if (run.state === "same") return `“${name(run.path)}” already holds this text`;
      if (run.state === "new") return `“${name(run.path)}” would be created`;
      if (run.state === "change") return `“${name(run.path)}” would change`;
      return `“${name(run.path)}” would be ${run.state === "unseen" ? "written" : "replaced"}`;
    // The run holds the name as Files keeps it; the caption draws it with a card or routing number masked (checkpointName.ts).
    case "restore": return run.path ? `“${name(run.path)}” would go back to “${checkpointNameShown(run.label ?? "")}”` : "Files lists no checkpoint with that id here";
    case "checkpoint": return run.state === "folder" ? `“${name(run.path)}” is a folder` : `A checkpoint of “${name(run.path)}” would be kept`;
    case "bookmark":
      if (run.state === "already") return `“${name(run.path)}” is already bookmarked`;
      if (run.state === "absent") return `“${name(run.path)}” isn't bookmarked`;
      if (run.state === "full") return `Files already keeps ${MAX_BOOKMARKS} bookmarks`;
      return `“${name(run.path)}” would ${run.add ? "join" : "leave"} the folder bookmarks`;
    case "refused": return "Files would refuse this";
  }
}

const changeSentence = (c: DryChange) => c.added || c.removed ? `${count(c.added, "line", "lines")} added, ${count(c.removed, "line", "lines")} taken away.` : "No line would change.";
const unsaved = "You have unsaved edits to this file here: they stay, and Save will ask you to compare first.";

function detail(run: FilesDryRun): string {
  switch (run.kind) {
    case "rename":
      if (run.state === "same" || run.state === "taken") return "Nothing would be renamed.";
      if (run.state === "missing") return "Files would look again when it runs, and stop if it is not there.";
      if (run.state === "unseen") return "That folder isn't on screen, so Files checks the new name only when it runs. Bookmarks, Recent and checkpoints follow it.";
      return "It stays in the same folder. Bookmarks, Recent and checkpoints follow it.";
    case "create":
      if (run.state === "taken") return "Nothing would be created.";
      return `${run.lines ? `It would hold ${count(run.lines, "line", "lines")}.` : "It would be empty."}${run.state === "unseen" ? " That folder isn't on screen, so Files checks the name only when it runs." : ""}`;
    case "write": {
      const keep = run.checkpoint
        ? run.state === "unseen" ? " If the file already exists, its current contents are kept as a checkpoint first." : " The file as it is now is kept as a checkpoint first."
        : run.state === "new" ? "" : " No checkpoint would be kept first.";
      const lead = run.state === "change" && run.change ? changeSentence(run.change)
        : run.state === "same" ? "Nothing in it would change."
          : run.state === "large" ? "It is too long to compare here."
            : run.state === "new" ? `It would hold ${count(run.lines, "line", "lines")}.`
              : `It isn't open here, so Files can't show what changes. It would hold ${count(run.lines, "line", "lines")}.`;
      return `${lead}${keep}${run.dirty ? ` ${unsaved}` : ""}`;
    }
    case "restore": {
      if (!run.path) return "Open Checkpoints to see what it would put back. Nothing has changed.";
      const keep = run.knownFile ? "The file as it is now is kept as a checkpoint first." : "If the file still exists, its current contents are kept as a checkpoint first.";
      return `${run.change ? `${changeSentence(run.change)} As compared when you opened it in Checkpoints.` : "Open it in Checkpoints to see which lines change."} ${keep}${run.dirty ? ` ${unsaved}` : ""}`;
    }
    case "checkpoint": return run.state === "folder" ? "Files keeps checkpoints of files only." : `Named “${run.name}”. If the file hasn't changed since its last checkpoint, that one is kept instead.`;
    case "bookmark":
      if (run.state === "full") return "Remove one first to keep this one.";
      return run.state === "ok" ? "It shows in the workspace menu at the top of Files." : "Nothing would change.";
    case "refused": return run.problem;
  }
}

/** The strip along the bottom of the pane: what would happen, and the lines a write or a restore would change. */
export function BarDryRunView({ run }: { run: FilesDryRun }) {
  const change = run.kind === "write" || run.kind === "restore" ? run.change : null;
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
      <div class="bar-dry-sub">{detail(run)}</div>
      {dryUndo(run) && <div class="bar-dry-sub bar-dry-undo">{dryUndo(run)}</div>}
    </div>
  );
}
