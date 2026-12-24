// Which of a chat's items the thread mounts. A long chat mounts its latest ones, and earlier ones a few at a time as they are
// scrolled to. A jump far back (the turn rail, the timeline, Find) mounts only the part around the message it goes to: mounting
// every message in between froze a chat of some hundred turns for seconds. What is left out between the two fills in as the
// person scrolls into it from either side. Pure.

/** A chat longer than this is windowed. */
export const THREAD_WINDOW_AT = 24;
/** Its latest items, always mounted, and how many are mounted at a time after that. */
export const THREAD_WINDOW = 16, THREAD_STEP = 6;
/** A jump no further than this above the latest part mounts what is between, too. */
const NEAR = 20;

export interface ThreadWindow {
  /** How many items above the latest `THREAD_WINDOW` are mounted with them. */
  more: number;
  /** An earlier part of the chat that is mounted on its own: items `from` up to, not including, `to`. */
  part?: { from: number; to: number };
}
export const LATEST: ThreadWindow = { more: 0 };

export interface Mounted {
  /** The first item mounted: how many earlier ones there are to show. */
  first: number;
  /** Items left out between the earlier part and the latest one; `null`: none. */
  gap: { from: number; to: number } | null;
  has(index: number): boolean;
}

export function mountedOf(length: number, w: ThreadWindow): Mounted {
  const start = length > THREAD_WINDOW_AT ? Math.max(0, length - THREAD_WINDOW - w.more) : 0;
  const part = w.part && w.part.from < start ? w.part : undefined;
  if (!part) return { first: start, gap: null, has: (i) => i >= start };
  if (part.to >= start) return { first: part.from, gap: null, has: (i) => i >= part.from };
  return { first: part.from, gap: { from: part.to, to: start }, has: (i) => i >= start || (i >= part.from && i < part.to) };
}

/** "Show earlier messages", above the first item mounted. */
export function withEarlier(length: number, w: ThreadWindow): ThreadWindow {
  const { first, gap } = mountedOf(length, w);
  const from = Math.max(0, first - THREAD_STEP);
  return gap && w.part ? { more: w.more, part: { from, to: w.part.to } } : { more: length - THREAD_WINDOW - from };
}

/** The gap fills from the side the person comes to it. */
export function withBetween(length: number, w: ThreadWindow, fromAbove: boolean): ThreadWindow {
  const { gap } = mountedOf(length, w);
  if (!gap || !w.part) return w;
  if (gap.to - gap.from <= THREAD_STEP) return { more: length - THREAD_WINDOW - w.part.from };
  return fromAbove ? { more: w.more, part: { from: w.part.from, to: w.part.to + THREAD_STEP } } : { more: w.more + THREAD_STEP, part: w.part };
}

/** The window with item `at` mounted. */
export function withItem(length: number, w: ThreadWindow, at: number): ThreadWindow {
  const now = mountedOf(length, w);
  if (now.has(at)) return w;
  const start = now.gap ? now.gap.to : now.first;
  if (start - at <= NEAR) return { more: length - THREAD_WINDOW - at };
  return { more: w.more, part: { from: at, to: at + THREAD_STEP } };
}
