// A list that costs reads waits until somebody can see it (Home's "Work you gave out" and "With your teams").
import { useEffect, useState } from "preact/hooks";

/** True from the first time the element is on screen. */
export function useOnScreen() {
  const [node, ref] = useState<HTMLElement | null>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (seen || !node) return;
    const io = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(node);
    return () => io.disconnect();
  }, [node, seen]);
  return [ref, seen] as const;
}
