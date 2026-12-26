// Where topics are kept: one record in Articles' own storage on this device. No action, widget or agent reads it. A change is put on top
// of what is there now, since a second window of Articles may have changed it too.
import { mini } from "@mini/sdk";
import type { Store } from "../store";
import { fromFolders, NONE, readTopics, undone, type Topics } from "./model";

export const KEY = "view:topics";
type Kv = { get(k: string): Promise<unknown>; set(k: string, v: unknown): Promise<unknown>; compareExchange?(k: string, was: unknown, next: unknown): Promise<boolean | undefined> };
const kv = () => mini.kv as unknown as Kv;

/** The ones on screen stay when they cannot be read. */
export async function loadTopics(store: Store): Promise<void> {
  try {
    const topics = readTopics(await kv().get(KEY));
    if (JSON.stringify(topics) !== JSON.stringify(store.state.topics)) store.set({ topics });
  } catch { /* they are read again on the next visit */ }
}

async function swap(change: (t: Topics) => Topics): Promise<{ before: Topics; after: Topics }> {
  for (let i = 0; i < 8; i++) {
    const raw = await kv().get(KEY), before = readTopics(raw);
    if (raw !== undefined && raw !== null && before === NONE) throw new Error("Your topics could not be read, so nothing was changed. An update of Articles may bring them back.");
    const after = change(before);
    if (after === before) return { before, after };
    const next = { v: 1, ...after }, host = kv();
    const done = await host.compareExchange?.(KEY, raw ?? undefined, next);
    if (done === undefined) await host.set(KEY, next); // a host from before it could compare
    if (done !== false) return { before, after };
  }
  throw new Error("Articles was changing this in two places at once. Try again.");
}

/** Makes a change, says so with Undo, and answers whether it was made. */
export async function changeTopics(store: Store, change: (t: Topics) => Topics, said: (after: Topics) => { text: string; sub?: string }): Promise<boolean> {
  try {
    const { before, after } = await swap(change);
    store.set({ topics: after });
    if (after === before) return true;
    store.toast({ ...said(after), duration: 8000, actions: [{ label: "Undo", run: async () => {
      try { store.set({ topics: (await swap((now) => undone(now, before, after))).after }); } catch (e) { store.failed("Could not take it back.", e); }
    } }] });
    return true;
  } catch (e) { store.failed("Could not change your topics.", e); return false; }
}

/** Puts sites that were brought in into topics named like their folders. Answers how to take that back, or null when nothing was done. */
export async function folderTopics(store: Store, sites: readonly { id: string; folders: readonly string[] }[]): Promise<{ full: boolean; back: () => Promise<void> } | null> {
  let full = false;
  const { before, after } = await swap((t) => { const r = fromFolders(t, sites); full = r.full; return r.topics; });
  store.set({ topics: after });
  return after === before && !full ? null : { full, back: async () => { store.set({ topics: (await swap((now) => undone(now, before, after))).after }); } };
}
