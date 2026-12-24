// The apps you have open, as the sidebar lists them (docs/design/open-apps.md). Pure: no signals, no DOM.
//
// An app is open from the moment one of its views is shown until the person closes it. Being replaced by another app does not
// close it: its frame waits hidden (state/frameLru.ts), and even when that frame is let go to save memory the app stays on this
// list, so the way back never disappears. The order is the order the apps were opened in and never changes by itself, so a row is
// where it was a minute ago; "the last app" goes by when each was last in front instead.

export interface OpenApp {
  appId: string;
  /** When it was last in front (ms); newer is later. */
  at: number;
}

/** Apps remembered per workspace: the one left alone longest goes first. */
export const MAX_OPEN = 24;
/** Rows shown before the rest wait behind "More" (docs/dev/SIMPLE_FIRST.md: the sidebar stays within about ten rows). */
export const OPEN_SHOWN = 6;

const APP_ID = /^[\w.-]{1,128}$/;

/** Read a kept list defensively: anything that is not one of ours is dropped. */
export function parseOpen(v: unknown): OpenApp[] {
  if (!Array.isArray(v)) return [];
  const out: OpenApp[] = [];
  for (const r of v) {
    if (!r || typeof r !== "object") continue;
    const { appId, at } = r as Partial<OpenApp>;
    if (typeof appId !== "string" || !APP_ID.test(appId) || out.some((o) => o.appId === appId)) continue;
    out.push({ appId, at: typeof at === "number" && Number.isFinite(at) ? at : 0 });
    if (out.length === MAX_OPEN) break;
  }
  return out;
}

/** The list with every app of `ids` on it. The same array when nothing is new. */
export function withOpen(list: readonly OpenApp[], ids: readonly string[], now: number): readonly OpenApp[] {
  const fresh = [...new Set(ids)].filter((id) => !list.some((o) => o.appId === id));
  if (!fresh.length) return list;
  const next = [...list, ...fresh.map((appId) => ({ appId, at: now }))];
  while (next.length > MAX_OPEN) {
    let oldest = 0;
    for (let i = 1; i < next.length; i++) if ((next[i]?.at ?? 0) < (next[oldest]?.at ?? 0)) oldest = i;
    next.splice(oldest, 1);
  }
  return next;
}

/** `appId` came to the front. Always later than every other, so two switches in one millisecond keep their order. */
export function touched(list: readonly OpenApp[], appId: string, now: number): readonly OpenApp[] {
  const last = list.reduce((m, o) => Math.max(m, o.at), 0);
  const mine = list.find((o) => o.appId === appId);
  if (!mine || (mine.at === last && last > 0 && list.filter((o) => o.at === last).length === 1)) return list;
  return list.map((o) => (o === mine ? { appId, at: Math.max(now, last + 1) } : o));
}

/** The list without the apps of `ids`. The same array when none was on it. */
export function withoutOpen(list: readonly OpenApp[], ids: readonly string[]): readonly OpenApp[] {
  const next = list.filter((o) => !ids.includes(o.appId));
  return next.length === list.length ? list : next;
}

/** The app to go back to: the one in front most recently that is not in front now. */
export function lastApp(list: readonly OpenApp[], frontId: string | null | undefined): string | null {
  let best: OpenApp | null = null;
  for (const o of list) if (o.appId !== frontId && (!best || o.at > best.at)) best = o;
  return best?.appId ?? null;
}

/** The next (1) or previous (-1) open app in the order the sidebar lists them, going round; null with nowhere to go. */
export function stepApp(list: readonly OpenApp[], frontId: string | null | undefined, step: 1 | -1): string | null {
  if (!list.length) return null;
  const i = list.findIndex((o) => o.appId === frontId);
  if (i < 0) return list[step === 1 ? 0 : list.length - 1]?.appId ?? null;
  if (list.length < 2) return null;
  return list[(i + step + list.length) % list.length]?.appId ?? null;
}

/**
 * What the list shows before "More". Rows keep their order. An app that must stay in sight (`held`: on screen, or waiting for the
 * person) always shows; the places left go to the ones used last. A single row is never hidden behind a "More" row of its own.
 */
export function splitOpen<T extends { appId: string; at: number }>(rows: readonly T[], held: (r: T) => boolean, max = OPEN_SHOWN): { shown: T[]; more: T[] } {
  if (rows.length <= max + 1) return { shown: [...rows], more: [] };
  const keep = new Set(rows.filter(held));
  for (const r of [...rows].sort((a, b) => b.at - a.at)) {
    if (keep.size >= max) break;
    keep.add(r);
  }
  return { shown: rows.filter((r) => keep.has(r)), more: rows.filter((r) => !keep.has(r)) };
}

/** A row of the sidebar and the gap under it, and the part of the window's height the rows above a list may take. */
const ROW_PX = 38, ROWS_SHARE = 0.2;
/**
 * How many open apps keep a row of their own above a list, by the window's height. With more open they stand side by side as icons
 * (OpenApps.tsx), so a dozen open apps take two lines and the list under them keeps its room.
 */
export const rowsAbove = (windowHeight: number): number => Math.max(2, Math.min(5, Math.floor((Math.max(0, windowHeight) * ROWS_SHARE) / ROW_PX)));
