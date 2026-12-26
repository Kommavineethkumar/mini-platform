// Escape in a search box that holds words empties it, and only the next Escape goes on. In a dialog the first one used to close the
// whole dialog, and with it the place the person was looking in. One pair of listeners for the window, from the first search box on.
//
// In a dialog, a side sheet or a menu the box comes first, as it does in the list search of every app (`SearchField`). On a page the app
// is asked first: one that closes its search and keeps the words for next time goes on doing that, and a box whose Escape nobody
// answered is emptied. `data-own-escape` around a box says the same in a layer: a search that a press opened, and Escape puts away.
// A box asks for all this with `data-empties` (Field, for every one with the search glyph).
const LAYER = '[aria-modal="true"], [role="dialog"], [role="menu"], [role="listbox"]';
let on = false;

function empty(e: KeyboardEvent, first: boolean): void {
  const box = e.target;
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(box instanceof HTMLInputElement) || !box.hasAttribute("data-empties") || box.readOnly || !box.value) return;
  if (first && box.getAttribute("data-empties") !== "first" && (!box.closest(LAYER) || box.closest("[data-own-escape]"))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  box.value = "";
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Listen from now on. More calls add nothing. */
export function emptiesFirst(): void {
  if (on || typeof window === "undefined") return;
  on = true;
  // On the window, because an open dialog takes the key on the document before the box gets it.
  window.addEventListener("keydown", (e) => empty(e, true), true);
  window.addEventListener("keydown", (e) => empty(e, false));
}
