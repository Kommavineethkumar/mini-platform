// While a menu is open, the OS tooltip (`title`) of what is under the pointer stays away.
//
// The OS draws that tooltip above everything in the page. The menu's backdrop keeps the pointer off the row beneath, but only
// once the menu may show: over a web page it first waits for the page to make way (overlay.ts `useOverlayReady`), and until then
// it takes no pointer events. A pointer that moved a little in that moment brought up the row's tooltip, which then stayed on top
// of the menu for as long as the pointer rested. So the titles are lifted off when the menu mounts and put back when it goes.
import { useLayoutEffect } from "preact/hooks";

/** Lift the `title` off whatever is, or comes, under the pointer in `doc`; returns the function that puts them all back. */
export function quietTitles(doc: Document = document): () => void {
  const lifted = new Map<Element, string>();
  const lift = (from: Element | null) => {
    for (let el = from?.closest("[title]") ?? null; el; el = el.parentElement?.closest("[title]") ?? null) {
      const t = el.getAttribute("title");
      if (!t || el.closest(".mini-menu")) continue; // the menu's own rows keep theirs
      lifted.set(el, t);
      el.removeAttribute("title");
    }
  };
  // The deepest hovered element is the last one in document order; no engine without `:hover` has a tooltip to keep away.
  try { lift([...doc.querySelectorAll(":hover")].pop() ?? null); } catch { /* nothing is hovered */ }
  // After cutTip.ts, whose listener is also on the document and was there first: a title it sets on this very event goes too.
  const over = (e: Event) => { if (e.target instanceof Element) lift(e.target); };
  doc.addEventListener("pointerover", over, true);
  return () => {
    doc.removeEventListener("pointerover", over, true);
    // One the page has set again meanwhile is newer than ours.
    for (const [el, t] of lifted) if (!el.hasAttribute("title")) el.setAttribute("title", t);
    lifted.clear();
  };
}

/** `quietTitles` for as long as the component is mounted. */
export function useQuietTitles(): void {
  useLayoutEffect(() => quietTitles(), []);
}
