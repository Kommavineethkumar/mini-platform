/** After a press on Save found something wrong: the keyboard goes to the first box that says so, in the dialog on top. Call it with the
 *  change that marks the box; it waits until that is drawn. With no box marked, the keyboard stays where it is. */
export function toWrongField(): void {
  requestAnimationFrame(() => {
    const layers = document.querySelectorAll<HTMLElement>('[role="dialog"]');
    (layers[layers.length - 1] ?? document).querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}
