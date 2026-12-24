// The digest of a personal board's open tasks (Labs: My tasks everywhere), kept in the store that follows the person into every
// workspace on this device (`storage.person`), so the list is there when they are somewhere else. No DOM and no host calls of its
// own: the view and the worker each pass theirs. Keeping a digest never holds up, fails or changes a save of the board.
import { DIGEST_PREFIX, digestKey, openDigest, readDigest, sameDigest } from "./everywhere";
import type { Digest } from "./everywhere";
import { personalKey, savedBoard } from "./personal";
import type { KvStore } from "./personal";

/** One call of `storage.person`. */
export type PersonStore = (op: "get" | "set" | "delete" | "list" | "contexts", args: Record<string, unknown>) => Promise<unknown>;

const field = (r: unknown, key: string): unknown => (typeof r === "object" && r !== null ? (r as Record<string, unknown>)[key] : undefined);

/** The digest a workspace left, or null when it left none that can be read. */
export const loadDigest = async (person: PersonStore, workspace: string): Promise<Digest | null> => readDigest(field(await person("get", { key: digestKey(workspace) }), "value"));

/** Keep the digest of the board saved in `store`, read whole: a long one is in parts (boardParts.ts). Nothing is written when it says what is kept already. */
export async function keepDigest(person: PersonStore, workspace: string, store: Pick<KvStore, "get">, now = Date.now()): Promise<void> {
  const saved = await savedBoard(store, workspace);
  if (!saved) return;
  const next = openDigest(saved.tasks, now);
  const was = await loadDigest(person, workspace);
  if (!was || !sameDigest(was, next)) await person("set", { key: digestKey(workspace), value: next });
}

/** Take away every digest but those of the workspaces in `keep`: all of them once the lab is off, else those of workspaces that are gone. */
export async function dropDigests(person: PersonStore, keep: readonly string[] = []): Promise<void> {
  const keys = field(await person("list", { prefix: DIGEST_PREFIX }), "keys"), stay = new Set(keep.map(digestKey));
  for (const key of Array.isArray(keys) ? keys : []) if (typeof key === "string" && key.startsWith(DIGEST_PREFIX) && !stay.has(key)) await person("delete", { key });
}

/**
 * `store`, telling `saved` each time this workspace's board was saved through it. Every way the board changes ends in one of these
 * three calls (personal.ts), its first seeding too, so this is the one place that sees them all.
 */
export function followSaves(store: KvStore, workspace: string, saved: () => void | Promise<void>): KvStore {
  const board = personalKey(workspace), { compareExchange, swapMany } = store;
  return {
    ...store,
    set: async (key, value) => { await store.set(key, value); if (key === board) await saved(); },
    ...(compareExchange ? { compareExchange: async (key: string, expected: unknown, next: unknown) => {
      const swapped = await compareExchange(key, expected, next);
      if (swapped && key === board) await saved();
      return swapped;
    } } : {}),
    ...(swapMany ? { swapMany: async (key: string, expected: unknown, entries: Record<string, unknown>, gone: string[]) => {
      const swapped = await swapMany(key, expected, entries, gone);
      if (swapped && key === board) await saved();
      return swapped;
    } } : {}),
  };
}

/** The worker's board store: the host drops what a worker leaves behind, so the digest is waited for. */
export function boardWithDigest(store: KvStore, person: PersonStore, workspace: string): KvStore {
  return followSaves(store, workspace, async () => {
    try { await keepDigest(person, workspace, store); } catch { /* not allowed, or an older Mini: the board itself is saved */ }
  });
}
