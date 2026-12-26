// Filling the whole screen, for the writing mode (calm/) and slides (present/). Mini lets its own apps ask for it
// (`allow="fullscreen"`, AppFrame.tsx); where a window has none, nothing is offered and the view fills Notes as it did.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

export interface FullScreen { can: boolean; on: boolean; toggle: () => void }

const isOn = () => !!document.fullscreenElement;

/** Leaves the full screen it brought about when `open` ends, and no other. */
export function useFullScreen(open: boolean): FullScreen {
  const [on, setOn] = useState(isOn);
  const own = useRef(false);
  useEffect(() => {
    if (!open) return;
    const look = () => { setOn(isOn()); if (!isOn()) own.current = false; };
    look();
    document.addEventListener("fullscreenchange", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
      if (own.current && isOn()) void document.exitFullscreen?.().catch(() => { /* it is leaving already */ });
      own.current = false;
    };
  }, [open]);
  const toggle = useCallback(() => {
    if (isOn()) { void document.exitFullscreen?.().catch(() => {}); return; }
    own.current = true;
    void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => { own.current = false; });
  }, []);
  return { can: document.fullscreenEnabled === true, on, toggle };
}
