// In a narrow pane the list and the open file take turns, and a box that is not drawn forgets how far it was scrolled. This
// remembers it, so Back to files lands on the rows the person left and not at the top of a long folder.
import { useCallback, useLayoutEffect, useRef, type MutableRef } from "preact/hooks";

/** `view` names what the list shows: another folder, filter or search starts at its own top. Answers the list's `onScroll`. */
export function useKeepPlace(list: MutableRef<HTMLElement | null>, view: string, drawn: boolean, chosen: string | null): () => void {
  const kept = useRef<{ view: string; top: number }>();
  const now = useRef({ view, drawn });
  now.current = { view, drawn };
  const file = useRef(chosen);
  file.current = chosen;
  const was = useRef(drawn);
  useLayoutEffect(() => {
    const back = drawn && !was.current;
    was.current = drawn;
    const box = list.current;
    if (!back || !box) return;
    if (kept.current?.view === view) box.scrollTop = kept.current.top;
    // The person may have gone on to other files meanwhile: the one that was open last is in sight.
    const row = [...box.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === file.current);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [drawn, view, list]);
  return useCallback(() => {
    // Hiding the list resets it to 0 first in some engines, and says so: that is not a place the person went to.
    if (now.current.drawn && list.current) kept.current = { view: now.current.view, top: list.current.scrollTop };
  }, [list]);
}
