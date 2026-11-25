type Cap = (capability: string, op: string, args: Record<string, unknown>) => Promise<unknown>;

const wrap = (value: unknown) => value === undefined ? { present: false } : { present: true, value };

function casUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || !("message" in error) || typeof error.message !== "string") return false;
  return (error.code === "invalid_input" && (error.message.includes("storage.kv has no operation `compareExchange`") || error.message === "atomic storage is unavailable"))
    || (error.code === "not_found" && error.message.startsWith("Unknown capability op storage.kv/compareExchange"))
    || (error.code === "unsupported_role" && error.message === "storage.kv is not available outside the Mini desktop app.");
}

export const TAB_WRITE_ATTEMPTS = 12;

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
