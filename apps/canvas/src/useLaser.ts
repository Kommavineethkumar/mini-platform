// The laser in hand (Labs, laser.ts). A tap of K takes it up or puts it down, and a drag then points. Holding K draws for as
// long as it is held, with no button to press; letting go puts the laser back as it was.
import { useEffect, useRef, useState } from "preact/hooks";

/** Let go sooner than this, K was tapped. */
export const LASER_TAP_MS = 250;

export interface LaserInHand {
  /** Whether the laser is up. */
  on: boolean;
  /** Whether K has been held long enough to be more than a tap. */
  held: boolean;
  set(on: boolean): void;
  /** K went down, or the keyboard repeats it while it is held (`again`). */
  press(again?: boolean): void;
}

/** `drawing` is told the moment K goes down and comes up. */
export function useLaser(drawing: (on: boolean) => void): LaserInHand {
  const [on, setOn] = useState(false), [held, setHeld] = useState(false);
  const now = useRef(on), tell = useRef(drawing);
  now.current = on;
  tell.current = drawing;
  const hold = useRef<{ was: boolean; at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const put = (to: boolean) => { now.current = to; setOn(to); };
  const letGo = (tap: boolean) => {
    const h = hold.current;
    if (!h) return;
    hold.current = null;
    clearTimeout(h.timer);
    setHeld(false);
    tell.current(false);
    put(tap && performance.now() - h.at < LASER_TAP_MS ? !h.was : h.was);
  };
  const press = (again = false) => {
    if (again) return;
    // Its last release was never heard.
    letGo(true);
    hold.current = { was: now.current, at: performance.now(), timer: setTimeout(() => setHeld(true), LASER_TAP_MS) };
    put(true);
    tell.current(true);
  };
  const act = useRef(letGo);
  act.current = letGo;
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (e.code === "KeyK" || e.key.toLowerCase() === "k") act.current(true); };
    // A Mac says nothing of a letter let go while Cmd is down.
    const down = (e: KeyboardEvent) => { if (e.key === "Meta") act.current(false); };
    const away = () => act.current(false);
    window.addEventListener("keyup", up, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("blur", away);
      if (hold.current) clearTimeout(hold.current.timer);
    };
  }, []);
  return { on, held, press, set: (to) => { letGo(false); put(to); } };
}
