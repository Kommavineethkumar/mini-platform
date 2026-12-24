// The way back from the last import. What is kept between openings is only which items it added and when each was saved:
// ids and times, the name of the tool and the day. Never a name, a site or a secret (Mini never hands one back anyway, so
// an item that is taken back cannot be put back from here, and the window says so before it does it).
// An item that changed since its import has another time, so it stays. Pure: the vault and the storage are passed in.
import { changedAgo, changedAt } from "./age";
import type { Item } from "./core";
import { itemWords, type Made } from "./transferCore";

export const LAST_IMPORT_KEY = "last-import";
export interface LastImport {
  /** The tool, as `formatLabel` says it: "Bitwarden". */
  from: string;
  at: number;
  logins: number;
  notes: number;
  /** Each item with the time Mini gave it as it was saved; 0 when it gave none, and then the item is never taken back. */
  items: [id: string, savedAt: number][];
}

export const newImport = (from: string, at = Date.now()): LastImport => ({ from, at, logins: 0, notes: 0, items: [] });

export function addMade(to: LastImport, made: Made, kind: "login" | "note"): void {
  to.items.push([made.id, changedAt(made.updatedAt) ?? 0]);
  if (kind === "note") to.notes++;
  else to.logins++;
}

/** What storage holds, or null when it is not a list this app wrote. */
export function readLastImport(value: unknown): LastImport | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<Record<keyof LastImport, unknown>>;
  const count = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null);
  const logins = count(v.logins), notes = count(v.notes), at = changedAt(v.at);
  if (typeof v.from !== "string" || logins === null || notes === null || at === undefined || !Array.isArray(v.items)) return null;
  const items = v.items.flatMap((i: unknown): LastImport["items"] => (Array.isArray(i) && typeof i[0] === "string" && typeof i[1] === "number" ? [[i[0], i[1]]] : []));
  return items.length ? { from: v.from.slice(0, 60), at, logins, notes, items } : null;
}

/** "43 logins from Bitwarden, today" */
export const importWords = (last: LastImport, now = Date.now()): string => `${itemWords(last.logins, last.notes)} from ${last.from}, ${changedAgo(last.at, now)}`;

/** Which of its items are still as the import left them, which changed since, and how many are gone already. */
export function sortOut(last: LastImport, items: readonly Item[]): { same: string[]; changed: number; gone: number } {
  const now = new Map(items.map((i) => [i.id, i.updatedAt]));
  const out = { same: [] as string[], changed: 0, gone: 0 };
  for (const [id, savedAt] of last.items) {
    if (!now.has(id)) out.gone++;
    else if (savedAt && now.get(id) === savedAt) out.same.push(id);
    else out.changed++;
  }
  return out;
}

export interface TakenBack { removed: string[]; changed: number; /** Why it ended early, as thrown. */ stopped?: unknown }

/** Deletes what the import added and nobody changed since. `items` is the vault read just now, not the list on screen. */
export async function takeBack(last: LastImport, items: readonly Item[], remove: (id: string) => Promise<unknown>, onProgress?: (done: number, of: number) => void): Promise<TakenBack> {
  const { same, changed } = sortOut(last, items);
  const out: TakenBack = { removed: [], changed };
  for (const id of same) {
    try {
      await remove(id);
    } catch (error) {
      // Deleted elsewhere in the meantime: that is what was asked for.
      if ((error as { code?: unknown } | null)?.code !== "not_found") { out.stopped = error; return out; }
    }
    out.removed.push(id);
    onProgress?.(out.removed.length, same.length);
  }
  return out;
}

const things = (n: number): string => `${n} ${n === 1 ? "item" : "items"}`;

/** "Took back 41 items. 2 stay, because they changed since the import." */
export function takenBackWords({ removed, changed }: Pick<TakenBack, "removed" | "changed">): string {
  const back = removed.length ? `Took back ${things(removed.length)}.` : "Nothing was taken back.";
  return changed ? `${back} ${changed === 1 ? "1 item stays, because it changed" : `${changed} items stay, because they changed`} since the import.` : back;
}
