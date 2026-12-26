// Words selected in an article are from its web page, not from "Articles": Mini's selection card (save to Notes, ask about it) gets the
// page's address and title with them, as it does for a page in the Browser. Nothing goes anywhere before the person presses something
// there, and then only the words they selected.
import { mini, sourceUrl } from "@mini/sdk";
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/** Where the article's own words are: its title and its text, not the bar, the note about a short post, or what comes next. */
const WORDS = ".art h1, .art-body";
const inWords = (n: Node | null, pane: Element): boolean => { const at = (n instanceof Element ? n : n?.parentElement)?.closest(WORDS); return !!at && pane.contains(at); };

/** The page the selected words are from. Null for anything else, or a page without a web address: then it is Articles' own, as before. */
export function originOf(page: { url: string; title: string }, pane: Element | null, editable: boolean): { url: string; title?: string } | null {
  if (editable || !pane) return null;
  const sel = pane.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !inWords(sel.anchorNode, pane) || !inWords(sel.focusNode, pane)) return null;
  const url = sourceUrl(page.url);
  return url ? { url, ...(page.title ? { title: page.title } : {}) } : null;
}

/** Says so while the article is open. */
export function useOrigin(page: { url: string; title: string }, scroller: RefObject<HTMLElement>): void {
  const now = useRef(page);
  now.current = page;
  useEffect(() => mini.ui.selectionFrom(({ editable }) => originOf(now.current, scroller.current, editable)), []);
}
