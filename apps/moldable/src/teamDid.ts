// What this person did to a shared page, told to Mini for the team's "What changed" (docs/design/collaboration-framework.md) once an
// edit is finished: what was done, never what is in it. The book calls it only for changes the team has taken.
import type { CollabStatus } from "@mini/sdk";
import type { TeamAccess } from "./services";

/** `words` go on from the person's name: "changed 2 snippets". */
export type Did = (words: string, item: { key: string; title: string }) => void;

/** How long without another save an edit is finished. */
export const FINISHED_MS = 5000;

const some = (n: number): string => (n === 1 ? "a snippet" : `${n} snippets`);
export function editWords(added: number, changed: number): string {
  if (!added) return changed ? `changed ${some(changed)}` : "renamed it";
  return changed ? `added ${some(added)} and changed ${changed}` : `added ${some(added)}`;
}

export class Edits {
  private open = new Map<string, { added: Set<string>; changed: Set<string>; timer?: ReturnType<typeof setTimeout> }>();
  constructor(private tell: (page: string, words: string) => void) {}

  /** A change of this person's is saved. Without `part` it is the page's title. */
  saved(page: string, part?: string, added = false): void {
    const e = this.open.get(page) ?? { added: new Set<string>(), changed: new Set<string>() };
    this.open.set(page, e);
    // Writing in a snippet that was just added is part of adding it.
    if (part && added) e.added.add(part); else if (part && !e.added.has(part)) e.changed.add(part);
    clearTimeout(e.timer);
    e.timer = setTimeout(() => this.finish(page), FINISHED_MS);
  }

  /** The person left the page. */
  finish(page: string): void {
    const e = this.open.get(page);
    if (!e) return;
    clearTimeout(e.timer);
    this.open.delete(page);
    this.tell(page, editWords(e.added.size, e.changed.size));
  }
  finishAll(): void { for (const page of [...this.open.keys()]) this.finish(page); }
}

/** Tells of a press that shares something, once the team has it: not what waits on this device for a connection. */
export function tellTeam(access: TeamAccess | undefined, room: { status: CollabStatus } | undefined, words: string, item: { key: string; title: string }): void {
  if (room?.status === "live") access?.items?.did?.(words, { key: item.key, title: item.title.trim() || "Untitled" });
}
