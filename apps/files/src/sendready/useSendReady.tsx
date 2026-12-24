// Pictures ready to send (Labs, `labsSendReady`): the rows that offer it, and the sheet they open. With the switch off neither exists.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { leafName, type PickRow } from "../pick/usePicks";
import { steps, type Jobs } from "../pick/useJobs";
import { undoTidy } from "../tidy/run";
import { noteJob } from "../story/note";
import { disk as folders } from "../tidy/useTidy";
 folders, undoMade } from "../pick/made";
import { writeNew } from "./disk";
import { besideAll, canBeReady, MOST_PICTURES } from "./plan";
import { ReadySheet } from "./ReadySheet";
import { runReady, type ReadyDisk } from "./run";
import type { Chosen } from "./useWork";

export const READY_KEY = "labsSendReady";

export interface ReadyNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own rows. */
  entries: readonly (PickRow & { hidden?: boolean })[];
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  show: (path: string, kind: "dir" | "file") => void;
}
export interface SendReady {
  /** For the folder's menu: every picture in it. */
  folderRows: MoreRow[];
  /** For one file's menus. */
  rows: (path: string, kind?: string) => MoreRow[];
  picked?: { some: (rows: readonly PickRow[]) => boolean; open: (rows: readonly PickRow[], started: () => void) => void };
  /** The one job over many items that Files runs at a time is made later than this, so it is handed in here. */
  layer: (jobs: Jobs) => ComponentChildren;
}

const disk: ReadyDisk = {
  ...folders,
  names: async (folder) => (await api.list(folder, true)).entries.map((entry) => entry.name),
  write: (path, bytes) => writeNew(path, bytes, api.trashItem),
};
const usable = (row: PickRow) => canBeReady(row) && !row.blocked;

export function useSendReady(needs: ReadyNeeds): SendReady {
  const on = useLabSwitch(READY_KEY);
  const [open, setOpen] = useState<{ workspace: string | undefined; pictures: Chosen[]; more: number; started?: () => void }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const here = useMemo(() => on ? needs.entries.filter((entry) => !entry.hidden && usable(entry)) : [], [on, needs.entries]);
  if (!on) return { folderRows: [], rows: () => [], layer: () => null };
  const start = (rows: readonly PickRow[], started?: () => void) => {
    const pictures = rows.filter(usable);
    setOpen({ workspace: needs.workspace, ...(started ? { started } : {}), more: Math.max(0, pictures.length - MOST_PICTURES), pictures: pictures.slice(0, MOST_PICTURES).map(({ path, size }) => ({ path, size, name: leafName(path) })) });
  };
  const one = async (path: string) => {
    const size = needs.entries.find((entry) => entry.path === path)?.size;
    // A search result or a file opened from another folder: its size is asked for.
    try { start([{ path, kind: "file", size: size ?? (await mini.fs.stat(`\${workspace}/${path}`)).size }]); }
    catch { mini.ui.toastError("Files could not open this picture."); }
  };
  return {
    folderRows: here.length > 1 ? [{ key: "send-ready", label: "Get pictures ready to send…", icon: "shield", onSelect: () => start(here) }] : [],
    rows: (path, kind = "file") => canBeReady({ path, kind }) ? [{ key: "send-ready", label: "Get ready to send…", icon: "shield", onSelect: () => void one(path) }] : [],
    picked: { some: (rows) => rows.some(usable), open: start },
    layer: (jobs) => mine && <ReadySheet key={mine.pictures.map(({ path }) => path).join("\n")} pictures={mine.pictures} more={mine.more} onClose={() => setOpen(undefined)} onMake={(items) => {
      if (!needs.available() || jobs.running) return "Files is busy with another change. Try again in a moment.";
      setOpen(undefined);
      mine.started?.();
      jobs.start({
        owner: READY_KEY, kind: "copy", total: items.length,
        run: (watch) => runReady(items, besideAll(items.map(({ path }) => path)), steps, disk, watch).then(noteJob("ready")),
        back: (job, watch) => undoMade(job, steps, disk, watch),
        show: ({ ready, made }) => { if (ready?.show) needs.show(ready.show, made?.length ? "dir" : "file"); },
      });
      return undefined;
    }} />,
  };
}
