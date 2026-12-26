// A link that opens outside Mini (`<a target="_blank">`), on a real press, opened with `window.open`.
//
// On macOS the desktop window asks its navigation rule about such a link before it asks what a new window should do, and that
// rule keeps the shell and every app frame on Mini's own address: the link is cancelled and nothing opens, with no word of it.
// `window.open` goes straight to the new-window rule, which hands the link to the system browser (or the mail, phone or
// messages app). Everywhere else the two do the same, so there is one way on every platform.
//
// A frame that may not open windows (an app that did not come with Mini) gets nothing from either.

const OUTSIDE = /^(?:https?|mailto|tel|sms):/i;

/** The address of the link a press lands on, when it is one that opens outside. */
function outsideLink(e: MouseEvent): string | null {
  const at = (e.composedPath?.()[0] ?? e.target) as Element | null;
  const a = typeof at?.closest === "function" ? at.closest<HTMLAnchorElement>("a[href]") : null;
  return a && a.target === "_blank" && !a.hasAttribute("download") && OUTSIDE.test(a.href) ? a.href : null;
}

/**
 * Open the document's outside links with `window.open`. The page keeps first claim: a press it took (`defaultPrevented`) is left
 * alone, and so is one a script made, which has the browser's own answer. Returns a function that stops.
 */
export function installNewWindowLinks(doc: Document): () => void {
  const win = doc.defaultView;
  if (!win) return () => {};
  const onPress = (e: MouseEvent) => {
    if (!e.isTrusted || e.defaultPrevented || e.button > 1) return;
    const url = outsideLink(e);
    if (!url) return;
    e.preventDefault();
    win.open(url, "_blank", "noopener,noreferrer");
  };
  win.addEventListener("click", onPress);
  win.addEventListener("auxclick", onPress);
  return () => { win.removeEventListener("click", onPress); win.removeEventListener("auxclick", onPress); };
}
