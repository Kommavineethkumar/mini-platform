// A list of rows that are buttons (the Requests list, the vault's items) as one Tab stop: Up and Down step between the rows, Home
// and End go to the ends, and Return or Space opens the row, as in a native list. The arrows only move focus, so walking the list
// opens nothing. The list gives its open row (else its first) `tabIndex` 0 and every other -1.
import { listStep } from "@mini/kit";

/** Tab, with or without Shift. On Linux, WebKitGTK gives Shift+Tab the key "Unidentified" (its keysym is ISO_Left_Tab); the code still says Tab. */
export const isTab = (e: Pick<KeyboardEvent, "key" | "code">): boolean => e.key === "Tab" || (e.key === "Unidentified" && e.code === "Tab");

/** Move focus from the row the key was pressed on. Give it to the element that holds the rows. */
export function stepRows(e: KeyboardEvent, rows = "button.row"): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(rows)];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  const to = listStep(e.key, at, all.length);
  if (to === null) return;
  e.preventDefault();
  all[to]?.focus();
}
