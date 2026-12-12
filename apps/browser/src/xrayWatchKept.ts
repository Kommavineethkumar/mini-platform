// Labs: X-ray, Watch (browse.html#xray, "you see who the page is quietly talking to"). What a watch saw, kept once it
// stops (core/xrayWatch.ts `KeptWatch`), per tab, so closing site information or reaching the 10 minute limit doesn't
// lose it. In its own file so the panel can read it without the page events. In memory only: never stored or sent, and
// gone on Clear, a new watch, a new page load in that tab, the tab closing or the Labs switch going off (xrayKeep.ts).
import { signal } from "@preact/signals";
import type { KeptWatch } from "./core/xrayWatch";

/** Per tab (or page view, where there is no tab), the summary of its last watch. */
export const watchKept = signal<Readonly<Record<string, KeptWatch>>>({});

/** Keep a summary for `key`, or forget it with null. */
export function keepWatch(key: string, k: KeptWatch | null): void {
  const now = watchKept.peek();
  if (!k && !(key in now)) return;
  const next = { ...now };
  if (k) next[key] = k; else delete next[key];
  watchKept.value = next;
}

/** Forget everything (the switch went off), or only what belongs to tabs and page views no longer open. */
export function pruneWatchKept(on: boolean, open: Readonly<Record<string, { wvId?: string }>>): void {
  const now = watchKept.peek();
  const keys = Object.keys(now);
  if (!keys.length) return;
  if (!on) { watchKept.value = {}; return; }
  const views = new Set(Object.values(open).map((p) => p.wvId));
  const keep = keys.filter((key) => (key in open ? open[key]?.wvId === now[key]?.wvId : views.has(key)));
  if (keep.length === keys.length) return;
  const next: Record<string, KeptWatch> = {};
  for (const key of keep) { const k = now[key]; if (k) next[key] = k; }
  watchKept.value = next;
}
