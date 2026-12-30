type Cap = (capability: string, op: string, args: Record<string, unknown>) => Promise<unknown>;

const wrap = (value: unknown) => value === undefined ? { present: false } : { present: true, value };

function casUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || !("message" in error) || typeof error.message !== "string") return false;
  return (error.code === "invalid_input" && (error.message.includes("storage.kv has no operation `compareExchange`") || error.message === "atomic storage is unavailable"))
    || (error.code === "not_found" && error.message.startsWith("Unknown capability op storage.kv/compareExchange"))
    || (error.code === "unsupported_role" && error.message === "storage.kv is not available outside the Mini desktop app.");
}

export const TAB_WRITE_ATTEMPTS = 12;

/** The most parts beside its first that a saved tab list may name. */
export const TAB_PARTS_MAX = 200;

/**
 * The storage keys that hold the rest of a tab list too long for one value. The first value names them (`parts`), so a list always
 * goes with its own parts. A list saved before that only says how many there are (`shards`), under fixed keys.
 */
export function tabPartKeys(root: unknown, base: string): string[] {
  if (!root || typeof root !== "object") return [];
  const { parts, shards } = root as { parts?: unknown; shards?: unknown };
  const prefix = `${base}.shard.`;
  if (Array.isArray(parts)) return parts.filter((k): k is string => typeof k === "string" && k.startsWith(prefix)).slice(0, TAB_PARTS_MAX);
  const count = typeof shards === "number" ? Math.min(32, Math.max(0, Math.floor(shards))) : 0;
  return Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
}

/** False means read again and recompute. This includes the first attempt on a host without CAS. */
export function tabWriter(cap: Cap, set: (key: string, value: unknown) => Promise<unknown>) {
  let legacy = false;
  return async (key: string, expected: unknown, replacement: unknown): Promise<boolean> => {
    if (legacy) {
      await set(key, replacement);
      return true;
    }
    try {
      const reply = await cap("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement) });
      if (reply && typeof reply === "object" && "swapped" in reply && typeof reply.swapped === "boolean") return reply.swapped;
      if (reply !== undefined && (!reply || typeof reply !== "object" || Object.keys(reply).length)) {
        throw new Error("Invalid tab compareExchange reply");
      }
    } catch (error) {
      if (!casUnavailable(error)) throw error;
    }
    legacy = true;
    return false;
  };
}
