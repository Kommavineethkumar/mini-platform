// Escape in a search box that holds words empties it, and only the next Escape goes on: in a dialog the first one used to close the
// whole dialog, and with it the place the person was looking in. One listener for the window, from the first search box on. A box asks
// for it with `data-empties` (Field, for every one with the search glyph).
let on = false;

/** Listen from now on. More calls add nothing. */
export function emptiesFirst(): void {
  if (on || typeof window === "undefined") return;
  on = true;
  // On the window, because an open dialog takes the key on the document before the box gets it.
  window.addEventListener("keydown", (e) => {
    const box = e.target;
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(box instanceof HTMLInputElement) || !box.hasAttribute("data-empties") || box.readOnly || !box.value) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    box.value = "";
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, true);
}
