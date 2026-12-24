// Clear out copies (Labs, `labsCopies`): one row in Files' More menu and the sheet it opens. With the switch off neither exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { undoJob } from "../pick/job";
import { steps, type Jobs } from "../pick/useJobs";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { WORKSPACE } from "../policy";
import { CopiesSheet } from "./CopiesSheet";
import { runClear, type Look } from "./run";

export const COPIES_KEY = "labsCopies";

export interface CopiesNeeds {
  folder: string;
  workspace: string | undefined;
  /** The one job over many items that Files runs at a time, with its progress and its Undo under the list. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
}

export const look: Look = async (path) => {
  let now: Awaited<ReturnType<typeof mini.fs.stat>>;
  try { now = await mini.fs.stat(`${WORKSPACE}/${path}`); }
  catch (e) { if ((e as { code?: string })?.code === "not_found") return { exists: false, size: 0 }; throw e; }
  return { exists: now.exists !== false && now.kind === "file", size: now.size, mtime: now.mtime };
};

export function useCopies(needs: CopiesNeeds): { rows: MoreRow[]; layer: ComponentChildren; open: (folder: string) => void } {
  const on = useLabSwitch(COPIES_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const show = (folder: string) => { if (on) setOpen({ folder, workspace: needs.workspace }); };
  if (!on) return { rows: [], layer: null, open: show };
  return {
    open: show,
    rows: [{ key: "copies", label: "Find copies…", icon: "copy", disabled: !!needs.jobs.running, onSelect: () => show(needs.folder) }],
    layer: mine && <CopiesSheet key={mine.folder} folder={mine.folder} onClose={() => setOpen(undefined)} onClear={(sets) => {
      if (!needs.available()) return "Files is busy with another change. Try again in a moment.";
      const paths = sets.flatMap((set) => set.files.filter((file) => file.goes).map((file) => file.path));
      if (!paths.length) return undefined;
      const go = () => needs.jobs.start({
        owner: COPIES_KEY, kind: "trash", total: paths.length,
        run: (watch) => runClear(sets, steps, look, watch), back: (job, watch) => undoJob(job, steps, watch),
      });
      setOpen(undefined);
      // Unsaved edits are asked about before their file goes, as for one file.
      if (paths.some((path) => needs.holdsDraft(path))) needs.guard(go); else go();
      return undefined;
    }} />,
  };
}
