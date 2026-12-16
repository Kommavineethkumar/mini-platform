// The zoom readout in the toolbar ("125%", the Zoom to fit button) already says how close the board is, so there is no
// second pill on the board. Instead, while the zoom is changing (wheel, pinch, keys, fit), a thin line under the number
// fades in, and it fades away once the zoom has rested for a moment, so the eye finds the number when it matters.
// The line is decoration only: the button's label ("Zoom to fit, now 125%") stays the accessible path and is not a live
// region, so nothing is announced while zooming; once the zoom has rested the board's status line says it once
// (boardSay.ts, BoardView). Reduced motion: the line appears and goes without a fade (styles.css).
import { useEffect, useRef, useState } from "preact/hooks";

/** How long the zoom stays still before the readout's line fades away. */
export const ZOOM_REST_MS = 1500;

/**
 * True from a change of `zoom` until it has rested for `restMs`. The first value (opening the board) does not count,
 * so a board opens calm.
 */
export function useZoomStirring(zoom: number, restMs = ZOOM_REST_MS): boolean {
  const [stirring, setStirring] = useState(false);
  const first = useRef(zoom);
  const seen = useRef(false);
  useEffect(() => {
    if (!seen.current) {
      if (zoom === first.current) return;
      seen.current = true;
    }
    setStirring(true);
    const t = setTimeout(() => setStirring(false), restMs);
    return () => clearTimeout(t);
  }, [zoom, restMs]);
  return stirring;
}
