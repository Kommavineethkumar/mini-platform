// Escape inside a small form that stands in a sheet or beside the list: it is answered by the form, not by what the form is in. The
// kit's overlays listen on the document before anything in them does, so this listens one step earlier.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

export function useEscapeHere(box: RefObject<HTMLElement | null>, on: boolean, answer: () => void): void {
  const latest = useRef(answer);
  latest.current = answer;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape" || e.isComposing || !box.current?.contains(e.target as Node | null)) return; e.preventDefault(); e.stopPropagation(); latest.current(); };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on]);
}
