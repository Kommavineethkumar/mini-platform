// Phone as a remote hand (Labs, labs.remotehand; docs/design/mini-vision/mobile.html#remote-hand), the Mac's pure part. The phone's
// side and the wire both ends share is apps/remote/src/remotehand.ts; what a click may press is @mini/types/remoteHand; the runtime
// is state/remoteHandStore.ts. This file: the second cursor as the shell keeps it, where it sits in the window, when it fades, and
// the words a click's outcome comes back to the phone in.
import type { HandLast, HandState, HandWire } from "../../../../apps/remote/src/remotehand";

/** The cursor fades after this long still (two cursors at once can confuse; the phone's goes quiet first). */
export const FADE_MS = 5000;
/** A refusal stays by the cursor this long. */
export const TIP_MS = 3500;
/** What the phone reads while Mini is locked on the Mac: no remote clicks then. */
export const LOCKED_SAY = "Mini is locked on your computer. Unlock it there to use your phone's cursor.";

/** The person's own second cursor, from their paired phone. Never a guest's, never the agent's. */
export interface HandCursor {
  /** The pad session it comes from. */
  pad: string;
  /** The newest message taken from that pad. */
  seq: number;
  /** Where it is, as a share of Mini's window. */
  x: number;
  y: number;
  /** The phone it comes from ("Your phone · Android Chrome"). */
  label: string;
  /** When it last moved. */
  at: number;
}

/**
 * The cursor after a move or click from the phone. A message older than the newest one from the same pad is dropped (the same
 * cursor comes back); a new pad takes over at once.
 */
export function moved(prev: HandCursor | null, w: HandWire, now: number): HandCursor {
  if (prev && prev.pad === w.pad && w.seq <= prev.seq) return prev;
  return { pad: w.pad, seq: w.seq, x: w.x, y: w.y, label: w.phone, at: now };
}

/** The cursor's point in a window `w` × `h` CSS pixels (inside it, whole pixels). */
export function toViewport(c: { x: number; y: number }, w: number, h: number): { x: number; y: number } {
  const clamp = (n: number, max: number) => Math.min(Math.max(Math.round(n), 0), Math.max(max - 1, 0));
  return { x: clamp(c.x * w, w), y: clamp(c.y * h, h) };
}

/** Whether the cursor has been still long enough to fade. */
export const faded = (c: HandCursor | null, now: number): boolean => !c || now - c.at >= FADE_MS;

/** What a click came to. */
export interface HandOutcome { state: HandState; say: string }

export const OUTCOME = {
  missed: { state: "missed", say: "Nothing to press there." },
  changed: { state: "changed", say: "That changed under the cursor. Nothing was pressed; try again." },
  starting: { state: "missed", say: "That pane is still starting. Try again in a moment." },
  silent: { state: "missed", say: "That pane does not take your phone's clicks yet." },
  locked: { state: "refused", say: LOCKED_SAY },
} as const satisfies Record<string, HandOutcome>;

/** The record the phone reads for one of its clicks. */
export const lastOf = (w: Pick<HandWire, "pad" | "seq">, o: HandOutcome): HandLast => ({ pad: w.pad, seq: w.seq, state: o.state, say: o.say });
