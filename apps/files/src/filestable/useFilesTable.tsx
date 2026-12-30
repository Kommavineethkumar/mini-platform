// Make a table from these files (Labs, `labsFilesTable`): the rows that offer it (a folder's menu, and picked files) and the sheet they
// open, whose code is fetched with it. With the switch off neither exists and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { addFiles } from "../add/addFiles";
import { addSteps } from "../add/useAddFiles";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { tablesRow } from "../openInTables";
import { parentPath, WORKSPACE } from "../policy";
import { formOf, sortOut, type Item, type Sorted } from "./sources";

const TableSheet = lazyPanel(() => import("./TableSheet").then((m) => m.TableSheet));
export const FILESTABLE_KEY = "labsFilesTable";

export interface FilesTableNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own rows. */
  entries: readonly Item[];
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>, onError: (message: string) => void) => Promise<void>;
  /** The table is there: Files shows it, and holds the one Undo. */
  made: (path: string) => void;
  undo: () => void;
}
export interface FilesTable {
  /** The folder's More, where it holds at least two papers. */
  rows: MoreRow[];
  /** For the picked items, while there are at least two papers among them. */
  fromPicks?: (items: readonly Omit<Item, "name">[]) => (() => void) | undefined;
  layer: ComponentChildren;
}
/** Papers a folder has to hold before its menu offers this. */
const FEW = 2;
const isPaper = (item: Item) => item.kind === "file" && !item.hidden && !item.blocked && ["pdf", "office", "text"].includes(formOf(item.name) ?? "");
const named = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** The folder all of them are in. */
const common = (paths: readonly string[]) => paths.map(parentPath).reduce((a, b) => { const x = a.split("/"), y = b.split("/"), n = x.findIndex((part, i) => part !== y[i]); return x.slice(0, n < 0 ? x.length : n).join("/"); });

export function useFilesTable(needs: FilesTableNeeds): FilesTable {
  const on = useLabSwitch(FILESTABLE_KEY), { folder, workspace, entries } = needs;
  const [open, setOpen] = useState<{ workspace: string | undefined; folder: string; sorted: Sorted; picked: boolean }>();
  const mine = on && open && open.workspace === workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  // Off retires the open sheet even if an On event arrives before the next render.
  useEffect(() => mini.on("settings", (settings) => {
    if (!labSwitchOn(FILESTABLE_KEY, settings as Record<string, unknown>)) setOpen(undefined);
  }), []);
  const papers = useMemo(() => (on ? entries.filter(isPaper).length : 0), [on, entries]);
  if (!on) return { rows: [], layer: null };

  const save = async (into: string, name: string, table: Uint8Array): Promise<string> => {
    if (!needs.available()) throw new Error("Files is busy with another change. Try again in a moment.");
    let path = "", why = "Files could not save the table. Try again.";
    await needs.run(async (current) => {
      const { added, failed } = await addFiles([{ name, size: table.length, bytes: async () => table.slice().buffer as ArrayBuffer }], into, addSteps, current, () => {});
      if (failed[0]) why = failed[0].why;
      path = added[0]?.path ?? "";
    }, (message) => { why = message; });
    if (!path) throw new Error(why);
    needs.made(path);
    return path;
  };
  const pick = async (items: readonly Item[]) => {
    // Picked in a search or in the tree, a file does not always say when it changed, which is how it is known again.
    const full = await Promise.all(items.map(async (item) => { if (item.mtime !== undefined && item.size) return item; try { const now = await mini.fs.stat(`${WORKSPACE}/${item.path}`); return { ...item, size: now.size, mtime: now.mtime }; } catch { return item; } }));
    setOpen({ workspace, folder: common(items.map((i) => i.path)), sorted: sortOut(full, true), picked: true });
  };
  return {
    rows: papers >= FEW ? [{ key: "files-table", label: "Make a table from these files…", icon: "grid", onSelect: () => setOpen({ workspace, folder, sorted: sortOut(entries, false), picked: false }) }] : [],
    fromPicks: (items) => {
      const all = items.map((item) => ({ ...item, name: named(item.path), mtime: item.mtime ?? entries.find((e) => e.path === item.path)?.mtime })), good = all.filter((i) => i.kind === "file" && !i.blocked && formOf(i.name));
      return good.length >= FEW && good.some((i) => formOf(i.name) !== "picture") ? () => void pick(all) : undefined;
    },
    layer: mine && <TableSheet key={`${mine.folder}\n${mine.picked}`} host={{
      folder: mine.folder, sorted: mine.sorted, picked: mine.picked, workspace, close: () => setOpen(undefined), undo: needs.undo, save: (name, bytes) => save(mine.folder, name, bytes),
      openTable: (path) => { setOpen(undefined); tablesRow(path)[0]?.onSelect(); },
    }} />,
  };
}
