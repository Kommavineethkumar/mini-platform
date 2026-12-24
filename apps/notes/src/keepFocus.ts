// The keyboard is never dropped on the page: when the control that had it goes away (the note opened from a narrow list,
// Back, a deleted or restored note, a filter chip, an answered banner), it goes on to a place nearby that App.tsx names.
// Same rule as Creative's keepFocus.ts. Focus that is somewhere, such as the note being typed in, is left alone.
import { useEffect, useRef, type MutableRef } from "preact/hooks";

/**
 * `view` names what the app shows. `recover` gets the region (`data-mini-region`) the lost control was in ("" for a dialog
 * or anything outside one), whether the view is another one than when that control got the keyboard, and the control itself
 * (detached, so `closest` still finds what left with it).
 */
export function useKeepFocus(scope: MutableRef<HTMLElement | null>, view: string, recover: (region: string, moved: boolean, lost: Element) => void): void {
  const last = useRef<{ el: Element; region: string; view: string } | null>(null);
  const now = useRef(view);
  now.current = view;
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof Element && scope.current?.contains(el)) last.current = { el, region: el.closest<HTMLElement>("[data-mini-region]")?.dataset.miniRegion ?? "", view: now.current };
    };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [scope]);
  useEffect(() => {
    const was = last.current, at = document.activeElement;
    if (!was || was.el.isConnected || (at && at !== document.body) || !document.hasFocus()) return;
    last.current = null;
    recover(was.region, was.view !== view, was.el);
  });
}
