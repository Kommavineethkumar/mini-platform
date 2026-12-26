// "/" puts the cursor in the recipe search, as on many sites. It is ignored while the person types somewhere else,
// holds a modifier, or the key is part of an input method's composition.
export function isSlashToFocus(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "defaultPrevented" | "target">): boolean {
  if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented) return false;
  const t = e.target as HTMLElement | null;
  if (!t || typeof t.closest !== "function") return true;
  return !t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox'], [role='dialog']");
}

/** Escape in a search that holds something empties it, and typing goes on in it. In an empty one the key is left for whatever is around it. */
export const escapeClears = (q: string, clear: () => void) => (e: KeyboardEvent): void => {
  if (e.key !== "Escape" || !q || e.isComposing || e.defaultPrevented) return;
  e.preventDefault();
  clear();
};
