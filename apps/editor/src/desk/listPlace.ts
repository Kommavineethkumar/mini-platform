// The file list comes back where it was left (./treeHome): scrolled as far, or with the row that was asked for in sight.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { ListPlace } from "./treeHome";

/**
 * `place` is written as the person scrolls, and read once, when the list is drawn. A long list is only as tall as its rows are measured
 * to be, and a list drawn while the Editor is out of sight has no height yet, so where it was is tried again until it is reached or the
 * person scrolls. Does nothing without a `place`.
 */
export function useListPlace(box: RefObject<HTMLElement | null>, place: ListPlace | undefined, rowOf: (path: string) => HTMLElement | null): void {
  const kept = useRef(place); kept.current = place;
  /** How far down it was, while it is not there yet; and where the last try got to. */
  const owed = useRef(place?.seek ? 0 : place?.top ?? 0), got = useRef(0);
  const go = () => {
    const el = box.current;
    if (!el || !owed.current) return;
    el.scrollTop = owed.current;
    got.current = el.scrollTop;
    if (Math.abs(got.current - owed.current) <= 1) owed.current = 0;
  };
  useLayoutEffect(() => {
    go();
    const p = kept.current, row = p?.seek ? rowOf(p.seek) : null;
    if (p && row) { p.seek = null; row.scrollIntoView?.({ block: "nearest" }); }
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = () => {
      if (owed.current && Math.abs(el.scrollTop - got.current) <= 1) return; // the try's own
      owed.current = 0;
      if (kept.current) kept.current.top = el.scrollTop;
    };
    el.addEventListener("scroll", on, { passive: true });
    const ro = owed.current && typeof ResizeObserver === "function" ? new ResizeObserver(go) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", on); ro?.disconnect(); };
  }, []);
}
