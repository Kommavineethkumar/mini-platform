// Smooth-flow reveal for the reply that is streaming right now. Tokens arrive in bursts; showing each burst at once makes the text
// jump. The hook below hands back a growing prefix of the received text, a few characters per animation frame, faster the more is
// waiting, so the reply reads as a steady flow and never lags far behind what has arrived.
import { useEffect, useRef, useState } from "preact/hooks";
import { reducedMotion } from "@mini/kit";

/** The least a frame reveals, and the most. At 60 fps the floor is about 120 characters a second. */
const MIN_STEP = 2;
const MAX_STEP = 48;
/** A frame reveals this share of the backlog, so a long backlog drains in roughly this many frames however long it is. */
const DRAIN_FRAMES = 10;

/** How many characters of `text` to show next, given how many are shown. Never ends between the halves of a surrogate pair. */
export function nextShown(text: string, shown: number): number {
  const backlog = text.length - shown;
  if (backlog <= 0) return text.length;
  const step = Math.min(MAX_STEP, Math.max(MIN_STEP, Math.ceil(backlog / DRAIN_FRAMES)));
  let to = Math.min(text.length, shown + step);
  const last = text.charCodeAt(to - 1);
  if (to < text.length && last >= 0xd800 && last <= 0xdbff) to++;
  return to;
}

/**
 * `text` revealed a little each frame while `live`. Anything else shows `text` whole: a finished run, a replayed one, a reader who
 * asked for reduced motion, and the frame the run ends on (what is left is flushed, not played out). Text that is replaced rather
 * than extended also shows at once.
 */
export function useFlowedText(text: string, live: boolean): string {
  const [shown, setShown] = useState(text.length);
  const seen = useRef(text);
  const flowing = live && !reducedMotion();
  const target = useRef(text);
  target.current = text;

  useEffect(() => {
    if (!flowing) {
      seen.current = text;
      setShown(text.length);
      return;
    }
    if (!text.startsWith(seen.current.slice(0, Math.min(seen.current.length, shown)))) setShown(text.length);
    seen.current = text;
    if (shown >= text.length) return;
    const frame = requestAnimationFrame(() => setShown((n) => nextShown(target.current, Math.min(n, target.current.length))));
    return () => cancelAnimationFrame(frame);
  }, [text, flowing, shown]);

  return flowing ? text.slice(0, Math.min(shown, text.length)) : text;
}
