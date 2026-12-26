// A row with a "More" button has one menu, however it is asked for: a right-click anywhere on the row, a long press by touch, or the
// menu key opens the very menu of that button, at the pointer. The button is pressed for the person, so the two never offer
// different things. A row is a list item, a table row or a ListRow; any other box says `data-row-menu`. A row with a menu of its own
// for a right-click keeps it: this only hears what nobody answered.
const ROW = "li, tr, .mini-lr, [data-row-menu]";
const MENU = 'button[aria-haspopup="menu"]:not(:disabled)';
/** What has the system's menu: a field, to paste into it, and a link in the words. */
const SYSTEM = "input, textarea, select, [contenteditable], a[href]:not(.mini-lr-main), video, audio";
/** Where the menu is asked for, until it opens: it is drawn a moment after the press. */
const SPOT_MS = 400;
let spot: { x: number; y: number; until: number } | null = null;

/** For the menu that opens now (Popover): the place of the right-click that asked for it, once. */
export function takeMenuSpot(): { x: number; y: number } | null {
  const s = spot;
  spot = null;
  return s && Date.now() < s.until ? { x: s.x, y: s.y } : null;
}

/** The "More" (or "Actions for…") button of the row `at` is in, and not of a row within it. One that opens the choices of one thing ("Not now", "Move to…") is not that. */
export function rowMenuButton(at: Element): HTMLButtonElement | undefined {
  const line = at.closest(ROW);
  // A ListRow in a list item with its button beside it.
  for (let row = line; row; row = row.matches(".mini-lr") ? row.parentElement?.closest(ROW) ?? null : null) {
    const own = [...row.querySelectorAll<HTMLButtonElement>(MENU)].filter((b) => /^(More|Actions)\b/.test(b.getAttribute("aria-label") ?? "") && within(b, row as Element));
    if (own.length === 1) return own[0];
  }
  return undefined;
}
/** Whether no other row stands between them; a ListRow drawn in the list item is the same row. */
const within = (el: Element, row: Element): boolean => { const own = el.closest(ROW); return own === row || (own?.matches(".mini-lr") === true && own.parentElement?.closest(ROW) === row); };

/** The right-clicks something on the page took. `defaultPrevented` does not say it: the desktop prevents every one in Mini's own window before the page hears it (scripts.rs). */
const taken = new WeakSet<Event>();
function onFirst(e: MouseEvent): void {
  const prevent = e.preventDefault.bind(e);
  Object.defineProperty(e, "preventDefault", { configurable: true, value: () => { taken.add(e); prevent(); } });
}
function onContextMenu(e: MouseEvent): void {
  const at = e.target;
  if (taken.has(e) || !(at instanceof Element) || at.closest(SYSTEM)) return;
  const button = rowMenuButton(at);
  if (!button) return;
  // Words that are selected in the row are there to be copied.
  const words = at.ownerDocument.getSelection?.();
  if (words && !words.isCollapsed && words.anchorNode && button.closest(ROW)?.contains(words.anchorNode)) return;
  e.preventDefault();
  // From a screen reader there may be no pointer: the menu opens at its button.
  spot = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY, until: Date.now() + SPOT_MS } : null;
  button.click();
}

/** Set by the menu key until the system's own right-click for it came, or a pointer was pressed. */
let keyed: "answered" | "nobody" | null = null;
/**
 * The menu key, or Shift and F10, asks for the menu of what has the focus, for every right-click menu of an app. A Mac sends no
 * right-click for them, and WebKitGTK sends it from under the focused row, so the next row would answer: the system's own is let go by.
 */
function onMenuKey(e: KeyboardEvent): void {
  const at = e.target;
  if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
  if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey || !(at instanceof Element) || at.closest(SYSTEM) || at === at.ownerDocument.body) return;
  const r = at.getBoundingClientRect();
  const ask = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, button: 2, clientX: r.left + Math.min(16, r.width / 2), clientY: r.bottom - Math.min(4, r.height / 2) });
  at.dispatchEvent(ask);
  keyed = taken.has(ask) ? "answered" : "nobody";
  if (keyed === "answered") e.preventDefault();
}
/** The system's right-click for a key that was heard above opens nothing more. */
function onOwn(e: MouseEvent): void {
  if (!e.isTrusted || !keyed) return;
  if (keyed === "answered") { e.preventDefault(); e.stopImmediatePropagation(); }
  else taken.add(e);
  keyed = null;
}
const forget = (): void => { keyed = null; };

const heard = new WeakSet<Document>();
/** Once for a page. On the window, so that every handler of the app has had its say. */
export function startRowMenus(doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  if (!doc?.defaultView || heard.has(doc)) return;
  heard.add(doc);
  doc.defaultView.addEventListener("contextmenu", onFirst, true);
  doc.defaultView.addEventListener("contextmenu", onOwn, true);
  doc.defaultView.addEventListener("pointerdown", forget, true);
  doc.defaultView.addEventListener("contextmenu", onContextMenu);
  doc.defaultView.addEventListener("keydown", onMenuKey);
}
