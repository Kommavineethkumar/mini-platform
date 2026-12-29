// The column names of a table stay in sight while its rows scroll. A table that fits its pane scrolls with the pane, and the names
// stop under the pane's tabs. A wider one scrolls sideways in a box of its own, and a box holds what is sticky in it: there the box
// is as high as what the pane shows, so its rows scroll under the names too.
import { useLayoutEffect, useRef } from "preact/hooks";

export function useHeadInSight() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current, pane = el?.closest<HTMLElement>(".mo-pane"), table = el?.querySelector("table");
    // A table on a page of the notebook is short, and the page scrolls past it as past anything else.
    if (!el || !pane || !table || typeof ResizeObserver === "undefined") return;
    const place = (): void => {
      el.dataset.table = table.offsetWidth > el.clientWidth ? "wide" : "fits";
      el.style.setProperty("--mo-tabs", `${pane.querySelector<HTMLElement>(".mo-tabbar")?.offsetHeight ?? 0}px`);
      el.style.setProperty("--mo-sees", `${pane.clientHeight}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(pane);
    watch.observe(table);
    return () => watch.disconnect();
  }, []);
  /** To the first row, for a sort asked for from names that are in sight far down the table. */
  const toFirst = (): void => {
    const el = box.current, pane = el?.closest<HTMLElement>(".mo-pane");
    if (!el?.dataset.table || !pane) return;
    el.scrollTop = 0;
    const over = pane.getBoundingClientRect().top + pane.clientTop + Number.parseFloat(el.style.getPropertyValue("--mo-tabs")) - el.getBoundingClientRect().top;
    if (over > 0) pane.scrollTop -= over;
  };
  return { box, toFirst };
}
