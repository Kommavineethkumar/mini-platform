// Join and split PDFs (Labs, `labsPdfPages`): "Arrange pages…" in a PDF's More menu, "Join into one PDF…" while several PDFs or
// pictures are picked, and the sheet both open. With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { PickRow } from "../pick/usePicks";
import { pathSafety } from "../policy";
import type { Built, BuildWatch } from "./build";
import { canJoin, isPdfFile, linksWords, pagesWord } from "./model";
import type { SaveAsk, Saved } from "./PagesSheet";

export const PDF_PAGES_KEY = "labsPdfPages";
const Sheet = lazyPanel(() => import("./PagesSheet").then((m) => m.PagesSheet));

export interface PdfPagesNeeds {
  workspace: string | undefined;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>, onError: (words: string) => void) => Promise<void>;
  /** The new PDF is in the folder: Files shows it and holds the one Undo. No words: the sheet, still open, says it itself. */
  made: (path: string, words?: string) => void;
  undo: () => void;
}
export interface PdfPages {
  /** For a PDF's own menus. */
  rows: (path: string) => MoreRow[];
  /** For the picked items, while there are two or more that can be joined and a PDF among them, or pictures that nothing else offers to join. */
  fromPicks: (rows: readonly PickRow[], photosElsewhere: boolean) => (() => void) | undefined;
  layer: ComponentChildren;
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function usePdfPages(needs: PdfPagesNeeds): PdfPages {
  const on = useLabSwitch(PDF_PAGES_KEY), now = useRef(needs);
  now.current = needs;
  const [open, setOpen] = useState<{ paths: string[]; left: string[]; workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: () => [], fromPicks: () => undefined, layer: null };

  const save = async (ask: SaveAsk, watch: BuildWatch): Promise<Saved> => {
    if (!now.current.available()) throw new Error("Files is busy with another change. Try again in a moment.");
    let out: Saved | undefined, why: unknown;
    await now.current.run(async (current) => {
      const [{ buildPdf }, { lib }, { writeNew }] = await Promise.all([import("./build"), import("./pdf"), import("./disk")]);
      const go = () => current() && watch.go();
      try {
        const title = ask.name.replace(/\.pdf$/i, ""), built: Built = await buildPdf(await lib(), ask.parts, title, { go, progress: (share) => watch.progress(share * .5) });
        const path = await writeNew(ask.folder, ask.name, built.bytes, { go, progress: (share) => watch.progress(.5 + share * .5) });
        out = { path, links: built.links };
        if (!current()) return;
        if (!ask.stay) setOpen(undefined);
        now.current.made(path, ask.stay ? undefined : `Saved ${leaf(path)}, ${pagesWord(built.pages)}.${linksWords(built.links)}`);
      } catch (error) { why = error; }
    }, (words) => { why = new Error(words); });
    if (!out) throw why ?? new Error("Try again in a moment.");
    return out;
  };
  const show = (paths: readonly string[], left: readonly string[] = []) => { if (now.current.available()) setOpen({ paths: [...paths], left: [...left], workspace: needs.workspace }); };
  return {
    rows: (path) => isPdfFile(path) && !pathSafety(path).blocked ? [{ key: "pdf-pages", label: "Arrange pages…", icon: "columns", onSelect: () => show([path]) }] : [],
    fromPicks: (rows, photosElsewhere) => {
      const files = rows.filter((row) => row.kind !== "dir" && canJoin(row.path) && !row.blocked).map((row) => row.path);
      return files.length > 1 && (files.some(isPdfFile) || !photosElsewhere) ? () => show(files, rows.filter((row) => !files.includes(row.path)).map((row) => leaf(row.path))) : undefined;
    },
    layer: mine && <Sheet key={mine.paths.join("\n")} paths={mine.paths} left={mine.left} onSave={save} onUndo={needs.undo} onClose={() => setOpen(undefined)} />,
  };
}
