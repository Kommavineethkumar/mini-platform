// The row a person opens grows into the article: its title starts where the row's title stood and lands as the article's.
// Transform and opacity only, on the kit's settling curve; with less motion the article's own short fade is all there is.
import { leaveGhost, leaveRow, motionLevel, personActed, SETTLE_SM, settle } from "@mini/kit";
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

/** A bar over or under the article (Find, Reading aloud) that goes leaves a fading picture where it stood. It comes in by its own CSS. */
export function useBarLeaves(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = bar.current;
    return () => {
      const pane = el?.parentElement;
      if (!el || !pane || typeof el.animate !== "function") return;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) leaveRow(el, pane, { x: r.left, y: r.top, w: r.width, h: r.height });
    };
  }, []);
}

/**
 * Find opens over the text, and the lines being read stay where they are on the screen: what the bar takes from the top is scrolled
 * away, and given back when it closes. At the very top only the space over the title is taken, so the title is still in sight.
 * `came`: the bar came with the article, which was laid out under it from the start.
 */
export function useTextStays(bar: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, came: boolean): void {
  useLayoutEffect(() => {
    const el = bar.current, text = scroller.current;
    if (!el || !text) return;
    const high = el.offsetHeight, art = text.querySelector(".art");
    if (!came) text.scrollTop += text.scrollTop > 0 || !art ? high : Math.min(high, Number.parseFloat(getComputedStyle(art).paddingTop) || 0);
    return () => { text.scrollTop = Math.max(0, text.scrollTop - high); };
  }, []);
}

/** A longer text than this goes back without a picture of itself: drawing it twice would take longer than the fade. */
const PICTURE_MOST = 2500;
/** Back from an article that lies over the list: called at the press, while it is still there. It fades off, a little smaller. */
export function articleLeaves(pane: HTMLElement | null | undefined): void {
  if (pane && personActed() && pane.getElementsByTagName("*").length <= PICTURE_MOST) leaveGhost(pane);
}
/** And the list it lay over comes back up, once the keyboard is on its row. */
export function listReturns(page: HTMLElement | null): void {
  if (page && personActed()) settle(page, SETTLE_SM);
}
