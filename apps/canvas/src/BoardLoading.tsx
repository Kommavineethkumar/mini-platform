// While the board room opens: a quiet outline of a board instead of a spinner, and only once the wait is noticeable,
// so a fast open never flashes. The words are for screen readers; the shapes are decoration.
import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";

/** How long an open may take before the skeleton shows. */
export const LOADING_DELAY_MS = 250;

/** True once `on` has stayed true for `ms`; false again at once when it turns off. */
export function useDelayed(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) { setLate(false); return; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && late;
}

export function BoardLoading({ on }: { on: boolean }): JSX.Element | null {
  const shown = useDelayed(on, LOADING_DELAY_MS);
  if (!shown) return null;
  return (
    <div class="board-loading">
      <div class="board-skeleton" aria-hidden="true"><span /><span /><span /><span /></div>
      <p class="sr-only" role="status">Loading the board</p>
    </div>
  );
}
