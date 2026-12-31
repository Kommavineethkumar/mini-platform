// When the Reader comes back to somebody: it is in sight again, or it takes the keyboard back from a pane beside it or from another
// window. A task may have been moved in Board meanwhile, so what the Reader says of it is asked again then. Never on a timer.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";

/** Coming back is heard more than once: one look is enough. */
const AGAIN_MS = 1000;

/** Calls `look` on coming back, unless `looked` says that it was just done. */
export function useCameBack(looked: { current: number }, look: () => void): void {
  const now = useRef(look);
  now.current = look;
  useEffect(() => {
    const back = () => {
      if (Date.now() - looked.current < AGAIN_MS) return;
      looked.current = Date.now();
      now.current();
    };
    const off = mini.on("visibility", (visible) => { if (visible) back(); });
    window.addEventListener("focus", back);
    return () => { off(); window.removeEventListener("focus", back); };
  }, []);
}
