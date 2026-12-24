/** After the next draw, focus what `find` gives, when what had focus went away with that draw (a row that left the list, a form
 *  that closed, another section). Focus the person has put somewhere else, in this frame or outside it, is left alone. */
export function focusSoon(find: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => {
    const now = document.activeElement;
    if ((!now || now === document.body) && document.hasFocus()) find()?.focus();
  });
}
