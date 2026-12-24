// How wide the app is, not the window: it lives in panes of any size. "l" and "xl" show the list beside the article.
import type { RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";

export type Size = "s" | "m" | "l" | "xl";
export const WIDE = 860;
export const sizeOf = (width: number): Size => (width < 400 ? "s" : width < WIDE ? "m" : width < 1200 ? "l" : "xl");

export function useSize(ref: RefObject<HTMLElement>): Size {
  const [size, setSize] = useState<Size>("m");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setSize(sizeOf(el.clientWidth)); };
    read();
    if (typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return size;
}
