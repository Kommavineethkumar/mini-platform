// Library › Apps: which apps came to the catalogue since this device first saw it, so a person who comes back sees what is new without
// reading the whole list again. Only package ids and the day each was first seen are kept, in this window's localStorage; nothing leaves the device.
export const SEEN_KEY = "mini.library.seen";
/** An app is new for a week after this device first saw it: long enough for someone who looks in once in a while. */
export const NEW_FOR_MS = 7 * 86_400_000;

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** Package id to when it was first seen here; 0 for the apps that were there the first time. Undefined before that first time. */
function readSeen(store: Store | undefined): Record<string, number> | undefined {
  try {
    const v: unknown = JSON.parse(store?.getItem(SEEN_KEY) ?? "null");
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    return Object.fromEntries(Object.entries(v).filter((x): x is [string, number] => typeof x[1] === "number"));
  } catch { return undefined; }
}

/** Notes what the catalogue holds now and returns the ids that are new. The first time everything is known already: nothing is marked. */
export function noteSeen(ids: readonly string[], now = Date.now(), store: Store | undefined = local()): Set<string> {
  const had = readSeen(store);
  const seen: Record<string, number> = { ...had };
  let changed = !had;
  for (const id of ids) if (seen[id] === undefined) { seen[id] = had ? now : 0; changed = true; }
  // A device that keeps nothing would call every app new at every visit.
  if (changed) try { if (!store) return new Set(); store.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { return new Set(); }
  return new Set(ids.filter((id) => { const at = seen[id] ?? 0; return at > 0 && now - at < NEW_FOR_MS; }));
}
