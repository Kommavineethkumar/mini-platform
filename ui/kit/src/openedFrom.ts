// The way back to a control whose screen is put away while the person is somewhere else. In a narrow pane, and in any app with one
// screen at a time, the button that opened a form is gone while the form is open, and a new one just like it is drawn afterwards.
// Holding on to the old one brings the keyboard nowhere; this finds the one that stands in its place.
import { canFocus, FOCUSABLE } from "./focusPlace";

const nameOf = (el: Element): string => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
/** A row of a menu closes with its menu: the button that holds the menu open is what the person comes back to. */
const holderOf = (el: Element): Element => (el.closest('[role="menu"]') ? [...document.querySelectorAll('[aria-haspopup][aria-expanded="true"]')].pop() ?? el : el);

/**
 * Notes the control the keyboard is on (or `at`), before its screen is put away. Call the result once the screen is drawn again:
 * it gives that control if it is still there, else the one of the same kind and name in `within`, else the only one that looks the
 * same (a button may say something else by then), else null.
 */
export function openedFrom(at: Element | null = document.activeElement): (within?: ParentNode | null) => HTMLElement | null {
  if (!(at instanceof HTMLElement) || at === document.body) return () => null;
  const el = holderOf(at) as HTMLElement, tag = el.tagName, name = nameOf(el), look = el.className;
  return (within) => {
    if (el.isConnected && canFocus(el)) return el;
    const alike = [...(within ?? document).querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.tagName === tag && canFocus(x));
    const same = name ? alike.find((x) => nameOf(x) === name) : undefined, looks = alike.filter((x) => x.className === look);
    return same ?? (look && looks.length === 1 ? looks[0] as HTMLElement : null);
  };
}
