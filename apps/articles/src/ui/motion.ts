// The row a person opens grows into the article: its title starts where the row's title stood and lands as the article's.
// Transform and opacity only, on the kit's settling curve; with less motion the article's own short fade is all there is.
import { motionLevel, personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export interface From { left: number; top: number; size: number }

export function placeOfTitle(row: Element | null): From | null {
  const title = row?.querySelector(".row-title");
  if (!title) return null;
  const r = title.getBoundingClientRect();
  return { left: r.left, top: r.top, size: Number.parseFloat(getComputedStyle(title).fontSize) || 16 };
}

const clamp = (n: number, by: number) => Math.max(-by, Math.min(by, n));
/** `beside`: the article is next to the list, so the title only leans toward the row instead of crossing the window. */
export function growTitle(el: HTMLElement, from: From, beside: boolean): void {
  if (motionLevel() !== "full" || typeof el.animate !== "function") return;
  const r = el.getBoundingClientRect(), css = getComputedStyle(el);
  const x = from.left - r.left, y = from.top - r.top, size = Number.parseFloat(css.fontSize) || from.size;
  const move = beside ? `translate(${clamp(x, 28)}px, ${clamp(y, 120)}px) scale(.94)` : `translate(${x}px, ${y}px) scale(${from.size / size})`;
  const ms = Number.parseFloat(css.getPropertyValue("--dur-settle")) || 320;
  el.animate([{ transform: move, opacity: beside ? 0 : 0.4 }, { transform: "none", opacity: 1 }], { duration: ms, easing: css.getPropertyValue("--ease-settle").trim() || "ease-out" });
}

/**
 * What the list side shows (a tab, the search, the short version) was replaced by a press: it settles. Pages with a Back button of their
 * own settle as they come (`mini-settle-sm`), so they pass "" and only the way back from them is one here.
 */
export function usePageSettles(page: RefObject<HTMLElement | null>, shows: string): void {
  const last = useRef(shows);
  useLayoutEffect(() => {
    if (last.current === shows) return;
    last.current = shows;
    if (shows && page.current && personActed()) settle(page.current, SETTLE_SM);
  }, [shows]);
}
