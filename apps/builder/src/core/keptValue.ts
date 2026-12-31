// One value in Builder's storage that two windows, or a window and the Agent, change at once.
import type { KvLike } from "./persist";

export const cannotRead = (what: string) => Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Builder, or a backup, may bring it back.`), { code: "conflict" });

/**
 * Changes what is stored under `key` on top of what is stored at that moment: when somebody else wrote it in between, `change` is asked
 * again with theirs. `raw` is undefined when nothing is kept. Rejects, with nothing written, when it cannot be read or `change` throws.
 */
export async function changeKept(kv: KvLike, key: string, change: (raw: unknown) => unknown): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const raw = (await kv.get(key)) ?? undefined, next = change(raw);
    const swapped = await kv.compareExchange?.(key, raw, next);
    if (swapped === undefined) { await kv.set(key, next); return; } // a host without it
    if (swapped) return;
  }
  throw Object.assign(new Error("Another window of Builder kept changing this. Try again."), { code: "conflict" });
}

/** The rows of a kept list, for a change. A list that cannot be read is not written over. */
export function rowsOf(raw: unknown, what: string): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw cannotRead(what);
  return raw.filter((row) => row !== null);
}
export const idOf = (row: unknown): unknown => (row as { id?: unknown } | null)?.id;
