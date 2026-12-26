// History (Labs, `labsHistory`): App hands this the folder on screen; it answers with the rows of the menus and the page that stands where
// the list of files stands. The worker notes what goes through its actions (record.ts). What this view writes to the disk itself, like a file
// added from this computer or a zip, is noted from here, once it is there.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { onOwn, tellOwn } from "../newhere/own";
import { WORKSPACE } from "../policy";
import { HISTORY_KEY, inTrash, MOST_ITEMS, MOST_ROWS, newId, readRow, ROWS, sortRows, under, type Item, type Row } from "./model";
import type { TakenBack } from "./takeBack";
import type { HistoryHost } from "./HistoryPage";

const Page = lazyPanel<{ host: HistoryHost }>(() => import("./HistoryPage").then((m) => m.HistoryPage));

export interface HistoryNeeds {
  folder: string; workspace: string | undefined; narrow: boolean; covered: boolean; selection: string | null;
  /** Another page has the place of the list. */
  taken: boolean;
  makeRoom: () => void;
  open: (path: string, kind: "file" | "dir") => void;
  show: (path: string) => void;
  openTrash: () => void;
  /** Its edits are not saved, so nothing is done to it. */
  holdsDraft: (path: string) => boolean;
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  /** These changed or came on disk, and these are gone. */
  changed: (back: readonly string[], gone: readonly string[]) => void;
}
export interface FilesHistory { on: boolean; rows: (path: string, kind: string) => MoreRow[]; folderRows: MoreRow[]; panel: ComponentChildren; leave: () => boolean }

const QUIET_MS = 900, RECENT_MS = 60_000;
export async function loadRows(workspace: string | undefined): Promise<Row[]> {
  const kv = mini.kv, all = kv.getPrefix ? (await kv.getPrefix(ROWS, MOST_ROWS + 200, workspace)).map(({ key, value }): [string, unknown] => [key, value])
    : await Promise.all((await kv.list(ROWS, workspace)).map(async (key): Promise<[string, unknown]> => [key, await kv.get(key, workspace)]));
  return sortRows(all.flatMap(([key, value]) => readRow(key, value) ?? []));
}

