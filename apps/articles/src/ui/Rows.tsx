// The lists' shared behaviour. The rows of a list are one Tab stop, and a single light moves to the row that is open, so the eye
// follows it instead of finding a new box each time.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

const rowsIn = (box: ParentNode): HTMLElement[] => [...box.querySelectorAll<HTMLElement>("[data-row]")];

export function Rows({ children }: { children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  // After every draw: rows come and go (a fold opens, a post is saved), and the light and the Tab stop go with them.
  useLayoutEffect(() => {
    const el = box.current, lit = light.current;
    if (!el || !lit) return;
    const rows = rowsIn(el);
    const open = rows.find((r) => r.getAttribute("aria-current") === "true");
    const stop = rows.find((r) => r === document.activeElement) ?? open ?? rows.find((r) => r.tabIndex === 0 && r.dataset.stop === "") ?? rows[0];
    for (const r of rows) { r.tabIndex = r === stop ? 0 : -1; if (r === stop) r.dataset.stop = ""; else delete r.dataset.stop; }
    const row = open?.closest<HTMLElement>(".row");
    if (!row) { delete lit.dataset.on; return; }
    const top = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
    lit.style.height = `${row.offsetHeight}px`;
    lit.style.transform = `translateY(${top}px)`;
    // The first time it is simply there: it glides only from one row to another.
    if (lit.dataset.on === undefined) { lit.style.transition = "none"; void lit.offsetHeight; lit.style.transition = ""; lit.dataset.on = ""; }
  });
  return (
    <div class="rows" ref={box} onFocusIn={(e) => {
      const to = (e.target as Element).closest<HTMLElement>("[data-row]");
      if (to && box.current) for (const r of rowsIn(box.current)) { r.tabIndex = r === to ? 0 : -1; if (r === to) r.dataset.stop = ""; else delete r.dataset.stop; }
    }}>
      <div class="light" ref={light} aria-hidden="true" />
      {children}
    </div>
  );
}
