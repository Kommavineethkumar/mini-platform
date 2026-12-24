// The line across the page where the person will stop ("Read to here", Labs), with the ribbon's end on it: in the gap under the page
// in the page view, after the page's text in the reading view. It says when it comes on screen; reached, the end is tied in a bow.
import { useEffect, useRef } from "preact/hooks";

/** Two loops, two tails and a knot. Drawn, not lettered: `Bow` stands beside words that say the same. */
export const Bow = () => (
  <svg class="sit-bow" viewBox="0 0 28 18" aria-hidden="true">
    <path class="sit-tail" d="M13 9 8 17M15 9l5 8" />
    <path class="sit-loop" d="M14 8C10 1 3 0 2 4s6 6 12 4Z" />
    <path class="sit-loop" d="M14 8c4-7 11-8 12-4s-6 6-12 4Z" />
    <circle cx="14" cy="8" r="2.2" />
  </svg>
);

export function StopLine({ done, onSeen }: { done: boolean; onSeen(seen: boolean): void }) {
  const box = useRef<HTMLDivElement>(null), tell = useRef(onSeen);
  tell.current = onSeen;
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver((rows) => { const last = rows.at(-1); if (last) tell.current(last.isIntersecting); }, { root: el.closest(".stage") });
    io.observe(el);
    return () => { io.disconnect(); tell.current(false); };
  }, []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule with words on it, which an <hr> cannot hold; it takes no press
    <div ref={box} class="sit-stop" role="separator" aria-label="Stop here" data-done={done ? "" : undefined}>
      <span aria-hidden="true">Stop here</span>
      {done ? <Bow /> : <i class="sit-end" aria-hidden="true" />}
    </div>
  );
}
