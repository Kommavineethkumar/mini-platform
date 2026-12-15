// A row that shows more rows in place (More…, Environment…) is gone once pressed, and focus would fall to the page. The first
// row it revealed takes its place in the menu, so focus goes there and a keyboard user carries on from where they were.
import { useLayoutEffect, useRef } from "preact/hooks";

const ROWS = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';

/** Call the returned function in a revealing row's press, before the state change that reveals. */
export function useRevealFocus(): () => void {
  const pending = useRef<{ menu: Element; at: number } | null>(null);
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    p.menu.querySelectorAll<HTMLElement>(ROWS)[p.at]?.focus();
  });
  return () => {
    const row = typeof document === "undefined" ? null : document.activeElement;
    const menu = row?.closest('[role="menu"]');
    if (!row || !menu) return;
    pending.current = { menu, at: [...menu.querySelectorAll(ROWS)].indexOf(row) };
  };
}
