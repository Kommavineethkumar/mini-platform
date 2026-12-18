// Move cards by holding them (Labs): the plain rules behind carrying a card with a finger (HoldCarry.tsx draws it).
//
// A browser does not drag from touch, so on a phone or a tablet a card's menu was the only way to move it. With this lab
// on, pressing and holding a card picks it up; it follows the finger and goes down in the lane, the stack or the lane's
// name that the finger lets go over. A finger that moves before the hold is up is scrolling, so nothing is picked up.
// In a narrow window, where one lane shows at a time, holding the card over a lane's name, or near the side of the
// screen, opens that lane so the card can be put down in it.

/** The setting in Creative's manifest. */
export const HOLD_MOVE_SETTING = "labsHoldMove";

/** Whether the lab is on in these settings. */
export function holdMoveLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[HOLD_MOVE_SETTING] === true;
}

/** How long a finger rests on a card before it is picked up, in ms: longer than a tap, shorter than the system's own menu. */
export const HOLD_MS = 380;
/** How far a finger may drift while it rests, in CSS px; more than this is a scroll or a swipe, and nothing is picked up. */
export const HOLD_SLOP = 8;
/** How long a carried card rests over a lane's name before that lane opens, in ms (one lane at a time only). */
export const TAB_OPEN_MS = 420;
/** How near the side of the screen a carried card has to be to open the next lane, in CSS px, and how long it waits there. */
export const EDGE_PAGE_ZONE = 28;
export const EDGE_PAGE_MS = 650;

/** Whether a finger that has moved this far from where it pressed is still resting. */
export function stillResting(dx: number, dy: number, slop = HOLD_SLOP): boolean {
  return dx * dx + dy * dy <= slop * slop;
}

/**
 * Which way resting near a side of the screen pages the lanes: 1 for the next lane, -1 for the one before, 0 for none.
 * The next lane is to the right (to the left in a right-to-left language), as the lane names read.
 */
export function edgePage(x: number, width: number, rtl = false, zone = EDGE_PAGE_ZONE): -1 | 0 | 1 {
  if (width <= zone * 4) return 0;
  const atEnd = x >= width - zone, atStart = x <= zone;
  if (!atEnd && !atStart) return 0;
  return (atEnd !== rtl) ? 1 : -1;
}

/** How near the top or bottom of a scrolling area a carried card has to be for it to scroll, and the most it scrolls a frame. */
export const EDGE_SCROLL_ZONE = 64;
export const EDGE_SCROLL_MAX = 18;

/**
 * How far to scroll an area this frame while a card is carried near its top or bottom edge: towards that edge, faster
 * nearer it, never more than `max`; nothing away from the edges or past them. A finger is wider than a pointer, so the
 * zone is wider than the one for a mouse.
 */
export function scrollStep(y: number, top: number, bottom: number, zone = EDGE_SCROLL_ZONE, max = EDGE_SCROLL_MAX): number {
  const z = Math.min(zone, (bottom - top) / 4);
  if (z <= 0 || y < top || y > bottom) return 0;
  const intoTop = top + z - y;
  if (intoTop > 0) return -Math.min(max, Math.ceil((max * intoTop) / z));
  const intoBottom = y - (bottom - z);
  if (intoBottom > 0) return Math.min(max, Math.ceil((max * intoBottom) / z));
  return 0;
}

/**
 * Where a card let go of here goes: into a lane (by its id), into a stack with another card, onto a lane's name (which
 * also opens it), or back where it was.
 */
export type HoldTarget =
  | { kind: "lane"; lane: string }
  | { kind: "tab"; lane: string; index: number }
  | { kind: "stack"; card: string }
  | { kind: "none" };

export const NO_TARGET: HoldTarget = { kind: "none" };

/** Whether two targets are the same place (so nothing needs redrawing as the finger moves inside it). */
export function sameTarget(a: HoldTarget, b: HoldTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "lane" && b.kind === "lane") return a.lane === b.lane;
  if (a.kind === "tab" && b.kind === "tab") return a.lane === b.lane && a.index === b.index;
  if (a.kind === "stack" && b.kind === "stack") return a.card === b.card;
  return true;
}

/** The middle band of a card, as a share of its height, where a carried card goes into a stack with it (Card stacks). */
export const STACK_BAND = 0.5;

/** Whether a finger at `y` is over the middle of a card spanning `top` to `bottom`. */
export function overMiddle(y: number, top: number, bottom: number, band = STACK_BAND): boolean {
  const h = bottom - top;
  if (h <= 0) return false;
  const margin = (h * (1 - band)) / 2;
  return y >= top + margin && y <= bottom - margin;
}

/** What is under a finger, as HoldMove reads it from the page. */
export interface Under {
  /** The lane name (tab) under it, if any, with its place in the row. */
  tab?: { lane: string; index: number };
  /** The lane under it, if any. */
  lane?: string;
  /** A card under it, with whether the finger is over the card's middle. */
  card?: { id: string; middle: boolean };
}

/**
 * Where a card from `from` goes if it is let go here. A lane's name takes it unless it is the lane it is in. A card's
 * middle takes it into a stack (only where stacks are on, and never the card itself or one it is already stacked with).
 * Any other place in another lane takes it into that lane. The lane it came from, or anywhere else, puts it back.
 */
export function targetOf(under: Under, from: string, self: string, opts: { stacks: boolean; sameStack?: (card: string) => boolean }): HoldTarget {
  if (under.tab) return under.tab.lane === from ? NO_TARGET : { kind: "tab", lane: under.tab.lane, index: under.tab.index };
  if (under.card?.middle && opts.stacks && under.card.id !== self && !opts.sameStack?.(under.card.id)) return { kind: "stack", card: under.card.id };
  if (under.lane && under.lane !== from) return { kind: "lane", lane: under.lane };
  return NO_TARGET;
}

/**
 * How much a carried card leans, in degrees, from how fast the finger moves sideways (CSS px per ms): a little into the
 * move, as a card held by its top edge would, and never more than `max` either way.
 */
export function leanOf(vx: number, max = 6): number {
  const deg = vx * 9;
  return Math.max(-max, Math.min(max, Math.round(deg * 10) / 10));
}

/** What a screen reader hears as a card is picked up, carried and put down. */
export const holdWords = {
  lifted: (words: string) => `Picked up ${quote(words)}. Move it to a lane and let go, or let go here to put it back.`,
  over: (title: string) => `Over ${title}.`,
  opened: (title: string) => `${title} is open.`,
  moved: (title: string) => `Moved to ${title}.`,
  stacked: () => "Put in a stack.",
  back: () => "Put back.",
};

function quote(words: string): string {
  const one = words.replace(/\s+/g, " ").trim();
  if (!one) return "the card";
  return `“${one.length > 40 ? `${one.slice(0, 39)}…` : one}”`;
}
