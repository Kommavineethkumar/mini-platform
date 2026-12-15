// One rule for every shell menu that runs long (docs/dev/SIMPLE_FIRST.md): about 10 rows show, and the less-used rows wait
// behind one "More…" row, which shows them in place in the same pop-up (the kit has no submenus). Nothing is removed: every
// row stays one press away.
import { useEffect, useState } from "preact/hooks";

/** SIMPLE_FIRST's budget for a menu: about 10 rows. */
export const MENU_BUDGET = 10;

/** The words of the row that shows the rest in place. */
export const MORE_LABEL = "More…";

/** Whether the less-used rows wait behind More…: only when the whole menu would pass its budget, and only when more than one
 *  row would wait (a More… row in place of one row saves nothing). */
export const folds = (core: number, rest: number): boolean => rest > 1 && core + rest > MENU_BUDGET;

/** Whether the rows behind More… are shown, and the call the More… row makes to show them. It starts folded and folds again
 *  when the menu closes: by unmounting when the hook lives inside the menu, or when `menuOpen` turns false when it lives in
 *  the menu's opener. */
export function useMoreFold(menuOpen = true): [open: boolean, reveal: () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!menuOpen) setOpen(false); }, [menuOpen]);
  return [menuOpen && open, () => setOpen(true)];
}
