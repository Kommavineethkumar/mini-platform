// The keyboard is never dropped on the page: when the control that had it goes away (the PDF chosen on the start screen,
// a closed sidebar, a removed Study card), it goes on to a place nearby that the caller names. Same rule as Creative's
// keepFocus.ts. Focus that is somewhere, such as the find field, is left alone.
import { useEffect, useRef, type MutableRef } from "preact/hooks";

/** `recover` gets the region (`data-mini-region`) the lost control was in, "" for a dialog or anything outside one. */
export function useKeepFocus(scope: MutableRef<HTMLElement | null>, recover: (region: string) => void): void {
  const last = useRef<{ el: Element; region: string } | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof Element && scope.current?.contains(el)) last.current = { el, region: el.closest<HTMLElement>("[data-mini-region]")?.dataset.miniRegion ?? "" };
    };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [scope]);
  useEffect(() => {
    const was = last.current, at = document.activeElement;
    if (!was || was.el.isConnected || (at && at !== document.body) || !document.hasFocus()) return;
    last.current = null;
    recover(was.region);
  });
}
