// Quick filters over the notes list: only pinned notes, or only notes with a task still to do.
// They apply together with the kind and #tag filters and with search.
import { extractActionItemLines, type Note } from "./core";

export type QuickFilter = "pinned" | "tasks";

export const QUICK_LABEL: Record<QuickFilter, string> = { pinned: "Pinned", tasks: "With to-dos" };

/** A deep link's `filter` param: "pinned" or "tasks" turns that quick filter on; anything else turns quick filters off. */
export function quickParam(v: unknown): QuickFilter | null {
  return v === "pinned" || v === "tasks" ? v : null;
}

/** Whether a note has at least one unchecked task ("- [ ] ...") outside a code block. */
export function hasOpenTasks(text: string): boolean {
  return text.includes("[ ]") && extractActionItemLines(text).length > 0;
}

/** How many unchecked tasks ("- [ ] ...") a note has outside code blocks. */
export function openTaskCount(text: string): number {
  return text.includes("[ ]") ? extractActionItemLines(text).length : 0;
}

export function matchesQuick(note: Pick<Note, "pinned" | "text">, quick: QuickFilter | null): boolean {
  if (quick === "pinned") return note.pinned;
  if (quick === "tasks") return hasOpenTasks(note.text);
  return true;
}

/** How many notes each quick filter would show, for the counts on its chip. */
export function quickCounts(notes: readonly Pick<Note, "pinned" | "text">[]): Record<QuickFilter, number> {
  let pinned = 0, tasks = 0;
  for (const n of notes) {
    if (n.pinned) pinned++;
    if (hasOpenTasks(n.text)) tasks++;
  }
  return { pinned, tasks };
}
