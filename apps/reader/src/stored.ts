// What the person made is never written over when it could not be read: cut short, or written by a newer Reader. Reading leaves out what
// it does not know; a change asks here first. Pure.

/** Thrown when nothing of what is stored can be read. Said to the person as it is. */
export const UNREAD = "What was kept here could not be read. Nothing was changed, and it is still there. An update of Reader, or a backup, may bring it back.";
/** Refused in words the person is to read: there is no room for more, or what is stored could not be read. */
export class Said extends Error {}
export const isUnread = (e: unknown): boolean => e instanceof Error && e.message === UNREAD;

/** Throws when something is stored and it is not a `{ v: 1 }`: a newer Reader's, or cut short. */
export function mustRead(stored: unknown): void {
  if (stored !== undefined && stored !== null && (typeof stored !== "object" || (stored as { v?: unknown }).v !== 1)) throw new Said(UNREAD);
}

/**
 * The rows of a stored `{ v: 1, [list]: rows }` that were left out when it was read (`read`: the ids that were not), to be stored again
 * with the change. Throws when there is something stored and it is not that.
 */
export function leftOut(stored: unknown, list: string, read: Iterable<string>): unknown[] {
  if (stored === undefined || stored === null) return [];
  const o = stored as Record<string, unknown>, rows = typeof stored === "object" && o.v === 1 ? o[list] : undefined;
  if (!Array.isArray(rows)) throw new Error(UNREAD);
  const ids = new Set<unknown>(read);
  return rows.filter((r) => r !== null && !ids.has((r as { id?: unknown }).id));
}

interface SwapKv {
  get(key: string, workspace?: string): Promise<unknown>;
  set(key: string, value: unknown, workspace?: string): Promise<unknown>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, workspace?: string): Promise<boolean | undefined>;
}
/**
 * Writes what `make` says of what is stored now, and asks it again when another Reader pane wrote in between, so that panes keep each
 * other's. `undefined` writes nothing.
 */
export async function onTop(kv: SwapKv, key: string, workspace: string, make: (raw: unknown) => unknown): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const raw = await kv.get(key, workspace), next = make(raw);
    if (next === undefined) return;
    const done = await kv.compareExchange?.(key, raw ?? undefined, next, workspace);
    if (done === undefined) await kv.set(key, next, workspace); // a host from before swaps
    if (done !== false) return;
  }
  throw new Error("Another Reader pane kept changing this. Try again.");
}
