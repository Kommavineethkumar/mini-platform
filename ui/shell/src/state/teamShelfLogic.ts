// The team shelf, as pure functions (docs/design/collaboration-framework.md, "Team shelf"): where a moved item goes. `teamShelf.ts`
// feeds these; no signals and no fetch here. What an entry may say and the order is `sdk/types/teamShelf.ts`, shared with
// Platform tools.
import { isPos, type ShelfEntry } from "@mini/types/teamShelf";

export { SHELF_MAX, SHELF_NOTE_MAX, cleanNote, firstPos, parseShelfEntry, shelfOrder, shelfValue, type ShelfEntry } from "@mini/types/teamShelf";

/**
 * The entry with the item's new title and everything else as it is, to be written. None when the shelf no longer says `from`:
 * somebody was here first, and theirs stands.
 */
export function retitled(e: ShelfEntry | undefined, from: string, title: string): ShelfEntry[] {
  return e && e.title === from && title !== from ? [{ ...e, title }] : [];
}

/**
 * The entries to write so that `id` moves one step up (-1) or down (1). One entry as a rule; all of them where there is no room
 * left between two places. None when it cannot move.
 */
export function moved(order: readonly ShelfEntry[], id: string, step: -1 | 1): ShelfEntry[] {
  const from = order.findIndex((e) => e.id === id), to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return [];
  const next = order.filter((e) => e.id !== id);
  next.splice(to, 0, order[from]);
  const before = next[to - 1]?.pos, after = next[to + 1]?.pos;
  const pos = before === undefined ? after - 1 : after === undefined ? before + 1 : before + (after - before) / 2;
  if (isPos(pos) && (before === undefined || pos > before) && (after === undefined || pos < after)) return [{ ...order[from], pos }];
  return next.map((e, i) => ({ ...e, pos: i })).filter((e) => e.pos !== order.find((x) => x.id === e.id)?.pos);
}
