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
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const flowing = live && !reducedMotion();
  const target = useRef(text);
  target.current = text;
  const rafRef = useRef(0);

  useEffect(() => {
    if (!flowing) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
      seen.current = text;
      setShown(text.length);
      return;
    }
    const prev = seen.current;
    const prevLen = prev.length;
    const checkLen = Math.min(prevLen, shownRef.current);
    // O(1) extension check: streaming strictly appends to `prev`. Verify length and head/tail anchors before scanning.
    const replaced = checkLen > 0 && (
      text.length < checkLen
      || text.charCodeAt(0) !== prev.charCodeAt(0)
      || text.charCodeAt(checkLen - 1) !== prev.charCodeAt(checkLen - 1)
      || (checkLen <= 64 ? !text.startsWith(prev.slice(0, checkLen)) : text.slice(0, 32) !== prev.slice(0, 32) || text.slice(checkLen - 32, checkLen) !== prev.slice(checkLen - 32, checkLen))
    );
    seen.current = text;
    if (replaced) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
      shownRef.current = text.length;
      setShown(text.length);
      return;
    }
    if (shownRef.current >= text.length) return;
    if (!rafRef.current) {
      const step = () => {
        rafRef.current = 0;
        const cur = target.current;
        const next = nextShown(cur, Math.min(shownRef.current, cur.length));
        shownRef.current = next;
        setShown(next);
        if (next < cur.length) rafRef.current = requestAnimationFrame(step);
      };
      rafRef.current = requestAnimationFrame(step);
    }
  }, [text, flowing]);

  useEffect(() => () => { if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; } }, []);

  return flowing ? text.slice(0, Math.min(shown, text.length)) : text;
}
