// "Put files where they belong…": one row in a folder's More menu and the sheet it opens. The files move one by one through the job
// that every other change of many files uses, so it can be stopped and one Undo takes it back.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { MoreRow } from "../MoreMenu";
import { runJob, undoJob } from "../pick/job";
import { type Jobs, steps } from "../pick/useJobs";
import { AwaySheet } from "./AwaySheet";

export interface BelongsNeeds {
  folder: string;
  workspace: string | undefined;
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
}

export function useBelongs(needs: BelongsNeeds): { rows: MoreRow[]; layer: ComponentChildren } {
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined }>();
  // The sheet speaks of one folder: another one on screen, or another workspace, closes it.
  const mine = open && open.workspace === needs.workspace && open.folder === needs.folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  return {
    rows: [{ key: "belongs", label: "Put files where they belong…", icon: "move", disabled: !!needs.jobs.running, onSelect: () => setOpen({ folder: needs.folder, workspace: needs.workspace }) }],
    layer: mine && <AwaySheet folder={mine.folder} onClose={() => setOpen(undefined)} onAway={(moves) => {
      if (!needs.available()) return "Files is busy with another change. Try again in a moment.";
      const go = () => needs.jobs.start({
        owner: "", kind: "move", total: moves.length,
        // `made`: the line says into how many folders they went. None is made for it.
        run: async (watch) => ({ ...await runJob("move", moves, undefined, steps, watch), made: [] }),
        back: (job, watch) => undoJob(job, steps, watch),
      });
      setOpen(undefined);
      // Unsaved edits are asked about before their file is moved, as for one file.
      if (moves.some((move) => needs.holdsDraft(move.path))) needs.guard(go); else go();
      return undefined;
    }} />,
  };
}
