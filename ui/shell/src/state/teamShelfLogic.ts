// The team shelf, as pure functions (docs/design/collaboration-framework.md, "Team shelf"): what an entry a teammate wrote may
// say, the order, and where a kept or moved item goes. `teamShelf.ts` feeds these; no signals and no fetch here.
//
// Any teammate's Mini can write the room, so each field is checked, and an entry counts only under its own item's id. Who kept an
// item is what the entry says: enough to know whom to ask, never a proof.
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import type { CoreEntry } from "./coreRooms";
import { ID, actor, time, type Actor } from "./itemDiscussionsLogic";
import { CORE } from "./layout";

/** A shelf is short: past this many, something has to come off before another goes on. */
export const SHELF_MAX = 24;
/** The most the line under an item may hold, in characters: what `parseSharedItem` keeps of one. */
export const SHELF_NOTE_MAX = 120;

export interface ShelfEntry extends SharedItem {
  /** Its id in the room: the same for everyone who keeps this item, so two people keeping it make one entry. */
  id: string;
  app: string;
  view?: string;
  by: Actor;
  at: number;
  /** One line a teammate added: why it is here. */
  note?: string;
  /** Its place: lower comes first. */
  pos: number;
  /** The entry's place in the room, for `ifSeq`. */
  seq: number;
}

const POS_MAX = 1e12;
const isPos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= POS_MAX;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A line as it may be shown: one line, no hidden characters, not endless. Undefined when nothing is left of it. */
export const cleanNote = (v: unknown): string | undefined => parseSharedItem({ key: "n", title: v })?.title;

/** An entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseShelfEntry(e: Pick<CoreEntry, "id" | "value" | "seq">): ShelfEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || v.app === CORE) return null;
  const item = parseSharedItem(v), by = actor(v.by, v.byName), at = time(v.at);
  // Under another id it would be a second entry for one item, or one that hides another's.
  if (!item || !by || at === null || !isPos(v.pos) || e.id !== discussionEntryId(v.app, item.key)) return null;
  const note = cleanNote(v.note);
  return { id: e.id, app: v.app, key: item.key, title: item.title, by, at, pos: v.pos, seq: e.seq, ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}), ...(note ? { note } : {}) };
}

/** The entry as it is written: flat, one version. */
export const shelfValue = (e: ShelfEntry): Record<string, unknown> => ({
  v: 1, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, by: e.by.id, byName: e.by.name, at: e.at, pos: e.pos, ...(e.note ? { note: e.note } : {}),
});

/** In the order everyone sees. Two that landed on one place (kept at the same moment) go newest first. */
export const shelfOrder = (entries: Iterable<ShelfEntry>): ShelfEntry[] =>
  [...entries].sort((a, b) => a.pos - b.pos || b.at - a.at || (a.id < b.id ? -1 : 1));

/**
 * The entry with the item's new title and everything else as it is, to be written. None when the shelf no longer says `from`:
 * somebody was here first, and theirs stands.
 */
export function retitled(e: ShelfEntry | undefined, from: string, title: string): ShelfEntry[] {
  return e && e.title === from && title !== from ? [{ ...e, title }] : [];
}

/** The place in front of everything: what was kept last is what the team is on now. */
export const firstPos = (order: readonly ShelfEntry[]): number => (order.length ? order[0].pos - 1 : 0);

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
