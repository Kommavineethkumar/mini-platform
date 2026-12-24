// Make a PDF smaller (Labs, `labsSmallPdf`): the ways in (a PDF's own menu, and picked PDFs) and the sheet they open, whose code
// is fetched with it. With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { undoJob } from "../pick/job";
import { steps, type Jobs } from "../pick/useJobs";
import { leafName, type PickRow } from "../pick/usePicks";
import { isPdf } from "../pdfpages/deck";
import { MOST_PDFS } from "./plan";
import type { Chosen } from "./useSmaller";

const SmallerSheet = lazyPanel(() => import("./SmallerSheet").then((m) => m.SmallerSheet));

export const SMALLPDF_KEY = "labsSmallPdf";
const ROW = "Make it smaller…";

export interface SmallPdfNeeds {
  /** The open folder's own rows. */
  entries: readonly { path: string; size: number }[];
  workspace: string | undefined;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  show: (path: string, kind: "dir" | "file") => void;
}
export interface SmallPdf {
  rows: (path: string, kind?: string) => MoreRow[];
  /** For the picked items, while there is a PDF among them. */
  fromPicks?: (rows: readonly PickRow[], started: () => void) => { label: string; open: () => void } | undefined;
  /** The one job over files that Files runs at a time is made later than this, so it is handed in here. */
  layer: (jobs: Jobs) => ComponentChildren;
}
const usable = (row: { path: string; kind: string; blocked?: boolean }) => isPdf({ ...row, name: leafName(row.path) });

export function useSmallPdf(needs: SmallPdfNeeds): SmallPdf {
  const on = useLabSwitch(SMALLPDF_KEY);
  const [open, setOpen] = useState<{ workspace: string | undefined; pdfs: Chosen[]; more: number; started?: () => void }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: () => [], layer: () => null };
  const start = (all: readonly { path: string; size: number }[], started?: () => void) => setOpen({ workspace: needs.workspace, ...(started ? { started } : {}), more: Math.max(0, all.length - MOST_PDFS), pdfs: all.slice(0, MOST_PDFS).map(({ path, size }) => ({ path, size, name: leafName(path) })) });
  // A search result or a file opened from another folder has no size here: it is asked for.
  const one = async (path: string) => {
    try { start([{ path, size: needs.entries.find((entry) => entry.path === path)?.size ?? (await mini.fs.stat(`\${workspace}/${path}`)).size }]); }
    catch { mini.ui.toastError("Files could not open this PDF."); }
  };
  return {
    rows: (path, kind = "file") => usable({ path, kind }) ? [{ key: "smaller-pdf", label: ROW, icon: "sliders", onSelect: () => void one(path) }] : [],
    fromPicks: (rows, started) => { const pdfs = rows.filter(usable); return pdfs.length ? { label: pdfs.length === 1 ? ROW : "Make PDFs smaller…", open: () => start(pdfs, started) } : undefined; },
    layer: (jobs) => mine && <SmallerSheet key={mine.pdfs.map(({ path }) => path).join("\n")} pdfs={mine.pdfs} more={mine.more} onClose={() => setOpen(undefined)} onMake={(total, run) => {
      if (!needs.available() || jobs.running) return "Files is busy with another change. Try again in a moment.";
      setOpen(undefined);
      mine.started?.();
      jobs.start({ owner: SMALLPDF_KEY, kind: "copy", doing: "Saving", total, run, back: (job, watch) => undoJob(job, steps, watch), show: ({ ready }) => { if (ready?.show !== undefined) needs.show(ready.show, /\.pdf$/i.test(ready.show) ? "file" : "dir"); } });
      return undefined;
    }} />,
  };
}
