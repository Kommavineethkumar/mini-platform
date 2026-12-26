// A button that goes on for as long as it is held: the + and - of a number. Ten minutes to forty was thirty presses. The first step is
// the press itself, as before; after a moment it repeats, slowly and then faster. It stops when the button is let go, when the pointer
// leaves it, when the window loses the person, and when there is nothing left to step to.
import { useEffect, useRef } from "preact/hooks";

/** ms: how long before the first repeat, between the first ones, and between those after `RUN` steps. */
export const HOLD = { wait: 400, step: 110, fast: 45, run: 12 } as const;

export function useHoldPress(step: () => void, on = true): { onPointerDown: (e: PointerEvent) => void; onPointerLeave: () => void; onClick: () => void; onContextMenu: (e: Event) => void } {
  const latest = useRef(step);
  latest.current = step;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(0);
  const stop = () => { clearTimeout(timer.current); timer.current = undefined; };
  useEffect(() => { if (!on) stop(); }, [on]);
  // A button that turned itself off at the last number is sent no "let go" of its own, so the window is asked.
  useEffect(() => {
    const all = ["pointerup", "pointercancel"] as const;
    for (const t of all) window.addEventListener(t, stop, true);
    // Not caught on its way down: that also hears each field on the page, and the press itself takes the focus from the one typed in.
    window.addEventListener("blur", stop);
    return () => { stop(); for (const t of all) window.removeEventListener(t, stop, true); window.removeEventListener("blur", stop); };
  }, []);
  const again = () => {
    held.current += 1;
    latest.current();
    timer.current = setTimeout(again, held.current < HOLD.run ? HOLD.step : HOLD.fast);
  };
  return {
    onPointerDown: (e) => { stop(); held.current = 0; if (e.button === 0) timer.current = setTimeout(again, HOLD.wait); },
    onPointerLeave: stop,
    // The click that ends a hold is not one more step.
    onClick: () => { stop(); const was = held.current; held.current = 0; if (!was) latest.current(); },
    // A finger held down asks for a menu on some devices.
    onContextMenu: (e) => { if (timer.current !== undefined || held.current) e.preventDefault(); },
  };
}
