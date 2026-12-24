// "Add to “Laptops for the team”" for words selected on a page: the note the person collects passages in, by its name, in the menu they
// opened on the words. Notes says which note it is (`notes.collecting.v1`: an id and a title); the press hands the passage to Notes with
// the page's title and address (`collect.text`, CONTRACT § 3.8), and Mini's notice says where it went, with Undo and Open.
import { signal } from "@preact/signals";
import { mini } from "./mini";

export interface CollectingNote { id: string; title: string }
/** What was heard last, so the row stands in the menu as it opens; asked again each time one does. */
export const collectingNote = signal<CollectingNote | null>(null);

let asked = 0;
export async function askCollecting(): Promise<void> {
  const mine = ++asked;
  const r = await Promise.resolve().then(() => mini.call("notes.collecting.v1", {})).catch(() => null);
  const n = (r as { note?: { id?: unknown; title?: unknown } } | null)?.note;
  if (mine !== asked) return;
  collectingNote.value = typeof n?.id === "string" && typeof n.title === "string" ? { id: n.id, title: n.title.replace(/\s+/g, " ").trim() || "Untitled" } : null;
}

/** After Notes' sheet was opened from here: the note the person picks there is heard of while they are still on the page. */
const SOON_MS = 2_500, SOON_TIMES = 24;
let soon: ReturnType<typeof setTimeout> | undefined;
export function askCollectingSoon(times = SOON_TIMES): void {
  clearTimeout(soon);
  const was = collectingNote.peek()?.id;
  soon = setTimeout(() => void askCollecting().then(() => { if (times > 1 && collectingNote.peek()?.id === was) askCollectingSoon(times - 1); }), SOON_MS);
}

const NAME_MAX = 40;
export const collectLabel = (title: string): string => {
  const chars = [...title];
  return `Add to “${chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX - 1).join("").trimEnd()}…` : title}”`;
};
