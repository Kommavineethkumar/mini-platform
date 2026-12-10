/**
 * Reading a view-only lend (Passing paper, labs; CONTRACT § 5, "Scrolling a view-only lend"). A pane lent view only takes no
 * input, so the shell scrolls it for the person: `command view.scroll {x, y, dx, dy}`. The SDK answers it by itself for every
 * app: it scrolls the innermost element under the point that can still move that way, else the page, and answers `{scrolled}`.
 * Nothing is clicked, focused, selected or changed. An app may register its own `view.scroll` handler (`mini.handle`) to do
 * better; that one wins.
 */
import { parseScrollRequest, scrollFrom, type ScrollAnswer } from "@mini/types/viewScroll";

export { VIEW_SCROLL, type ScrollAnswer, type ScrollRequest } from "@mini/types/viewScroll";

/** The SDK's own answer to `view.scroll` in `doc`. Not scrolled when the args are malformed or there is no document. */
export function scrollView(doc: Document | undefined, input: unknown): ScrollAnswer {
  const req = parseScrollRequest(input);
  const top = doc?.scrollingElement ?? doc?.documentElement;
  if (!req || !doc || !top) return { scrolled: false };
  let start: Element | null = null;
  try { start = doc.elementFromPoint(req.x, req.y); } catch { start = null; }
  return { scrolled: scrollFrom(start, top, req.dx, req.dy) };
}
