// Library › Apps: the apps whose details were opened lately, newest first, so a second look is one press away.
// Only catalogue keys are kept, in this window's localStorage; nothing leaves the device.
export const RECENT_VIEWED_KEY = "mini.library.recentViewed";
export const MAX_RECENT_VIEWED = 5;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function readRecentViewed(store: Store | undefined = local()): string[] {
  try {
    const v: unknown = JSON.parse(store?.getItem(RECENT_VIEWED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(0, MAX_RECENT_VIEWED) : [];
  } catch { return []; }
}

/** Put a key at the front; returns the new list. */
export function rememberViewed(key: string, store: Store | undefined = local()): string[] {
  const next = [key, ...readRecentViewed(store).filter((k) => k !== key)].slice(0, MAX_RECENT_VIEWED);
  try { store?.setItem(RECENT_VIEWED_KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
  return next;
}

export function forgetViewed(store: Store | undefined = local()): void {
  try { store?.removeItem(RECENT_VIEWED_KEY); } catch { /* nothing to forget */ }
}
