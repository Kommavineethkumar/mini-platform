// Which columns hold work nobody has begun. The first one always does, and so do the ones right after it that say so by name:
// the software board starts Backlog, To do and the marketing one Ideas, Planned (crates/mini-portal/src/board_templates.json).
import type { Column } from "./core";

const NOT_BEGUN = /^(?:to[ -]?do|planned|ready|next|up next|backlog|ideas?|queued?|later)$/i;

/** The ids of the columns a card waits in before anyone begins it. The done column is never one of them. */
export function waitingColumns(columns: readonly Column[], doneColumn: string | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [i, c] of columns.entries()) {
    if (c.id === doneColumn || (i > 0 && !NOT_BEGUN.test(c.name.trim()))) break;
    out.add(c.id);
  }
  return out;
}
