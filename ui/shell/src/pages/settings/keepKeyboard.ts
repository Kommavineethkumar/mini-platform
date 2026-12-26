// The keyboard keeps its place in Settings. Most switches here are off limits for the moment their choice is saved, and a browser takes
// focus from a control that is disabled or removed: the next press of Space or Tab would then start from nowhere.
import { useEffect } from "preact/hooks";
import type { RefObject } from "preact";
import { canUse, controlOf, controlsIn } from "./SettingsUi";

const nobody = (): boolean => { const a = document.activeElement; return !a || a === document.body || a === document.documentElement; };

/** Where the keyboard was: the control, its row and card, and every row of the page in order. */
interface Place { el: HTMLElement; row: HTMLElement | null; card: HTMLElement | null; rows: HTMLElement[] }

const placeOf = (el: HTMLElement, root: HTMLElement): Place => ({ el, row: el.closest<HTMLElement>(".set-row"), card: el.closest<HTMLElement>(".set-group"), rows: [...root.querySelectorAll<HTMLElement>(".set-row")] });

/** The control nearest to one that is gone: in its own row, then the rows after and before it in its card. Null when the card went too. */
function nearest({ row, card, rows }: Place): HTMLElement | null {
  if (row?.isConnected) return controlOf(row);
  const at = row ? rows.indexOf(row) : -1;
  if (at >= 0) for (const r of [...rows.slice(at + 1), ...rows.slice(0, at).reverse()]) {
    const c = r.isConnected && (!card?.isConnected || card.contains(r)) ? controlOf(r) : null;
    if (c && (card?.isConnected || r.closest(".set-group"))) return c;
  }
  return card?.isConnected ? controlOf(card) : null;
}

/**
 * A control that is disabled while it saves has the keyboard again as soon as it can be used; Tab in the meantime goes on from it. One that
 * is removed hands it to the nearest control of its card. Focus that is anywhere else by then is left alone.
 */
export function useKeepKeyboard(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof MutationObserver === "undefined") return;
    let place: Place | null = null;
    const free = () => nobody() || document.activeElement === place?.el;
    const onIn = (e: FocusEvent) => { place = e.target instanceof HTMLElement ? placeOf(e.target, root) : null; };
    // Leaving on purpose forgets the place. A control that was just disabled or removed loses focus the same way, and is still wanted.
    const onOut = (e: FocusEvent) => {
      const was = place?.el;
      if (e.relatedTarget) { place = null; return; }
      queueMicrotask(() => { if (was && place?.el === was && was.isConnected && canUse(was)) place = null; });
    };
    const watch = new MutationObserver((records) => {
      const was = place;
      if (!was || !free()) return;
      if (was.el.isConnected) {
        // While Tab goes from one control to the next nothing has focus for a moment, and a "?" takes its bubble away in that moment.
        // Only a change to the control itself (off and on again, or moved) had its focus; otherwise one Tab would stay where it was.
        const its = records.some((r) => (r.type === "attributes" ? r.target.contains(was.el) : [...r.addedNodes].some((n) => n.contains(was.el))));
        if (its && nobody() && canUse(was.el)) was.el.focus({ preventScroll: true });
        return;
      }
      // The section's own code, which may know better, has its turn first.
      setTimeout(() => {
        if (place !== was) return;
        place = null;
        if (nobody()) nearest(was)?.focus({ preventScroll: true });
      });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !place?.el.isConnected || canUse(place.el) || !free()) return;
      const el = place.el;
      const side = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      const all = controlsIn(root).filter((c) => el.compareDocumentPosition(c) & side);
      const to = e.shiftKey ? all.at(-1) : all[0];
      if (to) { e.preventDefault(); to.focus(); }
    };
    const forget = () => { if (place && !canUse(place.el)) place = null; };
    root.addEventListener("focusin", onIn);
    root.addEventListener("focusout", onOut);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", forget, true);
    watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      watch.disconnect();
      root.removeEventListener("focusin", onIn);
      root.removeEventListener("focusout", onOut);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", forget, true);
    };
  }, []);
}
