// What the reading shelf shows, read from the Reader's own storage: the records of the project's PDFs and whether the person likes
// a list better. Read here in the view, as pins and excerpts are, and not through an action: so there is nothing another app or
// the Agent could call to hear what is read.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { activeContext } from "../api";
import { docKey, type DocRecord } from "../core";
import { booksOf, recordFor, shelfPaths, type Book } from "./model";

/** Kept on this device, for each workspace, as the rest of the Reader's storage is. */
export const SHELF_VIEW_KEY = "reader:shelf:view";

type Kv = Pick<typeof mini.kv, "get" | "set">;
function storage(): Kv | undefined {
  try { return mini.kv; } catch { return undefined; }
}

interface Read { records: Map<string, DocRecord>; list: boolean; /** Storage answered: a PDF without a record has none. */ sure: boolean }

async function readShelf(kv: Kv | undefined, paths: readonly string[], workspace: string | undefined): Promise<Read> {
  const records = new Map<string, DocRecord>();
  if (!kv) return { records, list: false, sure: false };
  // The SDK sends reads asked for together as one.
  const liked = kv.get(SHELF_VIEW_KEY, workspace).then((v) => v === "list", () => false);
  const stored = await Promise.all(paths.map((p) => kv.get(docKey(p), workspace))).catch(() => null);
  stored?.forEach((raw, i) => { const r = recordFor(paths[i] ?? "", raw); if (r) records.set(r.path, r); });
  return { records, list: await liked, sure: !!stored };
}

export interface ShelfState { books: Book[]; list: boolean; sure: boolean; showList(on: boolean): void }

/** The shelf of the project with `ids`, or null until it is read. `recent` is what the start screen has: a newer record wins. */
export function useShelf(ids: ReadonlySet<string>, recent: readonly DocRecord[]): ShelfState | null {
  const paths = useMemo(() => shelfPaths(ids), [ids]);
  const workspace = activeContext()?.workspace;
  const [read, setRead] = useState<Read | null>(null);
  const chosen = useRef<boolean | null>(null);
  // Read again when a PDF joins the project and when the recents changed: one was just read, or taken off the list.
  const at = JSON.stringify([workspace, paths, recent.map((d) => [d.path, d.updatedAt])]);
  useEffect(() => {
    let live = true;
    void readShelf(storage(), paths, workspace).then((r) => { if (live) setRead({ ...r, list: chosen.current ?? r.list }); });
    return () => { live = false; };
  }, [at]);
  const books = useMemo(() => {
    const records = new Map(read?.records);
    for (const d of recent) if (d.updatedAt >= (records.get(d.path)?.updatedAt ?? 0) || !records.has(d.path)) records.set(d.path, d);
    return booksOf(paths, records);
  }, [read, at]);
  if (!read) return null;
  return {
    books, list: read.list, sure: read.sure,
    showList(on) {
      chosen.current = on;
      setRead((r) => r && { ...r, list: on });
      // Not kept is no trouble: it holds until the screen is left.
      void storage()?.set(SHELF_VIEW_KEY, on ? "list" : "shelf", workspace).catch(() => {});
    },
  };
}
