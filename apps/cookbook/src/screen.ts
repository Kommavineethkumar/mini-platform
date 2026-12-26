// The screen while someone cooks: it can fill all of it, and it stays on. Mini lets its own apps ask for both (frameAllow in
// AppFrame.tsx). Where a window can do neither, nothing is offered and cooking goes on as it is.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

const isFull = (): boolean => !!document.fullscreenElement;

/** Whether the screen can be filled, and is. Going away leaves the full screen that was asked for here, and no other. */
export function useFullScreen(): { can: boolean; on: boolean; toggle: () => void } {
  const [on, setOn] = useState(isFull), own = useRef(false);
  useEffect(() => {
    const look = (): void => { setOn(isFull()); if (!isFull()) own.current = false; };
    document.addEventListener("fullscreenchange", look);
    return () => { document.removeEventListener("fullscreenchange", look); if (own.current && isFull()) void document.exitFullscreen().catch(() => { /* it is leaving already */ }); };
  }, []);
  const toggle = useCallback(() => {
    if (isFull()) { void document.exitFullscreen().catch(() => {}); return; }
    own.current = true;
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => { own.current = false; });
  }, []);
  return { can: document.fullscreenEnabled === true, on, toggle };
}

interface Lock { release(): Promise<void> }
/** Keeps the screen on while cooking: a dark one is no use to hands full of dough. */
export function useAwake(): void {
  useEffect(() => {
    const lock = (globalThis.navigator as { wakeLock?: { request(kind: "screen"): Promise<Lock> } } | undefined)?.wakeLock;
    if (!lock) return;
    let held: Lock | null = null, gone = false;
    // The browser lets go of it whenever the page is hidden, so it is asked for again on the way back.
    const take = (): void => {
      if (gone || document.visibilityState !== "visible") return;
      lock.request("screen").then((l) => { if (gone) void l.release().catch(() => {}); else held = l; }, () => { /* the screen follows the computer's own setting */ });
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => { gone = true; document.removeEventListener("visibilitychange", take); void held?.release().catch(() => {}); };
  }, []);
}
