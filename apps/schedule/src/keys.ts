// Single-key shortcuts for the Schedule header. They only fire when the person is not typing, no dialog or menu is
// open, and no modifier is held, so they never steal a letter from a field or a shortcut from Mini itself.
export type Shortcut = "search";

type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "defaultPrevented" | "isComposing"> & { target: EventTarget | null };

const typing = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');
};

export function shortcutFor(e: KeyLike): Shortcut | null {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return null;
  if (typing(e.target)) return null;
  if (e.key === "/") return "search";
  return null;
}
