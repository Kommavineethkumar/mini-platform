// Keeps a closing piece of the page on screen a moment longer, marked as leaving, so CSS can fade it out instead of
// letting it vanish. While it leaves it is inert (see `leavingProps`), so nothing in it can be clicked or focused.
// With `ms` at 0 (less motion, or a close that must be instant) it goes in the same render, with no leaving frame.
import { useEffect, useRef, useState } from "preact/hooks";

/** How long the Layers or Comments pane takes to slide and fade out once closed: a little over the kit's exit duration (--dur-exit), so the CSS exit always finishes first. */
export const PANE_EXIT_MS = 140;

/** How long a notice at the bottom (Undo after a delete, Saved after an export, a problem) takes to fade out: as the panes. */
export const NOTICE_EXIT_MS = PANE_EXIT_MS;

export interface Leaving {
  /** Whether to render the piece at all. */
  mounted: boolean;
  /** Whether it is on its way out: rendered, but closed. */
  leaving: boolean;
}

export function useLeaving(open: boolean, ms: number): Leaving {
  // `kept` is true once the piece has been shown, and stays true until its exit has run.
  const [kept, setKept] = useState(open);
  const instant = !(ms > 0);
  useEffect(() => {
    if (open) { setKept(true); return; }
    if (instant) { setKept(false); return; }
    const t = setTimeout(() => setKept(false), ms);
    return () => clearTimeout(t);
  }, [open, ms, instant]);
  if (open) return { mounted: true, leaving: false };
  if (instant || !kept) return { mounted: false, leaving: false };
  return { mounted: true, leaving: true };
}

/**
 * useLeaving for a piece drawn from a value (a notice and its words): while it leaves, the last value it had is kept, so
 * it fades out as it was rather than going blank. A new value while it leaves takes its place at once (one at a time).
 */
export function useLeavingValue<T>(value: T | null | undefined, ms: number): { value: T | null; leaving: boolean } {
  const last = useRef<T | null>(value ?? null);
  const shown = value !== null && value !== undefined;
  if (shown) last.current = value;
  const { mounted, leaving } = useLeaving(shown, ms);
  if (!mounted) { last.current = null; return { value: null, leaving: false }; }
  return { value: shown ? value : last.current, leaving };
}

/** The attributes a leaving piece carries: marked for CSS, hidden from assistive tech and out of reach of the keyboard. */
export function leavingProps(leaving: boolean): Record<string, string | boolean> {
  // `inert` is a boolean property: Preact sets it as one, and an empty string would read as false.
  return leaving ? { "data-leaving": "", "aria-hidden": "true", inert: true } : {};
}
