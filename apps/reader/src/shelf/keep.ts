// Which PDFs keep their page however many others are opened: the ones of the library, which are all that were opened (library/useLibrary.ts),
// and (Labs: Projects) the ones of the projects the person has been in. The
// library lets go of its oldest records (core.ts MAX_RECENT); the worker's trimming leaves these alone. The Reader hears only the ids of
// the project in front, so the set is noted here: when its shelf shows, and when a PDF is read inside it. Newest first and only paths,
// in the Reader's own storage. Past MAX_KEPT the worker lets the oldest go with its next save, in the same step as their records,
// so none is left behind. Taking a PDF off Continue reading takes it out of here too, with its page: that is the person's word.
import { useEffect } from "preact/hooks";
import { mini } from "@mini/sdk";
import { docKey, KEPT_KEY, type DocRecord } from "../core";
import { recordFor } from "./model";

export type KeepKv = Pick<typeof mini.kv, "get" | "set"> & Partial<Pick<typeof mini.kv, "compareExchange">>;
export function storage(): KeepKv | undefined {
  try { return mini.kv; } catch { return undefined; }
}

/** `paths` in front of what is kept, each once. */
export const keptWith = (raw: unknown, paths: readonly string[]): string[] =>
  [...new Set([...paths, ...(Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [])])];

/** Note them. Nothing is written when they are in front already. */
export async function keepPages(kv: KeepKv, workspace: string, paths: readonly string[]): Promise<void> {
  if (!paths.length) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    const raw = await kv.get<unknown>(KEPT_KEY, workspace), next = keptWith(raw, paths);
    if (Array.isArray(raw) && raw.length === next.length && next.every((p, i) => p === raw[i])) return;
    const swapped = await kv.compareExchange?.(KEPT_KEY, raw, next, workspace);
    if (swapped) return;
    if (swapped === undefined) { await kv.set(KEPT_KEY, next, workspace); return; } // a host from before swaps
  }
}

/** Keep the pages of `paths` from now on. A note that is not taken is made again the next time they show. */
export function useKeepPages(paths: readonly string[], workspace: string | undefined): void {
  const said = paths.join("\n");
  useEffect(() => {
    const kv = storage();
    if (said && kv && workspace) void keepPages(kv, workspace, said.split("\n")).catch(() => {});
  }, [said, workspace]);
}

/** What is remembered of a PDF that is out of the recents; undefined when nothing is. Throws when storage does not answer. */
export async function keptRecord(path: string, workspace: string | undefined): Promise<DocRecord | undefined> {
  const kv = workspace ? storage() : undefined;
  if (!kv) return undefined;
  const raw = await kv.get<{ rotation?: DocRecord["rotation"] }>(docKey(path), workspace), record = recordFor(path, raw);
  return record ? { ...record, ...(raw?.rotation === undefined ? {} : { rotation: raw.rotation }) } : undefined;
}
