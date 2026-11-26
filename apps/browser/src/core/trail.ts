// A frame tab's own back/forward list. A cross-origin frame reports no history, so the Browser keeps the addresses a tab has shown and where
// in that list it is. The list lives for this run only; a tab that is restored or reopened starts a new one from its address.

export interface Trail { urls: string[]; i: number }

const LIMIT = 100;

/** The trail for a tab at `url`: the kept one if it is still at that address, otherwise a fresh one that starts there. */
export function trailAt(kept: Trail | undefined, url: string): Trail {
  return kept && kept.urls[kept.i] === url ? kept : { urls: [url], i: 0 };
}

/** Going to `url` from here: everything ahead of the position is dropped, then `url` is added (not twice in a row). */
export function visit(t: Trail, url: string): Trail {
  if (t.urls[t.i] === url) return t;
  const urls = [...t.urls.slice(0, t.i + 1), url].slice(-LIMIT);
  return { urls, i: urls.length - 1 };
}

/** One step back or forward; the same trail when there is nowhere to go. */
export function step(t: Trail, dir: "back" | "forward"): Trail {
  const i = t.i + (dir === "back" ? -1 : 1);
  return i < 0 || i >= t.urls.length ? t : { urls: t.urls, i };
}

export const canBack = (t: Trail) => t.i > 0;
export const canForward = (t: Trail) => t.i < t.urls.length - 1;
