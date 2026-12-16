// Hover intent for the tab card (hovercard.tsx): when a card should open, switch to another row, or close. Pure: it takes a
// clock, so the tests drive it with fake timers and nothing here touches the DOM.
//
// A row's pointer rests for HOVER_OPEN_MS (keyboard focus: HOVER_FOCUS_MS) before its card opens. While a card is open, or was
// closed less than HOVER_RECENT_MS ago, the next row is quicker (HOVER_SWITCH_MS), so moving down a list feels continuous but a
// pointer sweeping across rows opens nothing. A card closes HOVER_CLOSE_MS after the pointer leaves its row, unless the pointer
// is on the card by then. (The kit's card takes no pointer, so it never calls enterCard; the grace only stops a flicker as the pointer
// crosses the gap between two rows.)

export const HOVER_OPEN_MS = 600;
export const HOVER_SWITCH_MS = 250;
export const HOVER_CLOSE_MS = 150;
export const HOVER_FOCUS_MS = 400;
export const HOVER_RECENT_MS = 400;

export interface HoverClock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export type HoverHow = "pointer" | "focus";

export interface HoverIntent {
  /** The pointer or focus reached the row `key`. */
  enter(key: string, how?: HoverHow): void;
  /** The pointer or focus left the row `key`. */
  leave(key: string): void;
  /** The pointer is on the open card. */
  enterCard(): void;
  /** The pointer left the open card. */
  leaveCard(): void;
  /** Close now and forget anything pending (Escape, a click, a scroll, a drag). */
  dismiss(): void;
  /** The row whose card is open, or null. */
  current(): string | null;
  /** The row whose card is waiting to open, or null. */
  pendingKey(): string | null;
}

export function createHoverIntent(clock: HoverClock, onChange: (key: string | null) => void): HoverIntent {
  let open: string | null = null;
  let pending: { key: string; handle: unknown } | null = null;
  let closing: unknown = null;
  let overCard = false;
  let closedAt = Number.NEGATIVE_INFINITY;

  const cancelPending = (): void => {
    if (pending) clock.clearTimeout(pending.handle);
    pending = null;
  };
  const cancelClosing = (): void => {
    if (closing !== null) clock.clearTimeout(closing);
    closing = null;
  };
  const close = (): void => {
    cancelClosing();
    if (open === null) return;
    open = null;
    closedAt = clock.now();
    onChange(null);
  };
  const closeSoon = (): void => {
    if (open === null || closing !== null) return;
    closing = clock.setTimeout(() => {
      closing = null;
      if (!overCard) close();
    }, HOVER_CLOSE_MS);
  };

  return {
    enter(key, how = "pointer") {
      if (key === open) {
        cancelPending();
        cancelClosing();
        return;
      }
      if (pending?.key === key) return;
      cancelPending();
      const warm = open !== null || clock.now() - closedAt < HOVER_RECENT_MS;
      const wait = warm ? HOVER_SWITCH_MS : how === "focus" ? HOVER_FOCUS_MS : HOVER_OPEN_MS;
      const handle = clock.setTimeout(() => {
        pending = null;
        cancelClosing();
        overCard = false;
        open = key;
        onChange(key);
      }, wait);
      pending = { key, handle };
    },
    leave(key) {
      if (pending?.key === key) cancelPending();
      if (open === key && !overCard) closeSoon();
    },
    enterCard() {
      if (open === null) return;
      overCard = true;
      cancelClosing();
    },
    leaveCard() {
      overCard = false;
      closeSoon();
    },
    dismiss() {
      cancelPending();
      overCard = false;
      close();
    },
    current: () => open,
    pendingKey: () => pending?.key ?? null,
  };
}
