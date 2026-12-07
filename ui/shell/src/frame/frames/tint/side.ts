// The tint frame's sidebar when it is a card (at the narrow width, or when the person hides it): when it is open, and what a
// pointer near it asks of its timers. Nothing here touches the DOM or a timer; TintFrame.tsx arms them from these answers.
import { NARROW_MAX } from "../drawer";

/** Hovering the 8px edge zone opens the card after this long, ms, so a pointer passing the edge does not. */
export const HOVER_DELAY = 120;
/** The pointer leaving the open card closes it after this long, ms (the mock's unpeekSoon). */
export const LEAVE_DELAY = 300;

/** The width at and below which the sidebar is always a card: the shell's narrow breakpoint. */
export const SIDE_NARROW = NARROW_MAX;

export type SideEvent =
  /** The sidebar button was pressed while the card is the only form of the sidebar. */
  | { type: "toggle" }
  /** The hover timer ran out with the pointer still on the edge zone. */
  | { type: "peek" }
  /** The leave timer ran out with the pointer still off the card. */
  | { type: "unpeek" }
  /** Escape was pressed while open. `handled` is true when something nearer took it (its default was prevented, or a menu or
   *  dialog opened from the card is open): then the card stays. */
  | { type: "escape"; handled: boolean }
  /** A press was released outside the card and its button (one that was cancelled never sends this). */
  | { type: "stage" }
  /** Focus left the card; `inside` is whether it went to the card, its button or something opened from it. */
  | { type: "focusout"; inside: boolean }
  /** A row in the card was chosen. */
  | { type: "pick" }
  /** The sidebar is docked again, so there is no card to be open. */
  | { type: "dock" };

/** The card's next state. */
export function reduceSide(open: boolean, e: SideEvent): boolean {
  switch (e.type) {
    case "toggle": return !open;
    case "peek": return true;
    case "unpeek": return false;
    case "escape": return open && e.handled;
    case "focusout": return open && e.inside;
    case "stage":
    case "pick":
    case "dock": return false;
  }
}

/** Whether the sidebar is drawn as a column on the tint (a wide window, not hidden by the person). */
export const sideDocked = (narrow: boolean, hiddenByPerson: boolean): boolean => !narrow && !hiddenByPerson;

export type PeekEvent = "edge-enter" | "edge-leave" | "card-enter" | "card-leave" | "cancel";
export type PeekStep = "arm-open" | "arm-close" | "clear" | "none";

/**
 * What the hover timer does for a pointer event. Only a mouse hovers: a finger or pen near the edge opens nothing, so a press
 * that starts a scroll or swipe never does. A cancelled pointer only clears a pending timer; it never opens or closes the card.
 */
export function peekStep(e: PeekEvent, pointerType: string, open: boolean): PeekStep {
  if (e === "cancel") return "clear";
  if (pointerType !== "mouse") return "none";
  switch (e) {
    case "edge-enter": return open ? "clear" : "arm-open";
    case "edge-leave": return "clear";
    case "card-enter": return "clear";
    case "card-leave": return open ? "arm-close" : "none";
  }
}
