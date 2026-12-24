// Tidy a folder (Labs, `labsTidy`): one row in Files' More menu and the sheet it opens. With the switch off neither exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { requireSafePath, WORKSPACE } from "../policy";
import { steps, type Jobs } from "../pick/useJobs";
import { runTidy, undoTidy, type TidyDisk } from "./run";
import { TidySheet } from "./TidySheet";

export const TIDY_KEY = "labsTidy";

export interface TidyNeeds {
  folder: string;
  workspace: string | undefined;
  /** The one job over many items that Files runs at a time, with its progress and its Undo under the list. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
}

const disk: TidyDisk = {
  // Files has no action that makes a folder. This is the same host call its copy action makes: one level, never replacing anything.
  make: async (folder) => (await mini.cap<{ created?: boolean } | undefined>("host.fs", "mkdir", { path: `${WORKSPACE}/${requireSafePath(folder)}`, recursive: false }))?.created === true,
  count: async (folder) => {
    const reply = await api.list(folder, true);
    if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
    return reply.entries.length;
  },
};

export function useTidy(needs: TidyNeeds): { rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(TIDY_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined }>();
  // The sheet speaks of one folder: another one on screen, or another workspace, closes it.
  const mine = on && open && open.workspace === needs.workspace && open.folder === needs.folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: [], layer: null };
  return {
    rows: [{ key: "tidy", label: "Tidy this folder…", icon: "layers", disabled: !!needs.jobs.running, onSelect: () => setOpen({ folder: needs.folder, workspace: needs.workspace }) }],
    layer: mine && <TidySheet folder={mine.folder} onClose={() => setOpen(undefined)} onTidy={(moves) => {
      if (!needs.available()) return "Files is busy with another change. Try again in a moment.";
      const go = () => needs.jobs.start({
        owner: TIDY_KEY, kind: "move", total: moves.length,
        run: (watch) => runTidy(moves, steps, disk, watch), back: (job, watch) => undoTidy(job, steps, disk, watch),
      });
      setOpen(undefined);
      // Unsaved edits are asked about before their file is moved, as for one file.
      if (moves.some((move) => needs.holdsDraft(move.path))) needs.guard(go); else go();
      return undefined;
    }} />,
  };
}
