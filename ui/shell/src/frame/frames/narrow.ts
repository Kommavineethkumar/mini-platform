// The narrow width as a hook, shared by every frame that changes shape there (leaf, ruler, poster). The width itself is
// NARROW_MAX in ./drawer.ts, the shell's breakpoint.
import { useEffect, useRef, useState } from "preact/hooks";
import { NARROW_MAX } from "./drawer";

const QUERY = `(max-width: ${NARROW_MAX}px)`;

/** Whether the window is at the narrow width, following it as it changes. `onChange` runs when the window crosses the width
 *  (never on mount). Wide when the window has no `matchMedia`. The listener is removed on unmount. */
export function useNarrow(onChange?: (narrow: boolean) => void): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(QUERY).matches ?? false);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    const mq = window.matchMedia?.(QUERY);
    if (!mq) return;
    setNarrow(mq.matches);
    const change = () => {
      setNarrow(mq.matches);
      changed.current?.(mq.matches);
    };
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  return narrow;
}
