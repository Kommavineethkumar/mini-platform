// Read later: the saved copies of pages, in storage. One key per row (`browser.readLater.copy.<row id>`), on this device, in the
// workspace the list belongs to. The list (../readLater.ts) decides who has a copy; this file only puts the words there, hands
// them back and takes them away. A copy taken away is held in memory for a while, so Undo brings the page back readable.
import { LATER_COPY_PREFIX, laterCopyKey, readLaterCopy, type LaterCopy } from "./core/laterCopy";
import type { LaterList } from "./core/readLater";
import { mini } from "./mini";

/** Copies held for Undo, newest last: the Undo stands until the next change, so a few are plenty. */
const HELD_MAX = 12;
const held = new Map<string, unknown>();
const heldKey = (ws: string | undefined, id: string) => `${ws ?? ""}\u0000${id}`;

export async function loadLaterCopy(id: string): Promise<LaterCopy | null> {
  return readLaterCopy(await mini.kv.get<unknown>(laterCopyKey(id), mini.context?.workspace));
}
export async function writeLaterCopy(id: string, copy: LaterCopy, ws: string | undefined): Promise<void> {
  await mini.kv.set(laterCopyKey(id), copy, ws);
  held.delete(heldKey(ws, id)); // a fresh copy is never written over by one held for Undo
}
export const deleteLaterCopy = (id: string, ws: string | undefined): Promise<void> => mini.kv.delete(laterCopyKey(id), ws);

const withCopy = (s: LaterList) => new Set(s.items.filter((x) => x.copyAt).map((x) => x.id));

/** After the list changed: the copy goes with its row, and comes back with it when the change was an Undo. */
export async function followLaterCopies(before: LaterList, after: LaterList, ws: string | undefined): Promise<void> {
  const was = withCopy(before), now = withCopy(after);
  for (const id of was) {
    if (now.has(id)) continue;
    const raw = await mini.kv.get<unknown>(laterCopyKey(id), ws);
    if (raw) {
      held.set(heldKey(ws, id), raw);
      for (const old of held.keys()) { if (held.size <= HELD_MAX) break; held.delete(old); }
    }
    await deleteLaterCopy(id, ws);
  }
  for (const id of now) {
    const key = heldKey(ws, id), raw = was.has(id) ? undefined : held.get(key);
    if (!raw) continue;
    await mini.kv.set(laterCopyKey(id), raw, ws);
    held.delete(key);
  }
}

/** Take away copies whose row is gone (Mini was closed between the two writes). The keys are read before the list, so a new row is never missed. */
export async function sweepLaterCopies(list: () => Promise<LaterList | undefined>, ws: string | undefined): Promise<void> {
  const keys = await mini.kv.list(LATER_COPY_PREFIX, ws);
  if (!keys.length) return;
  const s = await list();
  if (!s) return;
  const ids = new Set(s.items.map((x) => x.id));
  for (const key of keys) {
    const id = key.slice(LATER_COPY_PREFIX.length);
    if (!ids.has(id)) await deleteLaterCopy(id, ws);
  }
}
