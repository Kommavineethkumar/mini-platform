// Unfolding a group at the end of the inbox ("Waiting on others", Snoozed, Muted) brings it into sight. Only the list moves:
// `scrollIntoView` also moves the panel around it when the group is taller than the panel, and the panel's header is gone.

/** Clear of the shade at the list's edge (`--scroll-fade`). */
const EDGE = 28;
/** How far a list from `top` to `bottom` moves so a group in it shows: as much of it as fits, from its first line on. */
export const foldShift = (list: { top: number; bottom: number }, group: { top: number; bottom: number }): number =>
  Math.max(0, Math.min(group.bottom + EDGE - list.bottom, group.top - EDGE - list.top));

/** For a Disclosure's `onToggle`: once it is drawn open. */
export const showFold = (id: string) => (open: boolean): void => {
  if (open) requestAnimationFrame(() => {
    const group = document.getElementById(id), list = group?.closest(".inbox-body");
    if (group && list) list.scrollTop += foldShift(list.getBoundingClientRect(), group.getBoundingClientRect());
  });
};
