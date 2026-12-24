import { reducedMotion } from "@mini/kit";

/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}

/** Scroll what just arrived to the top of what it scrolls in, or only as far as it needs. Still where the person asks for less motion. */
export function bringIntoView(el: Element | null | undefined): void {
  el?.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
}
