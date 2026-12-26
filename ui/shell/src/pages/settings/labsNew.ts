// Settings › Labs, which experiments are new here: the days this device first saw each lab, kept in localStorage only. The first
// visit writes down every lab there is, so nothing is called new to a person who has never seen the page; a lab that arrives
// with a later Mini is new for two weeks from the first visit that shows it.
const KEY = "mini.labs.firstSeen";
export const NEW_FOR_DAYS = 14;
const DAY = 86_400_000;

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

/** What was kept: a day number by lab id (0: here from the start). Anything unreadable counts as a first visit. */
function read(store: Store | undefined): Record<string, number> | null {
  try {
    const raw: unknown = JSON.parse(store?.getItem(KEY) ?? "null");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
  } catch { return null; }
}

/** The labs that are new on this device today, and writes down the ones it had not seen. Without storage nothing is new. */
export function newLabs(ids: readonly string[], now = Date.now(), store = local()): ReadonlySet<string> {
  const today = Math.floor(now / DAY);
  const kept = read(store);
  const seen: Record<string, number> = {};
  for (const id of ids) seen[id] = kept ? kept[id] ?? today : 0;
  try {
    if (!store) return new Set();
    store.setItem(KEY, JSON.stringify(seen));
  } catch { return new Set(); }
  return new Set(ids.filter((id) => { const day = seen[id] ?? 0; return day > 0 && today - day < NEW_FOR_DAYS; }));
}
