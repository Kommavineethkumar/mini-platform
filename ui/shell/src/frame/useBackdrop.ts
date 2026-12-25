// Shared modal backdrop press handler for shell dialogs (`Cairn`, `DeskTape`, `PassingPaper`).
import { useEffect, useRef } from "preact/hooks";
import { useExit } from "@mini/kit";

/** A press on the dim backdrop (not the dialog) closes it. */
export function useBackdrop(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const down = (e: PointerEvent) => {
      if (e.target === el) latest.current();
    };
    el.addEventListener("pointerdown", down);
    return () => el.removeEventListener("pointerdown", down);
  }, []);
  return ref;
}
