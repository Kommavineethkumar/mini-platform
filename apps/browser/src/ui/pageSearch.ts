// The search box of one of the Browser's own pages (History, Bookmarks, Extensions, the start page). "/" and Find (⌘F, Ctrl+F)
// both go to it: these pages are lists the Browser draws, so their own search is what Find means there.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { typingIn } from "./ListFilterField";

/** A dialog, sheet or popup in front of the page owns the keys while it is up. */
function covered(input: Element, from: EventTarget | null): boolean {
  const modal = document.querySelector('[aria-modal="true"]');
  if (modal && !modal.contains(input)) return true;
  const portal = from instanceof Element ? from.closest(".mini-portal") : null;
  return !!portal && portal !== input.closest(".mini-portal");
}

/** Every page search the Browser draws, as Find looks for it. */
const PAGE_SEARCH = ".int [data-page-search] input, .int .lff-input, .int form.start-search input[name='q']";

/** Find on a page of the Browser's own: the caret goes to that page's search, with its text selected. False when it has none. */
export function focusPageSearch(): boolean {
  const input = document.querySelector<HTMLInputElement>(PAGE_SEARCH);
  if (!input || input.disabled || covered(input, document.activeElement)) return false;
  input.focus();
  input.select();
  return true;
}

/** For a page whose search is a kit Field, which takes no key handler: "/" goes to it, and Escape clears what was typed. */
export function usePageSearchKeys(box: RefObject<HTMLElement>, value: string, clear: () => void) {
  const latest = useRef({ value, clear });
  latest.current = { value, clear };
  useEffect(() => {
    const input = box.current?.querySelector("input");
    if (!input) return;
    input.setAttribute("aria-keyshortcuts", "/");
    const slash = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target) || covered(input, e.target)) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    const clearOnEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !latest.current.value) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.clear();
    };
    document.addEventListener("keydown", slash);
    input.addEventListener("keydown", clearOnEscape);
    return () => { document.removeEventListener("keydown", slash); input.removeEventListener("keydown", clearOnEscape); };
  }, []);
}
