// "/" to search, on the new tab page: one key from anywhere on the page puts the caret in the start page's search pill, and a
// quiet key at the end of the empty field says so while the caret is somewhere else. Typing "/" into a field, or with a modifier held, is left alone.
import { useEffect, useRef } from "preact/hooks";
import { Kbd } from "@mini/kit";

const EDITABLE = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

/** Whether a "/" press should jump to the search pill: a plain press, not composing, not typed into an editable control. */
export function slashJumps(e: KeyboardEvent): boolean {
  if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target;
  return !(t instanceof Element && t.closest(EDITABLE));
}

/** The key in the search field, and the press that it names, for the start page that holds it. */
export function StartSlash() {
  const hint = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const doc = hint.current?.ownerDocument;
    if (!doc) return;
    const jump = (e: KeyboardEvent) => {
      if (!slashJumps(e)) return;
      const field = hint.current?.closest(".start")?.querySelector<HTMLInputElement>("form.start-search input[name='q']");
      if (!field || field.disabled) return;
      const target = e.target instanceof Element ? e.target : null;
      const picker = target?.closest(".start-scopes");
      // Search with is inline, not portalled. Keep its focused choice and Escape handling together.
      if (picker && field.closest(".start-field")?.contains(picker)) return;
      const overlay = target?.closest(".mini-portal");
      if (overlay && overlay !== field.closest(".mini-portal")) return;
      e.preventDefault();
      field.focus();
      field.select();
    };
    doc.addEventListener("keydown", jump);
    return () => doc.removeEventListener("keydown", jump);
  }, []);
  return <span ref={hint} class="start-hint" title="Press / to search"><Kbd>/</Kbd><span class="sr-only"> to search</span></span>;
}
