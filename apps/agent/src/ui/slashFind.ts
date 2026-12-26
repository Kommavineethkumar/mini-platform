// "/" jumps to a list's find box, as on many sites: only while nothing else takes typing, and never with a modifier.
import { useEffect } from "preact/hooks";

/** Whether a "/" key press should move focus to the find box: not while typing in a field, nor with Ctrl, Alt or Meta held. */
export function slashTakesFind(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented">, target: EventTarget | null): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return false;
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return true;
  return !el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

/** While `on`, a "/" press focuses the input that `aria` names (its aria-label), if it is on the page. */
export function useSlashFind(aria: string, on = true): void {
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (!slashTakesFind(e, e.target)) return;
      const box = document.querySelector<HTMLInputElement>(`input[aria-label="${aria}"]`);
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [aria, on]);
}
