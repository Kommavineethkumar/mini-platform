/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}
