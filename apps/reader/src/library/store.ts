// Where the library is kept: the Reader's own storage on this device, one record a workspace. The pages reached are the records the
// Reader has always kept (core.ts); a PDF of the library keeps its record however many others are opened (shelf/keep.ts).
import { mini } from "@mini/sdk";
import { docKey, KEPT_KEY, RECENT_KEY, type DocRecord } from "../core";
import type { PlacesKv } from "../place";
import { storage } from "../shelf/keep";
import { recordFor } from "../shelf/model";
import { libraryKey, readLibrary, SORTS, swapped, type Library, type Sort } from "./model";

export type Kv = typeof mini.kv;
export const kvNow = (): Kv | undefined => storage() as Kv | undefined;
export const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

export const loadLibrary = async (kv: Kv, workspace: string): Promise<Library> => readLibrary(await kv.get(libraryKey(workspace), workspace));
export const changeLibrary = (kv: Kv, workspace: string, change: (l: Library) => Library): Promise<Library> => swapped(kv as PlacesKv, libraryKey(workspace), workspace, readLibrary, change);

/** Many keys at once where the host can, 500 at a time. */
export async function getAll(kv: Kv, keys: readonly string[], workspace: string): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (kv.getMany) {
    try {
      for (let i = 0; i < keys.length; i += 500) for (const [k, v] of Object.entries(await kv.getMany(keys.slice(i, i + 500), workspace))) out.set(k, v);
      return out;
    } catch (e) { if (!/operation|unknown capability/i.test(String((e as Error)?.message))) throw e; }
  }
  await Promise.all(keys.map(async (k) => { const v = await kv.get(k, workspace); if (v !== undefined && v !== null) out.set(k, v); }));
  return out;
}

const paths = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : []);
/** Every PDF with a page kept: the recent ones, and the ones that stay. */
export async function loadRecords(kv: Kv, workspace: string): Promise<DocRecord[]> {
  const [recent, kept] = await Promise.all([kv.get(RECENT_KEY, workspace), kv.get(KEPT_KEY, workspace)]);
  const all = [...new Set([...paths(recent), ...paths(kept)])], got = await getAll(kv, all.map(docKey), workspace);
  return all.flatMap((p) => { const raw = got.get(docKey(p)), r = recordFor(p, raw), rotation = (raw as DocRecord | undefined)?.rotation; return r ? [{ ...r, ...(rotation === undefined ? {} : { rotation }) }] : []; });
}

/** How the start screen was left: with the library in it or without, as covers or a list, in which order. */
export interface LibraryView { open: boolean; list: boolean; sort: Sort }
export const VIEW_KEY = "mini.reader.library.view.v1";
export const readView = (raw: unknown): LibraryView => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LibraryView>;
  return { open: r.open === true, list: r.list === true, sort: SORTS.some((s) => s.value === r.sort) ? (r.sort as Sort) : "read" };
};
