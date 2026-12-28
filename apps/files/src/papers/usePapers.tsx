// Photos of papers to a PDF (Labs, `labsPapers`): the ways in (picked photos, one photo's menu, a folder that holds photos of
// papers) and the sheet they open. With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { addFiles } from "../add/addFiles";
import { addSteps } from "../add/useAddFiles";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { parentPath } from "../policy";
import { noteMade } from "../story/note";
import { PapersSheet } from "../later";
import type { Start } from "./PapersSheet";
import { inOrder, isPhoto, likelyPapers, MAX_PAGES, takenWith, type Item } from "./plan";

export const PAPERS_KEY = "labsPapers";
const LABEL = "Make a PDF from photos…";

export interface PapersNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own rows. */
  entries: readonly Item[];
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>, onError: (message: string) => void) => Promise<void>;
  /** The PDF is in the folder: Files shows it, and holds the one Undo. */
  made: (path: string) => void;
  undo: () => void;
  openPdf: (path: string) => void;
}

export interface Papers {
  /** The folder's More, only where it holds photos likely to be of papers. */
  rows: MoreRow[];
  /** A photo's own More. */
  fileRows: (path: string) => MoreRow[];
  /** For the picked items, while there is a photo among them. */
  fromPicks?: (items: readonly Omit<Item, "name">[]) => (() => void) | undefined;
  layer: ComponentChildren;
}

export function usePapers(needs: PapersNeeds): Papers {
  const on = useLabSwitch(PAPERS_KEY);
  const [open, setOpen] = useState<Start & { workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const likely = useMemo(() => on ? likelyPapers(needs.entries) : [], [on, needs.entries]);
  if (!on) return { rows: [], fileRows: () => [], layer: null };
  const show = (start: Start) => setOpen({ ...start, workspace: needs.workspace });
  const row = (onSelect: () => void): MoreRow => ({ key: "papers", label: LABEL, icon: "doc", onSelect });

  const save = async (folder: string, name: string, pdf: Uint8Array, photos: readonly string[]): Promise<string> => {
    if (!needs.available()) throw new Error("Files is busy with another change. Try again in a moment.");
    let path = "", why = "Files could not save the PDF. Try again.";
    await needs.run(async (current) => {
      const bytes = async () => pdf.slice().buffer as ArrayBuffer;
      const { added, failed } = await addFiles([{ name, size: pdf.length, bytes }], folder, addSteps, current, () => {});
      if (failed[0]) why = failed[0].why;
      path = added[0]?.path ?? "";
    }, (message) => { why = message; });
    if (!path) throw new Error(why);
    void noteMade("photos", [{ path, of: photos }]);
    needs.made(path);
    return path;
  };

  return {
    // A folder is only a guess, so the sheet looks into each photo and leaves out what is no paper.
    rows: likely.length ? [row(() => show({ folder: needs.folder, pages: likely.slice(0, MAX_PAGES), out: likely.slice(MAX_PAGES), sift: true }))] : [],
    fileRows: (path) => {
      const name = path.slice(path.lastIndexOf("/") + 1), entry = needs.entries.find((e) => e.path === path), item = entry ?? { path, name, kind: "file", size: 0 };
      return isPhoto(item) ? [row(() => show({ folder: parentPath(path), pages: [item], out: entry ? takenWith(entry, needs.entries) : [] }))] : [];
    },
    fromPicks: (items) => {
      const named = items.map((item) => ({ ...item, name: item.path.slice(item.path.lastIndexOf("/") + 1) })), photos = inOrder(named.filter((item) => isPhoto(item))), [first] = photos;
      return first && (() => show({ folder: parentPath(first.path), pages: photos.slice(0, MAX_PAGES), out: photos.slice(MAX_PAGES), left: named.filter((item) => !isPhoto(item)) }));
    },
    layer: mine && <PapersSheet key={mine.pages.map((p) => p.path).join("\n")} start={mine} save={save} onClose={() => setOpen(undefined)}
      onUndo={() => { setOpen(undefined); needs.undo(); }} onOpen={(path) => { setOpen(undefined); needs.openPdf(path); }} />,
  };
}
