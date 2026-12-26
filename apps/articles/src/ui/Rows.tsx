// The lists' shared behaviour. The rows of a list are one Tab stop, and a single light moves to the row that is open, so the eye
// follows it instead of finding a new box each time.
import { useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** What stands beside a row (Remove, More) is a stop only with its row: one for every row is a long way through. A post's own menu (`row-more`) is never one, see RowMenu.tsx. */
const setStop = (r: HTMLElement, on: boolean): void => {
  r.tabIndex = on ? 0 : -1;
  if (on) r.dataset.stop = ""; else delete r.dataset.stop;
  for (const b of r.closest(".row")?.querySelectorAll<HTMLElement>(".row-end:not(.row-more) button") ?? []) b.tabIndex = on ? 0 : -1;
};
const rowsIn = (box: ParentNode): HTMLElement[] => [...box.querySelectorAll<HTMLElement>("[data-row]")];

/**
 * One list inside Rows. When its fold is opened, the rest drops in under the first `few`, and what is under it makes room.
 * `all`: whether the rest shows.
 */
export function FoldList({ few, all, children }: { few: number; all: boolean; children: ComponentChildren }) {
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${few + 1})`);
  // biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari
  return <ul ref={list} role="list">{children}</ul>;
}

/** `keys`: every row it can show, folded ones too, as their `data-flip-key`. A row that a press takes away, brings or moves is followed. */
export function Rows({ keys, children }: { keys: readonly string[]; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  // Remove takes its row with it: the keyboard goes on to the next one.
  useKeepFocus(box);
  // After every draw: rows come and go (a fold opens, a post is saved), and the light and the Tab stop go with them.
  useLayoutEffect(() => {
    const el = box.current, lit = light.current;
    if (!el || !lit) return;
    const rows = rowsIn(el);
    const open = rows.find((r) => r.getAttribute("aria-current") === "true");
    const stop = rows.find((r) => r === document.activeElement) ?? open ?? rows.find((r) => r.tabIndex === 0 && r.dataset.stop === "") ?? rows[0];
    for (const r of rows) setStop(r, r === stop);
    const row = open?.closest<HTMLElement>(".row");
    if (!row) { delete lit.dataset.on; return; }
    const top = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
    lit.style.height = `${row.offsetHeight}px`;
    lit.style.transform = `translateY(${top}px)`;
    // The first time it is simply there: it glides only from one row to another.
    if (lit.dataset.on === undefined) { lit.style.transition = "none"; void lit.offsetHeight; lit.style.transition = ""; lit.dataset.on = ""; }
  });
  // After the light has found its row: from here on the rows are drawn where they stood.
  useListMotion(box, keys);
  return (
    <div class="rows" ref={box} onFocusIn={(e) => {
      const at = e.target as Element, to = at.closest<HTMLElement>("[data-row]") ?? at.closest(".row-end")?.closest(".row")?.querySelector<HTMLElement>("[data-row]");
      if (to && box.current) for (const r of rowsIn(box.current)) setStop(r, r === to);
    }}>
      <div class="light" ref={light} aria-hidden="true" />
      {children}
    </div>
  );
}
