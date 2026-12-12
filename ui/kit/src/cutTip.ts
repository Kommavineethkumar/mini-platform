// A tooltip for a name only when the name is actually cut. Mark the element that carries the ellipsis (or the line clamp)
// with `data-cut-tip`; on pointer-over or focus the kit measures it and gives it a `title` with its whole text if the text
// overflows, and takes the `title` off again if it fits (a wider window, a shorter name). Nothing is measured until then, so a
// list of hundreds of rows costs nothing. `longTip` (components.tsx) is the older, length-based version for names that are
// rendered with their title in place; this one is for names whose room changes with the window.
export const CUT_TIP = "data-cut-tip";

/** Sync one element's title with whether its text is cut right now: across a line (ellipsis) or past its last line (clamp). */
export function syncCutTip(el: HTMLElement): void {
  const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (cut && text) { if (el.title !== text) el.title = text; } else if (el.hasAttribute("title")) el.removeAttribute("title");
}

/** Listen on `doc` (capture phase, so it needs no hook in the components); returns the function that stops. */
export function installCutTips(doc: Document = document): () => void {
  const on = (e: Event) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const el = t.closest<HTMLElement>(`[${CUT_TIP}]`);
    if (el) syncCutTip(el);
  };
  doc.addEventListener("pointerover", on, true);
  doc.addEventListener("focusin", on, true);
  return () => { doc.removeEventListener("pointerover", on, true); doc.removeEventListener("focusin", on, true); };
}

// The kit is loaded by the shell and by every app frame: one listener per document, from the first import.
if (typeof document !== "undefined") installCutTips(document);
