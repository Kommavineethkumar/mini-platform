// Arrange PDF pages (Labs, `labsPdfPages`): the ways in (a PDF's own menu, and picked PDFs and pictures) and the sheet they
// open, whose code is fetched with it. With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { Item } from "../papers/plan";
import { parentPath } from "../policy";
import type { Start } from "./ArrangeSheet";
import { canGoIn, isPdf } from "./deck";

const ArrangeSheet = lazyPanel(() => import("./ArrangeSheet").then((m) => m.ArrangeSheet));

export const PDFPAGES_KEY = "labsPdfPages";

export interface PdfPagesNeeds {
  workspace: string | undefined;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>, onError: (message: string) => void) => Promise<void>;
  /** The PDF, or the folder of PDFs, is there: Files shows it, and holds the one Undo. */
  made: (path: string, folder: boolean) => void;
  undo: () => void;
  open: (path: string, folder: boolean) => void;
}

export interface PdfPages {
  /** A PDF's own More. */
  fileRows: (path: string) => MoreRow[];
  /** Beside "Open in Reader", where a PDF is shown. */
  button: (path: string) => { label: string; icon: string; onClick: () => void; haspopup: "dialog" } | undefined;
  /** For the picked items, while there is a PDF among them. */
  fromPicks?: (items: readonly Omit<Item, "name">[]) => { label: string; open: () => void } | undefined;
  layer: ComponentChildren;
}
const named = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function usePdfPages(needs: PdfPagesNeeds): PdfPages {
  const on = useLabSwitch(PDFPAGES_KEY);
  const [open, setOpen] = useState<Start & { workspace: string | undefined; made?: boolean }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { fileRows: () => [], button: () => undefined, layer: null };
  const show = (items: readonly Item[], left: readonly string[] = []) => setOpen({ folder: parentPath(items[0]?.path ?? ""), items, left, workspace: needs.workspace });

  const run = async <T,>(work: (current: () => boolean) => Promise<T>): Promise<T> => {
    if (!needs.available()) throw new Error("Files is busy with another change. Try again in a moment.");
    let answer: { value: T } | undefined, failed: unknown;
    await needs.run(async (current) => { try { answer = { value: await work(current) }; } catch (e) { failed = e; } }, (message) => { failed = new Error(message); });
    if (!answer) throw failed ?? new Error("Files could not save it. Try again.");
    return answer.value;
  };

  return {
    fileRows: (path) => {
      const item: Item = { path, name: named(path), kind: "file", size: 0 };
      return isPdf(item) ? [{ key: "pdf-pages", label: "Arrange pages…", icon: "layers", onSelect: () => show([item]) }] : [];
    },
    button: (path) => { const item: Item = { path, name: named(path), kind: "file", size: 0 }; return isPdf(item) ? { label: "Arrange pages…", icon: "layers", haspopup: "dialog", onClick: () => show([item]) } : undefined; },
    fromPicks: (items) => {
      const all = items.map((item) => ({ ...item, name: named(item.path) })), good = all.filter((item) => canGoIn(item));
      if (!good.some((item) => isPdf(item))) return undefined;
      return { label: good.length === 1 ? "Arrange pages…" : "Put into one PDF…", open: () => show(good, all.filter((item) => !canGoIn(item)).map((item) => item.name)) };
    },
    layer: mine && <ArrangeSheet key={mine.items.map((p) => p.path).join("\n")} start={mine} run={run} onMade={needs.made} onClose={() => setOpen(undefined)}
      onUndo={() => { setOpen(undefined); needs.undo(); }} onOpen={(path) => { setOpen(undefined); needs.open(path, !/\.pdf$/i.test(path)); }} />,
  };
}
