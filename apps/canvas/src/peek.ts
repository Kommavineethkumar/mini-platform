// Peek (Labs): hold Z on the board and the view draws back to show the whole board. A box the size of your screen
// follows the pointer to show where you would land; over a frame it takes the frame's shape instead. Let go of Z (or
// click) to dive in there at the zoom you had, or to fit that frame; Escape goes back to where you were.
import { fitViewport } from "./fit";
import type { Rect } from "./model";
import type { Pt } from "./tools";

export interface View { x: number; y: number; zoom: number }

/** Peek is off unless the setting is exactly true. */
export function peekLab(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.labsPeek === true;
}

/** The whole board is worth drawing back for only when it is this much smaller on screen than the view you have. */
export const PEEK_GAIN = 0.8;
/** Room left round the board while peeking, and round a frame you dive into, in screen pixels. */
export const PEEK_PAD = 48, DIVE_PAD = 64;
/** A Z let go sooner than this, without the pointer moving, was a tap: it goes back rather than jumping. */
export const PEEK_TAP_MS = 250;

/** The view that shows the whole board, or null when there is nothing worth drawing back for. */
export function peekView(board: Rect | null, from: View, w: number, h: number, zoomMin: number): View | null {
  if (!board || !w || !h) return null;
  const v = fitViewport(board, { width: w, height: h, pad: PEEK_PAD, zoomMin, zoomMax: 1 });
  return v.zoom <= from.zoom * PEEK_GAIN ? v : null;
}

/** Where a screen point while peeking is on the board. */
export function worldAt(peek: View, at: Pt): Pt {
  return { x: peek.x + at.x / peek.zoom, y: peek.y + at.y / peek.zoom };
}

/** Where a board point is on screen while peeking. */
export function screenAt(peek: View, p: Pt): Pt {
  return { x: (p.x - peek.x) * peek.zoom, y: (p.y - peek.y) * peek.zoom };
}

export interface Landing {
  /** The box drawn while peeking, in screen pixels. */
  box: Rect;
  /** Where letting go takes you. */
  to: View;
  /** The frame you would dive into, if any. */
  frame?: string;
}

/**
 * Where letting go at screen point `at` would take you: into `frame` (its outline, fitted to your screen, never
 * closer than you were or than 100%), or else your old zoom centred on that point.
 */
export function landing(peek: View, from: View, at: Pt, w: number, h: number, frame: { rect: Rect; name: string } | null, zoomMin: number): Landing {
  if (frame) {
    const a = screenAt(peek, frame.rect), to = fitViewport(frame.rect, { width: w, height: h, pad: DIVE_PAD, zoomMin, zoomMax: Math.max(1, from.zoom) });
    return { box: { x: a.x, y: a.y, w: frame.rect.w * peek.zoom, h: frame.rect.h * peek.zoom }, to, frame: frame.name };
  }
  const p = worldAt(peek, at), k = peek.zoom / from.zoom;
  return { box: { x: at.x - (w / 2) * k, y: at.y - (h / 2) * k, w: w * k, h: h * k }, to: { x: p.x - w / 2 / from.zoom, y: p.y - h / 2 / from.zoom, zoom: from.zoom } };
}

/** Identity of Z for a release that already belongs to active Peek. Modifiers can change during the hold. */
export function isPeekRelease(e: Pick<KeyboardEvent, "key" | "code">): boolean {
  return e.code ? e.code === "KeyZ" : e.key.toLowerCase() === "z";
}

/** Whether a key is Peek's unmodified key: Ctrl/Alt/Meta combinations don't count. */
export function isPeekKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey">): boolean {
  return !e.metaKey && !e.ctrlKey && !e.altKey && isPeekRelease(e);
}
