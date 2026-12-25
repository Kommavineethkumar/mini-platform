// Whether a panel stands beside the note's text or over it: a column from a width of the editor on, a sheet below it. Shared by the
// panels of one family: "Your sources" and "Find support for this" (support/).
import { useLayoutEffect, useState } from "preact/hooks";
import type { Mode, Ref } from "../ui/types";

/** The column stands beside the text from this width of the editor on; two texts side by side need more. */
export const GATHER_FROM = { one: 600, split: 960 };

/** `ready`: the editor was measured. Nothing is measured while the panel is away. */
export function useRoom(editor: Ref<HTMLElement | null>, shown: boolean, mode: Mode): { column: boolean; ready: boolean } {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = editor.current;
    if (!shown || !el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown, editor]);
  return { column: shown && width >= (mode === "split" ? GATHER_FROM.split : GATHER_FROM.one), ready: width > 0 };
}
