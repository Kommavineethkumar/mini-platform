// Text selected in Reader mode keeps its source. The Browser's own selection report reads the page, so it is off while Reader
// covers it (lasso.ts); the SDK then reported Reader's text from this document without saying which page it is from, and did so
// for a private tab too, so Ask, Save to Notes and a cable could take its words. The Browser now answers for its own document
// (`mini.ui.selectionFrom`): Reader's text carries the page's address and title, and while a private tab is in front nothing
// selected here (Reader, the address, the find field) is reported at all.
import type { SelectionOrigin } from "@mini/sdk";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { activeTab } from "./state";

/** Where Reader draws the article's own words, exactly as the page has them: not a rewrite, a shortened version or the highlights rail. */
const WORDS = ".reader [data-b], .reader [data-tb]";

const inWords = (n: Node | null | undefined): boolean => !!(n && (n.nodeType === 1 ? (n as Element) : n.parentElement)?.closest?.(WORDS));

/** The words selected in Reader's article: "" when Reader is open with none, undefined when Reader is not open. */
export function readerSelectedText(doc: Document = document): string | undefined {
  if (!doc.querySelector(WORDS)) return undefined;
  const sel = doc.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !inWords(sel.anchorNode) || !inWords(sel.focusNode)) return "";
  return sel.toString().trim().slice(0, 4000);
}

/** What the Browser says about text selected in its own document, for the tab in front. */
export function selectionOrigin(tab: Pick<Tab, "url" | "title" | "private"> | null | undefined, editable: boolean, doc: Document = document): SelectionOrigin | null {
  if (tab?.private) return { private: true };
  if (!tab || editable || !isWebUrl(tab.url) || !readerSelectedText(doc)) return null;
  return { url: tab.url, ...(tab.title ? { title: tab.title } : {}) };
}

/** Say it for this view. `pageOf` answers the page a tab shows: a saved copy on the Read later page is text of the page it was saved from (readLater.ts). Returns a function that stops it. A shell double without the hook has nothing to tell. */
export function watchReaderSelection(m: { ui?: { selectionFrom?(fn: (sel: { editable: boolean }) => SelectionOrigin | null): () => void } }, pageOf: (t: Tab | null | undefined) => Tab | null | undefined = (t) => t): () => void {
  return m.ui?.selectionFrom?.((sel) => selectionOrigin(pageOf(activeTab.peek()), sel.editable)) ?? (() => {});
}
