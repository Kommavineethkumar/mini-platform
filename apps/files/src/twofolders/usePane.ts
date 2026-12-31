// One of the two folders: its listing, its order, its picks and the row the keys are on. It follows its folder on disk by itself.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { sortListing, type FileEntry, type Order } from "../core";
import { followFolder } from "../followFolder";
import { usePicks, type Picks } from "../pick/usePicks";
import { normalizePath, parentPath } from "../policy";
import type { Side } from "./model";

export interface PaneData {
  side: Side;
  path: string;
  order: Order;
  rows: FileEntry[];
  /** `loading`: nothing to show yet. A quiet read keeps what is there. */
  loading: boolean;
  failed: string;
  picks: Picks;
  cursor: string | null;
  setCursor(path: string | null): void;
  go(path: string, order?: Order, from?: string): void;
  /** Out to the folder this one is in, with this folder's row under the keys. */
  up(): void;
  sort(order: Order): void;
  read(): void;
  /** What a key or a button acts on: the picked rows, else the row the keys are on. */
  chosen(): FileEntry[];
}

export function usePane(side: Side, on: boolean, workspace: string | undefined, refuse: (words: string) => void, changed: () => void): PaneData {
  const [at, setAt] = useState<{ path: string; order: Order }>({ path: "", order: { by: "name", back: false } });
  const [listing, setListing] = useState<{ path: string; workspace: string | undefined; entries: FileEntry[] }>();
  const [failed, setFailed] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const request = useRef(0), busy = useRef(false), told = useRef(changed);
  told.current = changed;
  const { path } = at;

  const load = useCallback(async () => {
    const mine = ++request.current;
    busy.current = true;
    try {
      const out = await api.list(path, true);
      if (mine !== request.current) return;
      if (out?.path !== path || !Array.isArray(out.entries)) throw new Error("Files could not read this folder.");
      setListing({ path, workspace, entries: out.entries }); setFailed("");
    } catch (error) { if (mine === request.current) { setListing(undefined); setFailed(explain(error)); } }
    finally { if (mine === request.current) busy.current = false; }
  }, [path, workspace]);
  useEffect(() => {
    if (!on) return;
    void load();
    const stop = followFolder(path, { watch: (at, heard) => mini.fs.watch(at, heard), missed: (cb) => mini.onResync?.(cb), refresh: () => { void load(); told.current(); }, listing: () => busy.current });
    return () => { stop(); request.current++; busy.current = false; };
  }, [on, path, load]);

  const here = listing?.path === path && listing.workspace === workspace ? listing.entries : undefined;
  const rows = useMemo(() => here ? sortListing([...here], at.order.by, at.order.back) : [], [here, at.order]);
  const picks = usePicks(on, `${side}:${workspace ?? ""}:${path}`, rows, refuse);
  // The row that had the keys is gone: the one that took its place has them.
  const place = useRef(0), index = rows.findIndex((row) => row.path === cursor);
  if (index >= 0) place.current = index;
  const shown = index >= 0 ? cursor : rows[Math.min(place.current, rows.length - 1)]?.path ?? null;

  const go = (next: string, order?: Order, from?: string) => {
    let to = "";
    try { to = normalizePath(next); } catch { /* the workspace folder */ }
    if (to !== path) { place.current = 0; setFailed(""); }
    setCursor(from ?? null);
    setAt((was) => ({ path: to, order: order ?? was.order }));
  };
  return {
    side, path, order: at.order, rows, loading: on && !here && !failed, failed, picks, cursor: shown,
    setCursor, go,
    up: () => { if (path) go(parentPath(path), undefined, path); },
    sort: (order) => setAt((was) => ({ ...was, order })),
    read: () => void load(),
    chosen: () => {
      const row = rows.find((r) => r.path === shown);
      return picks.picked.length ? rows.filter((r) => picks.has(r.path)) : row && !row.blocked ? [row] : [];
    },
  };
}
