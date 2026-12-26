// Keeps what the person sees where it is while the list under it is read again: rows that come in above move nothing on the screen.
// Safari's engine does not do this by itself. Places are layout places (`offsetTop`), so a row on its way in an animation counts
// where it will stand.

const topOf = (el: HTMLElement): number => {
  let top = 0;
  for (let at: Element | null = el; at instanceof HTMLElement; at = at.offsetParent) top += at.offsetTop;
  return top;
};

/** Call before a change of the list in `box`; what it gives puts the first row in sight back where it was, after the change. */
export function holdPlace(box: HTMLElement | null): (() => void) | null {
  if (!box) return null;
  const from = topOf(box) + box.scrollTop;
  const row = [...box.querySelectorAll<HTMLElement>("[data-row]")].find((r) => topOf(r) + r.offsetHeight > from);
  if (!row) return null;
  const below = topOf(row) - from;
  return () => { if (row.isConnected) box.scrollTop = topOf(row) - topOf(box) - below; };
}
