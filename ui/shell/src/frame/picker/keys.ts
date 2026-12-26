// Small keyboard pieces the launcher's parts share.
import { createContext } from "preact";
import { useContext, useEffect, useRef } from "preact/hooks";
import { platformKind } from "@mini/kit";
import { shortcutMatches } from "@mini/types/topbar";

export const onMac = (): boolean => platformKind() === "mac";
export const keyIs = (chord: string, e: KeyboardEvent): boolean => shortcutMatches(chord, e, onMac());

/** An input method is choosing text with this press. WebKit ends one with a Return that only `keyCode` 229 gives away. */
export const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;

/** A Return still held down, or the key that opened the launcher: the press is done, and must not answer the question it led to nor
 *  open a menu. In a box of several lines a held Return goes on breaking lines. */
export const heldOn = (e: KeyboardEvent): boolean => e.repeat && (keyIs("Mod+K", e) || (e.key === "Enter" && (e.metaKey || e.ctrlKey || (e.target as Element | null)?.tagName !== "TEXTAREA")));

/** What Escape closes first: the last layer that opened (the Actions menu, a form, a place) before the launcher itself. */
export type Layers = (() => void)[];
export const LayersContext = createContext<{ current: Layers }>({ current: [] });
export function useLayer(onEscape: () => void): void {
  const layers = useContext(LayersContext);
  const fn = useRef(onEscape);
  fn.current = onEscape;
  useEffect(() => {
    const layer = () => fn.current();
    layers.current.push(layer);
    return () => { layers.current = layers.current.filter((x) => x !== layer); };
  }, [layers]);
}

/** How many rows Page Up and Page Down go: about what is in sight, with a row or two to keep the place by. */
export const PAGE_ROWS = 8;
/** The next option for an arrow key or a page key in a list, or in a grid of `cols` columns; null for a key that moves nothing. */
export function moveBy(key: string, at: number, count: number, cols = 1): number | null {
  const to = key === "ArrowDown" ? at + cols : key === "ArrowUp" ? at - cols : cols > 1 && key === "ArrowRight" ? at + 1 : cols > 1 && key === "ArrowLeft" ? at - 1 : key === "PageDown" ? at + PAGE_ROWS * cols : key === "PageUp" ? at - PAGE_ROWS * cols : null;
  if (to === null || !count) return null;
  return Math.max(0, Math.min(count - 1, to));
}