/** What this view made on the disk by itself: noted when it has been quiet for a moment, as one, unless the worker noted it already. */
function useOwnMade(on: boolean, workspace: string | undefined) {
  useEffect(() => {
    if (!on) return;
    const made = new Set<string>();
    let timer = 0;
    const note = async () => {
      const paths = [...made].filter((p, _n, all) => !all.some((q) => q !== p && under(p, q)));
      made.clear();
      if (!paths.length || workspace !== mini.context?.workspace) return;
      const now = Date.now(), known = (await loadRows(workspace)).filter((r) => now - (r.end ?? r.at) < RECENT_MS || now - (r.back?.at ?? 0) < RECENT_MS || r.items.some((i) => now - (i.back?.at ?? 0) < RECENT_MS)).flatMap((r) => r.items.flatMap((i) => [i.to, i.from, i.back?.path].filter((p): p is string => p !== undefined)));
      const items = (await Promise.all(paths.filter((p) => p && !inTrash(p) && !known.some((k) => under(p, k) || under(k, p))).slice(0, MOST_ITEMS).map(async (path): Promise<Item[]> => {
        const at = await mini.fs.stat(`${WORKSPACE}/${path}`).catch(() => undefined);
        if (!at || at.exists === false) return [];
        const dir = at.kind === "dir", names = dir ? (await api.list(path).catch(() => undefined))?.entries.map((e) => e.name).filter((n) => !n.startsWith(".")).sort().slice(0, 12) : undefined;
        return [{ to: path, kind: dir ? "dir" : "file", stamp: dir ? { names: names ?? [] } : { size: at.size ?? 0, ...(typeof at.mtime === "number" ? { mtime: at.mtime } : {}) }, undo: { action: "files.trash.v1", input: { path } } }];
      }))).flat();
      if (!items.length || workspace !== mini.context?.workspace) return;
      const id = newId(now);
      await mini.kv.set(ROWS + id, { id, at: now, kind: "made", how: "added", by: "", items } satisfies Row, workspace);
    };
    const off = onOwn((own) => {
      if (own.did === "wrote") made.add(own.path);
      else if (own.did === "gone") made.delete(own.path);
      else if (made.delete(own.from)) made.add(own.to);
      window.clearTimeout(timer);
      if (made.size) timer = window.setTimeout(() => void note().catch(() => {}), QUIET_MS);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [on, workspace]);
}

export function useHistory(needs: HistoryNeeds): FilesHistory {
  const on = useLabSwitch(HISTORY_KEY), { workspace, folder, taken } = needs, now = useRef(needs);
  now.current = needs;
  useOwnMade(on, workspace);
  const [shown, setShown] = useState<{ at: string; of?: string; dir?: boolean }>(), [kept, setKept] = useState<{ workspace: string | undefined; rows: Row[]; failed?: true }>();
  const here = JSON.stringify([workspace, folder]), open = on && !taken && shown?.at === here;
  useEffect(() => { if (shown && (shown.at !== here || taken || !on)) setShown(undefined); }, [here, shown, taken, on]);

  // Read only while the page is open, and again when anything is noted.
  const turn = useRef(0);
  const read = async () => {
    const mine = ++turn.current, at = mini.context?.workspace;
    try { const rows = await loadRows(at); if (mine === turn.current) setKept({ workspace: at, rows }); }
    catch { if (mine === turn.current) setKept((k) => k?.workspace === at ? k : { workspace: at, rows: [], failed: true }); }
  };
  useEffect(() => {
    if (!open) return;
    void read();
    let timer = 0;
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (typeof key !== "string" || !key.startsWith(ROWS) || (of && of !== mini.context?.workspace)) return;
      window.clearTimeout(timer); timer = window.setTimeout(() => void read(), 120);
    });
    return () => { off(); window.clearTimeout(timer); turn.current++; };
  }, [open, workspace]);

  const isOpen = useRef(false);
  isOpen.current = open;
  const [leave] = useState(() => () => { if (isOpen.current) setShown(undefined); return isOpen.current; });
  if (!on) return { on, rows: () => [], folderRows: [], panel: null, leave };

  /** Asks the worker to take it back, and has the view follow. Answers what came of it, or nothing when it did not get that far. */
  const back = async (row: Row, items?: number[]): Promise<TakenBack | string> => {
    if (!now.current.available()) return "Files is still busy with another change. Try again in a moment.";
    const about = (items ? items.flatMap((n) => row.items[n] ?? []) : row.items).filter((i) => !i.back), edited = about.flatMap((i) => [i.to, i.from]).find((p) => p !== undefined && now.current.holdsDraft(p));
    if (edited) return `Save or discard your edits to ${edited} first.`;
    let out: TakenBack | undefined, failed: unknown;
    await now.current.run(async (current) => {
      try { out = await api.historyBack(row.id, items); } catch (error) { failed = error; return; }
      if (!out || !current()) return;
      for (const { from, to } of out.moved) { if (to === undefined) tellOwn({ did: "gone", path: from }); else if (from === to) tellOwn({ did: "wrote", path: to }); else tellOwn({ did: "moved", from, to }); }
      if (out.moved.length) now.current.changed(out.moved.flatMap((m) => m.to ?? []), out.moved.flatMap((m) => m.to === m.from ? [] : [m.from]));
    });
    await read();
    if (failed) return failed instanceof Error && failed.message ? failed.message : "It could not be taken back.";
    return out ?? "Files is still busy with another change. Try again in a moment.";
  };
  const forget = async (ids: readonly string[]) => {
    try { for (const id of ids) await mini.kv.delete(ROWS + id, workspace); } catch { mini.ui.toastError("Files could not clear all of it. Try again."); }
    await read();
  };
  const close = () => { setShown(undefined); setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0); };
  const host: HistoryHost | undefined = open ? {
    rows: kept?.workspace === workspace ? kept?.rows : undefined, failed: kept?.workspace === workspace && !!kept?.failed, of: shown?.of, ofDir: !!shown?.dir, narrow: needs.narrow, covered: needs.covered, selection: needs.selection,
    only: (of, dir) => setShown({ at: here, ...(of === undefined ? {} : { of, dir }) }), again: () => void read(), back, forget, close, openTrash: () => now.current.openTrash(),
    open: (path, kind) => { if (kind === "dir") setShown(undefined); now.current.open(path, kind); }, show: (path) => { setShown(undefined); now.current.show(path); },
  } : undefined;
  const start = (of?: string, dir?: boolean) => { needs.makeRoom(); setShown({ at: here, ...(of ? { of, dir } : {}) }); };
  return {
    on, leave,
    rows: (path, kind) => path && !inTrash(path) ? [{ key: "history", label: "History…", icon: "history", onSelect: () => start(path, kind === "dir") }] : [],
    folderRows: [{ key: "history-all", label: "History", icon: "history", onSelect: () => start() }],
    panel: host ? <Page key={`${workspace}`} host={host} /> : null,
  };
}
