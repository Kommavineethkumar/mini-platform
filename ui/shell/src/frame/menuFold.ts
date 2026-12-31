// One rule for every shell menu that runs long (docs/dev/SIMPLE_FIRST.md): about 10 rows show, and the less-used rows wait
// behind one "More…" row, which shows them in place in the same pop-up (the kit has no submenus). Nothing is removed: every
// row stays one press away.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useMakesRoom } from "@mini/kit";

/** SIMPLE_FIRST's budget for a menu: about 10 rows. */
export const MENU_BUDGET = 10;

/** The words of the row that shows the rest in place. */
export const MORE_LABEL = "More…";

/** Whether the less-used rows wait behind More…: only when the whole menu would pass its budget, and only when more than one
 *  row would wait (a More… row in place of one row saves nothing). */
export const folds = (core: number, rest: number): boolean => rest > 1 && core + rest > MENU_BUDGET;

/** How many of a menu's `spare` rows wait behind More… too, when the rows at rest and the More… row pass its budget without them. */
export const lateRows = (atRest: number, spare: number): number => Math.min(spare, Math.max(0, atRest + 1 - MENU_BUDGET));

/** Whether the rows behind More… are shown, and the call the More… row makes to show them. It starts folded and folds again
 *  when the menu closes: by unmounting when the hook lives inside the menu, or when `menuOpen` turns false when it lives in
 *  the menu's opener. */
export function useMoreFold(menuOpen = true): [open: boolean, reveal: () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!menuOpen) setOpen(false); }, [menuOpen]);
  return [menuOpen && open, () => setOpen(true)];
}

/**
 * The box around a menu's More… row and what it shows: put the ref on a `<div class="menu-more">` that holds both. The rows it shows
 * fade in where they stand, and what is under them slides down with the menu's edge (kit unfold.ts and menuSize.ts; motion.md).
 */
export function useMoreRoom(shown: boolean): RefObject<HTMLDivElement> {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, shown ? "more" : "");
  return box;
}
