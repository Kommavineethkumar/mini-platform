// Look inside a zip (Labs, `labsZip`): App hands this what is open and the guards it keeps; it answers with the preview of a zip and the
// rows for the menus. With the switch off there is neither.
import type { ComponentChildren } from "preact";
import type { FileEntry, Preview } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { undoable } from "../pick/job";
import type { Jobs } from "../pick/useJobs";
import { startUnpack, startZip, ZIP_KEY } from "./start";
import { ZipView } from "../later";

export interface ZipNeeds {
  folder: string;
  workspace: string | undefined;
  entries: readonly FileEntry[];
  /** The one job over many items that Files runs at a time, with its progress and its Undo. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
  open: (path: string, kind: "folder" | "file") => void;
  trash: (path: string) => void;
  copy: (text: string) => Promise<boolean>;
  /** The preview is out of sight (a narrow pane that shows the list). */
  covered: boolean;
}

const isZip = (path: string) => /\.zip$/i.test(path);

export function useZip(needs: ZipNeeds) {
  const on = useLabSwitch(ZIP_KEY), { jobs } = needs;
  jobs.shownBeside.current = undefined;
  const make = (path: string, kind: string) => { if (needs.available()) startZip(jobs, [{ path, kind }], needs.folder); };
  return {
    /** Rows for one entry's own menu. */
    rows: (entry: { path: string; kind: string }): MoreRow[] => !on ? [] : [entry.kind !== "dir" && isZip(entry.path)
      ? { key: "unpack", label: "Unpack", icon: "box", disabled: !!jobs.running, onSelect: () => { if (needs.available()) startUnpack(jobs, entry.path); } }
      : { key: "zip", label: "Make a zip", icon: "box", disabled: !!jobs.running, onSelect: () => make(entry.path, entry.kind) }],
    folderRows: (on && needs.folder ? [{ key: "zip-folder", label: "Make a zip of this folder", icon: "box", disabled: !!jobs.running, onSelect: () => make(needs.folder, "dir") }] : []) as MoreRow[],
    /** What the preview shows for `file`, or nothing when it is not a zip. Called as the preview is drawn. */
    view(file: string | null, preview: Preview | null): ComponentChildren {
      if (!on || !file || !preview || !isZip(file) || (preview.kind !== "binary" && preview.kind !== "oversize")) return null;
      if (!needs.covered) jobs.shownBeside.current = file;
      const running = jobs.running?.tag === file ? jobs.running : undefined, ended = jobs.ended?.tag === file ? jobs.ended.result : undefined;
      return <ZipView key={`${needs.workspace}:${file}`} path={file} folder={needs.folder} entries={needs.entries} running={running} ended={ended} busy={!!jobs.running} copy={needs.copy}
        onUnpack={(open, chosen, goal) => { if (needs.available()) startUnpack(jobs, file, open, chosen, goal); }}
        onStop={jobs.stop} onDismiss={jobs.dismiss}
        onUndo={() => {
          if (!ended || !undoable(ended).length || !needs.available()) return;
          // Unsaved edits to an unpacked file are asked about before it goes.
          if (undoable(ended).some((done) => needs.holdsDraft(done.to))) needs.guard(jobs.undo); else jobs.undo();
        }}
        onOpen={needs.open} onTrash={() => needs.trash(file)} />;
    },
  };
}
