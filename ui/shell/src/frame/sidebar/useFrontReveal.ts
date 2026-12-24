// Another app comes forward: the sidebar's list shows where it is. With a hundred tabs in the list, bringing Notes forward left it
// scrolled to the tabs, with no note in sight. Its row and items come into view (Browser layout), or its row in use (the other
// layouts, which sort items their own way). A list that shows them already does not move, and nothing moves while a row is dragged,
// lifted or searched for.
import { effect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { RefObject } from "preact";
import { focused } from "../../state/store";
import { CORE } from "../../state/layout";
import { keyOf } from "../../state/sidebarModel";
import { sbDrag, sbKeyLift } from "./dnd";

/** An app that was just opened draws its first rows a moment later: how many frames to wait for one. */
const FRAMES_TO_WAIT = 30;

interface Span { top: number; bottom: number }
/** How far to scroll so `block` shows in `view`: nothing when it does; one taller than the view starts at its top. */
export function scrollToShow(block: Span, view: Span): number {
  if (block.top >= view.top && block.bottom <= view.bottom) return 0;
  if (block.top < view.top || block.bottom - block.top > view.bottom - view.top) return block.top - view.top;
  return block.bottom - view.bottom;
}

/** What to show of an app in the list: its own row with its items, else its row in use, else its first. */
function blockOf(nav: HTMLElement, appId: string): { block: Span; at?: Span | undefined; box?: Element | null } | null {
  const span = (el: Element | null | undefined): Span | undefined => { const r = el?.getBoundingClientRect(); return r && r.bottom > r.top ? { top: r.top, bottom: r.bottom } : undefined; };
  const own = [...nav.querySelectorAll<HTMLElement>(".sb-openapp[data-front]")].find((el) => el.dataset.openApp === appId);
  if (own) {
    const top = span(own), items = own.nextElementSibling?.classList.contains("sb-appitems") ? own.nextElementSibling : null;
    return top ? { block: { top: top.top, bottom: span(items)?.bottom ?? top.bottom }, at: span(items?.querySelector(".sb-item.sel")), box: items } : null;
  }
  const rows = [...nav.querySelectorAll<HTMLElement>(".sb-item[data-entry]")].filter((el) => el.dataset.entry?.startsWith(keyOf({ appId, id: "" })));
  const row = span(rows.find((r) => r.classList.contains("sel")) ?? rows[0]);
  return row ? { block: row } : null;
}

export function useFrontReveal(list: RefObject<HTMLElement>): void {
  useEffect(() => {
    let last: string | null | undefined;
    let frame = 0;
    const stop = effect(() => {
      const f = focused.value;
      const id = f && f.appId !== CORE ? f.appId : null;
      const was = last;
      if (id) last = id;
      // The first app is where the list starts; the same app again, or a page of Mini's own, moves nothing.
      if (!id || was === undefined || id === was) return;
      cancelAnimationFrame(frame);
      let tries = FRAMES_TO_WAIT;
      const reveal = () => {
        const nav = list.current;
        if (!nav || document.activeElement?.closest(".sb-filter") || sbDrag.peek() || sbKeyLift.peek()) return;
        const found = blockOf(nav, id);
        if (!found) { if (--tries > 0) frame = requestAnimationFrame(reveal); return; }
        // The app's rows in their own box first: the one in use shows there.
        if (found.at && found.box) {
          const own = found.box.getBoundingClientRect(), by = scrollToShow(found.at, { top: own.top, bottom: own.bottom });
          if (by && found.box.scrollHeight > found.box.clientHeight + 1) { found.box.scrollTop += by; found.at = { top: found.at.top - by, bottom: found.at.bottom - by }; }
        }
        const box = nav.getBoundingClientRect(), view = { top: box.top, bottom: box.bottom };
        const by = scrollToShow(found.block, view);
        // An app with more rows than fit starts at its name, unless the row in use is further down.
        const at = found.at && { top: found.at.top - by, bottom: found.at.bottom - by };
        nav.scrollTop += by + (at ? scrollToShow(at, view) : 0);
      };
      // One frame for the rows to be drawn, one for what they fold and open.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
    });
    return () => { stop(); cancelAnimationFrame(frame); };
  }, [list]);
}
