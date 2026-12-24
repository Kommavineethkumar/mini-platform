/** What a browser does when a field loses focus: `blur` on the field, then `focusout`, which bubbles.
 *  `preact/compat` (it comes with the kit) listens for the second, plain Preact for the first, so a test sends both. */
export function leave(field: HTMLElement): void {
  field.dispatchEvent(new FocusEvent("blur"));
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}
