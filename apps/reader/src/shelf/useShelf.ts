// What the reading shelf shows, read from the Reader's own storage: the records of the project's PDFs and whether the person likes
// a list better. Read here in the view, as pins and excerpts are, and not through an action: so there is nothing another app or
// the Agent could call to hear what is read.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { activeContext } from "../api";
import { docKey, type DocRecord } from "../core";
import { storage, useKeepPages, type KeepKv } from "./keep";
import { booksOf, recordFor, shelfPaths, type Book } from "./model";
import { useMarks } from "./useMarks";
import type { PdfExcerpts } from "../study/library";

/** Kept on this device, for each workspace, as the rest of the Reader's storage is. */
export const SHELF_VIEW_KEY = "reader:shelf:view";

interface Read { records: Map<string, DocRecord>; list: boolean; /** Storage answered: a PDF without a record has none. */ sure: boolean }

/** What is remembered of each of `paths`, or null when storage does not answer. */
export async function readRecords(kv: KeepKv, paths: readonly string[], workspace: string | undefined): Promise<Map<string, DocRecord> | null> {
  const stored = await Promise.all(paths.map((p) => kv.get(docKey(p), workspace))).catch(() => null);
  return stored && new Map(stored.flatMap((raw, i) => { const r = recordFor(paths[i] ?? "", raw); return r ? [[r.path, r] as const] : []; }));
}

async function readShelf(kv: KeepKv | undefined, paths: readonly string[], workspace: string | undefined): Promise<Read> {
  if (!kv) return { records: new Map(), list: false, sure: false };
  // The SDK sends reads asked for together as one.
  const liked = kv.get(SHELF_VIEW_KEY, workspace).then((v) => v === "list", () => false);
  const records = await readRecords(kv, paths, workspace);
  return { records: records ?? new Map(), list: await liked, sure: !!records };
}

export interface ShelfState { books: Book[]; /** What is marked in them (Study), by path. */ marks: ReadonlyMap<string, PdfExcerpts>; list: boolean; sure: boolean; showList(on: boolean): void }

/** The shelf of the project with `ids`, or null until it is read. `recent` is what the start screen has: a newer record wins. */
export function useShelf(ids: ReadonlySet<string>, recent: readonly DocRecord[], study: boolean): ShelfState | null {
  const paths = useMemo(() => shelfPaths(ids), [ids]);
  const workspace = activeContext()?.workspace;
  const [read, setRead] = useState<Read | null>(null);
  const chosen = useRef<boolean | null>(null);
  // Read again when a PDF joins the project and when the recents changed: one was just read, or taken off the list.
  const at = JSON.stringify([workspace, paths, recent.map((d) => [d.path, d.updatedAt])]);
  // From here on these keep their page, whatever else is opened.
  useKeepPages(paths, workspace);
  const marks = useMarks(study, paths, workspace, at);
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
    books, marks, list: read.list, sure: read.sure,
    showList(on) {
      chosen.current = on;
      setRead((r) => r && { ...r, list: on });
      // Not kept is no trouble: it holds until the screen is left.
      void storage()?.set(SHELF_VIEW_KEY, on ? "list" : "shelf", workspace).catch(() => {});
    },
  };
}
