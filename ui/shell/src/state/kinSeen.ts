// Kin (Labs `labs.kin`): what a relative that has gone is called. A pulled thread keeps a link to a row that is gone (ROOMS-SPEC
// 3.8, drawn as closed), but it could name it only when a room had kept a copy of it, so a tab closed in the hallway a minute ago
// read "A closed tab" and a shell that ended "A Terminal session that ended", with nothing to say which. While the lab is on, the
// shell notes the last title of each row it has seen, and a relative with no row and no title a room kept is called by it.
// Pure: no signals, no DOM. The notes live in memory only (state/roomsStore.ts `kinSeen`): nothing is written or sent, they go
// when the lab is turned off or the workspace changes, and a private row is never noted (one that turns private is forgotten).
import { keyOf, type SbEntry } from "./sidebarModel";

/** How many rows' titles are kept at most; the oldest noted of the rows no longer open go first. */
export const KIN_SEEN_MAX = 500;
/** How long a kept title may be, as the Browser cuts a row's title. */
export const KIN_SEEN_TITLE_MAX = 200;

/**
 * The titles in `seen` after seeing `rows`: each row that is not private (`isPrivate`) with a title is noted by its key (its
 * newest title), a private row is forgotten, and past `max` the oldest noted rows that are not among `rows` go first (then the
 * oldest of the rest). The same map comes back when nothing changes.
 */
export function noteSeenTitles(seen: ReadonlyMap<string, string>, rows: readonly SbEntry[], isPrivate: (e: SbEntry) => boolean, max = KIN_SEEN_MAX): ReadonlyMap<string, string> {
  let out: Map<string, string> | null = null;
  const edit = (): Map<string, string> => (out ??= new Map(seen));
  const open = new Set<string>();
  for (const e of rows) {
    const k = keyOf(e);
    open.add(k);
    if (isPrivate(e)) {
      if ((out ?? seen).has(k)) edit().delete(k);
      continue;
    }
    const title = typeof e.title === "string" ? e.title.trim().slice(0, KIN_SEEN_TITLE_MAX) : "";
    if (!title || (out ?? seen).get(k) === title) continue;
    const m = edit();
    m.delete(k);
    m.set(k, title);
  }
  const cap = Math.max(0, max);
  if ((out ?? seen).size > cap) {
    const m = edit();
    for (const k of [...m.keys()]) { if (m.size <= cap) break; if (!open.has(k)) m.delete(k); }
    for (const k of [...m.keys()]) { if (m.size <= cap) break; m.delete(k); }
  }
  return out ?? seen;
}
