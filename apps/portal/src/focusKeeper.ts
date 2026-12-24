// Keyboard focus must not fall to the page because the control that had it went away: a row was removed, approved or
// revoked, a card's button was replaced by its result, a confirm dialog gave focus back to a button that is gone a moment
// later. The next Tab would then start somewhere else and the arrow keys would do nothing. The keeper remembers where focus
// was (its row, that row's place in the list) and, when that is gone and nothing else took focus, puts it on the nearest
// thing that is still there: the row itself, the row that took its place, else the open section.
// It does the same for a button that was turned off while it worked: once it is on again, focus is back on it.
// A section that moves focus itself goes first, and a press of the mouse on empty ground is left alone.

const STOPS = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]';
const ROW = 'tr,li,article,[role="row"],[role="listitem"],[role="option"]';
/** A dialog, a sheet or a menu: gone, focus belongs to the page under it. */
const LAYER = '[role="dialog"],[role="alertdialog"],[role="menu"],.mini-menu';
const SECTION = 'main,section,[role="region"],[role="dialog"],[role="alertdialog"]';

interface Row { row: HTMLElement; list: HTMLElement | null; at: number; col: number }
/** Where focus was: the control, the rows it was in (nearest first), everything round it, and the dialog or menu over the page. */
interface Place { el: HTMLElement; rows: Row[]; around: HTMLElement[]; layer: HTMLElement | null }

const showing = (el: Element): boolean => el.isConnected && !el.closest('[inert],[hidden],[aria-hidden="true"]');
const stopsIn = (el: Element): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(STOPS)].filter((x) => x.tabIndex >= 0 && showing(x));

function placeOf(el: HTMLElement): Place {
  const rows: Row[] = [], around: HTMLElement[] = [];
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) around.push(up);
  for (const row of [el, ...around]) {
    if (!row.matches(ROW)) continue;
    const list = row.parentElement;
    rows.push({ row, list, at: list ? [...list.children].indexOf(row) : 0, col: row === el ? -1 : Math.max(0, stopsIn(row).indexOf(el)) });
  }
  return { el, rows, around, layer: el.closest<HTMLElement>(LAYER) };
}

/** The control to land on for a place that is gone, or null when nothing round it is left. */
function nearest(p: Place): HTMLElement | null {
  for (const r of p.rows) {
    const list = r.list && showing(r.list) ? r.list : null;
    const row = showing(r.row) ? r.row : list?.children[Math.min(r.at, list.children.length - 1)];
    if (!(row instanceof HTMLElement)) continue;
    // The same button of the row that moved up, so removing several in turn keeps to the one column.
    const stops = stopsIn(row);
    const to = r.col < 0 && row.tabIndex >= 0 ? row : stops[Math.min(Math.max(r.col, 0), stops.length - 1)] ?? (row.tabIndex >= 0 ? row : undefined);
    if (to) return to;
  }
  return p.around.find((x) => showing(x) && x.matches(SECTION)) ?? null;
}

/** Focus `el`; a section that is not a stop takes focus only for as long as it holds it. */
function give(el: HTMLElement): void {
  if (!el.matches(STOPS)) {
    el.setAttribute("tabindex", "-1");
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
  }
  el.focus({ preventScroll: el.matches(SECTION) });
}

/** Watch `root` (the Portal). Returns the function that stops. */
export function installFocusKeeper(root: HTMLElement): () => void {
  let page: Place | null = null; // the last control outside a dialog or a menu
  let last: Place | null = null;
  let waiting = false; // `last` was turned off while it had focus
  let queued = false;
  const free = () => { const a = document.activeElement; return !a || a === document.body || a === document.documentElement; };
  const forget = () => { last = page = null; waiting = false; };
  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === document.body) return;
    waiting = false;
    last = placeOf(t);
    if (!last.layer) page = last;
  };
  const off = (el: HTMLElement) => el.matches(":disabled");
  const check = () => {
    queued = false;
    // `hasFocus`: the person may have gone on to the shell round this frame, which also leaves the page without focus here.
    if (!last || !free() || !document.hasFocus()) return;
    // A dialog that opened over it takes focus itself.
    const modal = document.querySelector('[aria-modal="true"]');
    if (modal && !(last.layer && showing(last.layer))) return;
    if (showing(last.el)) {
      if (off(last.el)) waiting = true;
      else if (waiting) { waiting = false; last.el.focus({ preventScroll: true }); }
      return;
    }
    const from = last.layer && !showing(last.layer) ? page : last;
    const to = from && (showing(from.el) && !off(from.el) ? from.el : nearest(from));
    if (to) give(to); else forget();
  };
  // After the frame that made the change, so whatever moves focus itself as it re-renders goes first.
  const later = (f: () => void) => { if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(f, 0)); else setTimeout(f, 16); };
  const watch = new MutationObserver(() => {
    if (last && off(last.el) && (free() || document.activeElement === last.el)) waiting = true;
    if (queued || !last || !free()) return;
    queued = true;
    later(check);
  });
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("pointerdown", forget, true);
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "inert"] });
  return () => { document.removeEventListener("focusin", onFocusIn); document.removeEventListener("pointerdown", forget, true); watch.disconnect(); forget(); };
}
