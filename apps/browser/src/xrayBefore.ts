// Labs: X-ray, what a cut saved (core/xrayBefore.ts). Per tab, the note of the last load site information read before a
// cut, so the next load can be compared with it. In its own file so the panel reads it without the page events. In memory
// only: never stored or sent, and gone when the tab closes, the tab shows another page view, or the Labs switch goes off
// (xrayKeep.ts).
import { signal } from "@preact/signals";
import { savedOf, stepLoads, type CutSaved, type LoadShot } from "./core/xrayBefore";

/** Per tab (or page view, where there is no tab): the note of the load to compare with, the page view it was read in, and
 *  the cuts the newest load was first read under, so a cut made while it is open does not count as shaping it. */
export const loadsBefore = signal<Readonly<Record<string, { wvId: string; shot: LoadShot; first?: { since: number; blocked: readonly string[] } }>>>({});

/** Note a read of `read` for `key`, and say what the cut changed since the load before, if anything. */
export function noteLoad(key: string, wvId: string, read: LoadShot): CutSaved | null {
  const held = loadsBefore.peek()[key];
  const mine = held && held.wvId === wvId ? held : null;
  const now = mine?.first && mine.first.since === read.since ? { ...read, blocked: mine.first.blocked } : read;
  const step = stepLoads(mine?.shot ?? null, now);
  const first = { since: now.since, blocked: now.blocked };
  if (step.base !== mine?.shot || mine?.first?.since !== first.since) loadsBefore.value = { ...loadsBefore.peek(), [key]: { wvId, shot: step.base, first } };
  return step.compare ? savedOf(step.base, now) : null;
}

/** Forget everything (the switch went off), or what belongs to tabs and page views no longer open. */
export function pruneLoadsBefore(on: boolean, open: Readonly<Record<string, { wvId?: string }>>): void {
  const now = loadsBefore.peek();
  const keys = Object.keys(now);
  if (!keys.length) return;
  if (!on) { loadsBefore.value = {}; return; }
  const views = new Set(Object.values(open).map((p) => p.wvId));
  const keep = keys.filter((key) => (key in open ? open[key]?.wvId === now[key]?.wvId : views.has(key)));
  if (keep.length === keys.length) return;
  const next: Record<string, { wvId: string; shot: LoadShot; first?: { since: number; blocked: readonly string[] } }> = {};
  for (const key of keep) { const k = now[key]; if (k) next[key] = k; }
  loadsBefore.value = next;
}
