// The dial's pure parts: which ticks its ring draws, where the fan's items sit, whether the dial is open and where arrow keys
// move. Nothing here touches the DOM (DialFrame.tsx wires the events).

// ───────────── the ring ─────────────

/** The most ticks the ring draws (the mock's cap). */
export const MAX_TICKS = 36;

/**
 * The ticks the ring draws from `entries` (tabs, then chats): all of them up to MAX_TICKS; past it, MAX_TICKS picked evenly across
 * the whole list, always keeping the current ones (the mock cuts the list instead, which loses a current chat at the end).
 */
export function ringTicks<T extends { on: boolean }>(entries: readonly T[], cap = MAX_TICKS): T[] {
  const n = entries.length;
  if (n <= cap) return [...entries];
  if (cap <= 0) return [];
  const picked = new Set<number>();
  for (let k = 0; k < cap; k++) picked.add(cap === 1 ? 0 : Math.round((k * (n - 1)) / (cap - 1)));
  // Each current entry left out takes the place of the nearest picked one that is not current.
  for (const [i, e] of entries.entries()) {
    if (!e.on || picked.has(i)) continue;
    let best = -1;
    for (const p of picked) if (!entries[p]?.on && (best < 0 || Math.abs(p - i) < Math.abs(best - i))) best = p;
    if (best < 0) break;
    picked.delete(best);
    picked.add(i);
  }
  return [...picked].sort((a, b) => a - b).flatMap((i) => entries[i] ?? []);
}

// ───────────── the arcs ─────────────

export interface ArcSize { button: number; inner: number; outer: number; third: number; fourth: number; fifth: number }
/** The mock's sizes: buttons and the arcs' radii from the hub's centre, wide and at 560px and below. The third arc holds apps past what the inner one fits, and the fourth and fifth, close behind it, what the third does not. */
export const ARCS_WIDE: ArcSize = { button: 36, inner: 148, outer: 212, third: 276, fourth: 318, fifth: 360 };
export const ARCS_NARROW: ArcSize = { button: 32, inner: 128, outer: 184, third: 240, fourth: 278, fifth: 316 };
/** The angles of each arc, degrees: 0 is to the right of the hub, 90 straight up. */
export const INNER_SPAN = [3, 87] as const;
export const OUTER_SPAN = [8, 82] as const;
/** Room kept between two buttons on an arc, px. */
const GAP = 4;

/** Where an item sits: its angle, its arc, and that arc's radius at the size asked for (the stylesheet sets the radius from
 *  `ring`, so the one placement holds at both sizes; the inner arc has the same room at both, see the tests). */
export interface ArcSpot { angle: number; ring: "inner" | "outer" | "third" | "fourth" | "fifth"; radius: number }

/** `n` angles spread evenly from `lo` to `hi` (one alone sits at `lo`, as the mock does); mirrored about the vertical with `right`. */
export function arcAngles(n: number, lo: number, hi: number, right = false): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = n < 2 ? lo : lo + ((hi - lo) * k) / (n - 1);
    out.push(right ? 180 - a : a);
  }
  return out;
}

/** How many buttons fit on an arc of `radius` over `lo`..`hi` without coming closer than the button size plus GAP. */
export function arcRoom(radius: number, button: number, [lo, hi]: readonly [number, number] = INNER_SPAN): number {
  return Math.floor((((hi - lo) * Math.PI) / 180 * radius) / (button + GAP)) + 1;
}

/**
 * Where the `n` apps sit: evenly on the inner arc while their spacing stays at least the button size plus GAP, and the rest
 * evenly on a third arc beyond the outer one rather than overlapping. Past its room they go on to a fourth and a fifth; only the
 * last one is ever crowded (more than forty apps).
 */
export function appSpots(n: number, size: ArcSize, right = false): ArcSpot[] {
  const room = arcRoom(size.inner, size.button);
  const first = Math.min(n, room);
  const inner = arcAngles(first, INNER_SPAN[0], INNER_SPAN[1], right).map((angle) => ({ angle, ring: "inner" as const, radius: size.inner }));
  const out: ArcSpot[] = [...inner];
  for (const ring of ["third", "fourth", "fifth"] as const) {
    const left = n - out.length;
    const here = ring === "fifth" ? left : Math.min(left, arcRoom(size[ring], size.button));
    for (const angle of arcAngles(here, INNER_SPAN[0], INNER_SPAN[1], right)) out.push({ angle, ring, radius: size[ring] });
  }
  return out;
}

/** Where the `n` actions sit on the outer arc. */
export function actionSpots(n: number, size: ArcSize, right = false): ArcSpot[] {
  return arcAngles(n, OUTER_SPAN[0], OUTER_SPAN[1], right).map((angle) => ({ angle, ring: "outer" as const, radius: size.outer }));
}

// ───────────── open and close ─────────────

export type DialEvent =
  /** The hub was pressed. */
  | { type: "toggle" }
  /** An app, an action or a row was chosen. */
  | { type: "pick" }
  /** A tab was closed from the card: the card stays open. */
  | { type: "close-tab" }
  /** Escape; `handled` is true when something nearer took it first (a menu opened from the dial). */
  | { type: "escape"; handled: boolean }
  /** A press outside the dial, or on an app page. */
  | { type: "stage" }
  /** Focus left the dial; `inside` is whether it went to the dial or something opened from it. */
  | { type: "focusout"; inside: boolean };

/** Whether the dial is open next. */
export function reduceDial(open: boolean, e: DialEvent): boolean {
  switch (e.type) {
    case "toggle": return !open;
    case "pick": return false;
    case "close-tab": return open;
    case "escape": return e.handled ? open : false;
    case "stage": return false;
    case "focusout": return e.inside ? open : false;
  }
}

// ───────────── keys along an arc ─────────────

/** The index an arrow key, Home or End moves to among `n` items on one arc from `i`; null for any other key. Right and Up go on, Left and Down back; it stops at the ends. */
export function arcKey(key: string, i: number, n: number): number | null {
  if (n < 1) return null;
  switch (key) {
    case "ArrowRight": case "ArrowUp": return Math.min(n - 1, i + 1);
    case "ArrowLeft": case "ArrowDown": return Math.max(0, i - 1);
    case "Home": return 0;
    case "End": return n - 1;
    default: return null;
  }
}
