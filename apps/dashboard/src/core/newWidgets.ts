// "New" in the widget catalog: a widget the person has not seen in the catalog before keeps a small New badge for a week.
// The first time the catalog opens, everything counts as already seen, so a fresh install shows no badges at all.

export const NEW_WIDGETS_KEY = "dash.catalog.firstSeen";
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

/** When each catalog entry was first seen (ms since epoch; 0 means "was there before we kept track"). */
export type FirstSeen = Record<string, number>;

/** Adds every key not seen yet: stamped `now`, or 0 on the very first look (no record yet). Returns the same object if nothing changed. */
export function noteSeen(prev: FirstSeen | null, keys: readonly string[], now: number): FirstSeen {
  const first = prev === null;
  const next: FirstSeen = { ...(prev ?? {}) };
  let changed = first;
  for (const k of keys) if (!(k in next)) { next[k] = first ? 0 : now; changed = true; }
  return changed ? next : (prev as FirstSeen);
}

/** The keys that are new: first seen within the last week. */
export function newKeys(seen: FirstSeen, now: number): Set<string> {
  const out = new Set<string>();
  for (const [k, at] of Object.entries(seen)) if (at > 0 && now - at < NEW_FOR_MS) out.add(k);
  return out;
}

export function readSeen(): FirstSeen | null {
  try { const v = localStorage.getItem(NEW_WIDGETS_KEY); return v ? (JSON.parse(v) as FirstSeen) : null; } catch { return null; }
}

export function writeSeen(seen: FirstSeen): void {
  try { localStorage.setItem(NEW_WIDGETS_KEY, JSON.stringify(seen)); } catch { /* storage off: no badges */ }
}
