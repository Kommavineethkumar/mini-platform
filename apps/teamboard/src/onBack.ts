// The person is back: Board is on screen again, or this window has the keyboard again. One return is often heard as both, one
// right after the other, and what was asked at the first is as true at the second, so it is asked once.
import { mini } from "@mini/sdk";

const SAME_RETURN_MS = 500;

/** Calls `again` on each return. Call this right after asking for the first time. Answers what stops it. */
export function onBack(again: () => void): () => void {
  let last = Date.now();
  const ask = () => { last = Date.now(); again(); };
  const onFocus = () => { if (Math.abs(Date.now() - last) >= SAME_RETURN_MS) ask(); };
  const off = mini.on("visibility", (visible) => { if (visible) ask(); });
  window.addEventListener("focus", onFocus);
  return () => { off?.(); window.removeEventListener("focus", onFocus); };
}
