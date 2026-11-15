// Small helpers for the long lists: roving focus and the "Show more" cap.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";

/** Rows shown before "Show more". */
export const LIMIT = 200;

/** Roving tabindex: one item is the tab stop; arrows, Home and End move focus between the items matching `sel`. */
export function useRoving(count: number, sel: string) {
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(count - 1, 0));
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(sel)];
    const i = items.indexOf(e.target as HTMLElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
  };
  const item = (i: number) => ({ tabIndex: i === current ? 0 : -1, onFocus: () => setActive(i) });
  return { onKeyDown, item };
}

/** Click and Enter/Space do the same thing. */
export const press = (fn: () => void) => ({
  onClick: fn,
  onKeyDown: (e: KeyboardEvent) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); fn(); } },
});

/** How many rows to show, and the button that shows more. */
export function useLimit() {
  const [limit, setLimit] = useState(LIMIT);
  const more = (total: number) => total > limit && <Button size="sm" onClick={() => setLimit(limit + LIMIT)}>Show more</Button>;
  return { limit, more };
}
