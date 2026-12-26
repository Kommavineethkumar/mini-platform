// The arrow keys in My tasks: up, down, Home and End go from task to task. Shared by its list and by My tasks everywhere.
import { listStep } from "@mini/kit";

/** Moves focus between the task rows shown in `box`, those of an open "Handed to others" included. Other keys are left alone. */
export function walkRows(e: KeyboardEvent, box: HTMLElement | null): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
  const rows = [...(box?.querySelectorAll<HTMLElement>("button.mine") ?? [])].filter((r) => !r.closest("details:not([open]), [data-exit]"));
  const at = rows.indexOf(e.target as HTMLElement), to = at < 0 ? null : listStep(e.key, at, rows.length);
  if (to === null) return;
  e.preventDefault();
  rows[to]?.focus();
}
