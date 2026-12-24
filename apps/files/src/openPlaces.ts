// Open places: each Files view that shows a file or folder the person chose is one row in Mini's sidebar (@mini/sdk/openItems),
// so they go between several places as between tabs. A row's key is the file's path, or the folder's path with a "/" after it.
// At home (the workspace's top folder, with no file or only the one Files opened by itself) a view has no row, and may take a
// place whose row is pressed. This file owns the keys, the rows' words and the link to the sidebar; App.tsx does the navigation.
import { mini } from "@mini/sdk";
import { openItems, type OpenItem, type OpenItems, type OpenItemsHost } from "@mini/sdk/openItems";
import { useEffect, useRef } from "preact/hooks";
import { normalizePath, parentPath } from "./policy";

export const PLACE_PREFIX = "open:";

export interface Place { kind: "file" | "folder"; path: string }

/** The place a row stands for; null for what cannot be one (the top folder, a path outside the workspace). */
export function placeOfKey(key: string): Place | null {
  try {
    const path = normalizePath(key);
    return path ? { kind: key.endsWith("/") ? "folder" : "file", path } : null;
  } catch { return null; }
}

/** What another Files view is opened with to show the place. */
export function placeParams(key: string): Record<string, unknown> {
  const place = placeOfKey(key);
  return place ? { [place.kind === "file" ? "path" : "folder"]: place.path } : {};
}

/** The row for what a view shows: null at home, undefined while a folder is still being read (the row stays as it is). */
export function shownPlace(now: { file: string | null; folder: string; settled: boolean }): OpenItem | null | undefined {
  const path = now.file ?? now.folder;
  if (!now.file && !now.settled) return undefined;
  if (!path) return null;
  return { key: now.file ? path : `${path}/`, title: path.slice(path.lastIndexOf("/") + 1), subtitle: parentPath(path) || "Workspace" };
}

/** Is `path` still there? One listing of the folder it is in. When that cannot be read for another reason, yes: opening it says why. */
export async function stillThere(path: string, list: (folder: string, hidden: boolean) => Promise<{ entries: { path: string }[] }>): Promise<boolean> {
  try { return (await list(parentPath(path), true)).entries.some((e) => e.path === path); }
  catch (e) { return (e as { code?: unknown } | null)?.code !== "not_found"; }
}

export interface PlaceActs {
  open(key: string): Promise<boolean>;
  close(): boolean;
  create(): void;
  /** Unsaved edits are in this view, also ones left from another workspace, which have no row here. */
  holdsDraft(): boolean;
}

const sidebarApi = () => { try { return mini.sidebar; } catch { return undefined; } };
const workspaceNow = () => mini.context?.workspace;

/** The sidebar as openItems sees it here: a place this view leaves keeps its row when another view shows it too (`left`). */
export function sharedRows(sidebar: OpenItemsHost["sidebar"], instance: string | undefined, left: Set<string>, answer: (command: string, id: string) => unknown): OpenItemsHost["sidebar"] {
  const on = sidebar.on as (command: string, fn: (args: { id: string }) => unknown) => () => void;
  return {
    upsert: (rows) => sidebar.upsert(rows),
    list: () => sidebar.list(),
    async remove(ids) {
      if (!ids.some((id) => left.delete(id))) return sidebar.remove(ids);
      const theirs = new Set((await sidebar.list()).filter((r) => r.ownerInstance && r.ownerInstance !== instance).map((r) => r.id));
      const mine = ids.filter((id) => !theirs.has(id));
      return mine.length ? sidebar.remove(mine) : 0;
    },
    on: ((command: string, fn: (args: { id: string }) => unknown) => on(command, (args) => answer(command, args?.id ?? "") ?? fn(args))) as typeof sidebar.on,
  };
}

/** Keep this view's row in step with `item` and answer presses, closes and the plus. Quiet where there is no sidebar. */
export function useOpenPlaces(item: OpenItem | null | undefined, acts: PlaceActs): { shown(): string | null } {
  const latest = useRef(acts);
  latest.current = acts;
  const items = useRef<OpenItems>();
  const left = useRef(new Set<string>());
  const workspace = workspaceNow();
  useEffect(() => {
    const sidebar = sidebarApi();
    if (!sidebar) return;
    const instance = mini.view.instance;
    const start = () => {
      left.current.clear();
      const rows = sharedRows(sidebar, instance, left.current, (command, id) => {
        // A draft from another workspace has no row here, yet this view may not be taken for another place.
        if (items.current?.shown() || !latest.current.holdsDraft()) return undefined;
        if (command === "create") return { another: {} };
        return command === "activate" && id.startsWith(PLACE_PREFIX) ? { another: placeParams(id.slice(PLACE_PREFIX.length)) } : undefined;
      });
      items.current = openItems({ sidebar: rows, instance }, {
        prefix: PLACE_PREFIX,
        open: (key) => latest.current.open(key),
        params: placeParams,
        close: () => latest.current.close(),
        create: () => latest.current.create(),
        createParams: {},
      });
    };
    let at = workspaceNow();
    start();
    const offs = [
      // A row belongs to the workspace it was made in. Start again without a word: anything said now would land in the new one.
      mini.on("context", () => {
        if (at === workspaceNow()) return;
        at = workspaceNow();
        items.current?.stop();
        start();
      }),
      mini.on("lifecycle", ({ state }) => { if (state === "active") items.current?.again(); }),
    ];
    return () => { for (const off of offs) off(); items.current?.stop(); items.current = undefined; };
  }, []);
  const reading = item === undefined;
  useEffect(() => {
    if (item === undefined || workspace !== workspaceNow()) return;
    const before = items.current?.shown();
    if (before && before !== item?.key) left.current.add(PLACE_PREFIX + before);
    // Going from place to place in one view is the same row under a new name, as in a browser tab.
    items.current?.show(item, { instead: true });
  }, [item?.key, item?.title, item?.subtitle, reading, workspace]);
  return { shown: () => items.current?.shown() ?? null };
}
