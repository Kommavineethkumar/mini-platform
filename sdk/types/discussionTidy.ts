// Which lines leave the index of a team's discussions when it nears what the Portal holds, as pure functions
// (docs/design/collaboration-framework.md, "The index is kept short"). The shell does it (ui/shell/src/state/discussionsTidy.ts).
//
// Only a settled discussion leaves: resolved, with nobody, and with nothing marked as decided. Its messages stay in its channel. A
// note in the same room keeps which items left, so that opening one still looks for its channel.
import type { CoreDoc, CoreEntry, CoreOp } from "./coreRoom";
import { parseEntry, type DiscussionEntry } from "./discussionIndex";

/** With more entries than this, a new line makes the oldest settled ones leave, until `LINES_KEEP` are left. The Portal takes 2 000. */
export const LINES_MAX = 1_800;
export const LINES_KEEP = 1_750;
/** A line that somebody changed within this time stays, unless a room that is full has nothing older to give. */
export const QUIET_MS = 14 * 86_400_000;
/** The most that leave at once: with the note, one request of 50 changes. */
export const TAKE_MAX = 49;
/** As many of the newer ones leave a full room that has no older ones. */
export const TAKE_NEWER = 10;

/** The note's id. No item has it: an item's is a hash, without a colon. */
export const OFF_ID = "off:list";
/** The most items the note keeps, so that it fits in one entry (64 KB). The first to leave are the first it forgets. */
export const OFF_MAX = 1_500;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const LINE_ID = /^[a-z0-9]{1,64}$/;

/** The items that left, by id: the seq of the newest message each line knew. */
export interface Off { /** The note's place in the room. */ seq: number; items: ReadonlyMap<string, number> }
export const NONE_OFF: Off = { seq: 0, items: new Map() };

/** The note as a teammate's Mini wrote it; what is not usable in it is left out. */
export function parseOff(e: Pick<CoreEntry, "value" | "seq">): Off {
  const items = new Map<string, number>(), list = isObj(e.value) && e.value.v === 1 && Array.isArray(e.value.items) ? e.value.items : [];
  for (const x of list.slice(-OFF_MAX)) {
    if (Array.isArray(x) && typeof x[0] === "string" && LINE_ID.test(x[0]) && Number.isSafeInteger(x[1]) && x[1] >= 0 && x[1] <= 1e9) items.set(x[0], x[1]);
  }
  return { seq: e.seq, items };
}

/** The note after a read that asked for the changes after `since` (0: everything), or an event. Never back to an older one. */
export function offAfter(cur: Off, since: number, doc: CoreDoc): Off {
  const e = doc.entries.find((x) => x.id === OFF_ID);
  if (e && (e.seq >= cur.seq || (doc.whole && since > 0))) return parseOff(e);
  // The room as a whole has none: it was started over, or there never was one.
  return !e && doc.whole && (since > 0 || cur.seq <= doc.head) ? NONE_OFF : cur;
}

const empty = (v: unknown): boolean => v === undefined || v === null || (Array.isArray(v) && !v.length);
/**
 * A line that may leave, or null. What it says of a hand-over or a decision keeps it also when this Mini cannot read it: a newer
 * one may have written it.
 */
function settled(raw: CoreEntry): DiscussionEntry | null {
  const e = parseEntry(raw), v = raw.value;
  return e?.resolved && isObj(v) && empty(v.with) && empty(v.decided) ? e : null;
}

/**
 * The lines that leave, the longest untouched first. `entries`: the whole room, as the Portal has it now, with what this Mini cannot
 * read. When each was touched is the Portal's word, and so is what time it is: the newest change of the room.
 */
export function linesToTake(entries: readonly CoreEntry[], full: boolean): DiscussionEntry[] {
  if (!full && entries.length <= LINES_MAX) return [];
  const now = entries.reduce((t, e) => Math.max(t, e.at), 0);
  const all = entries.flatMap((raw) => { const e = settled(raw); return e ? [{ e, at: raw.at }] : []; }).sort((a, b) => a.e.seq - b.e.seq);
  const quiet = all.filter(({ at }) => at > 0 && now - at >= QUIET_MS);
  const take = quiet.length || !full ? quiet.slice(0, full ? TAKE_MAX : Math.min(TAKE_MAX, entries.length - LINES_KEEP)) : all.slice(0, TAKE_NEWER);
  return take.map(({ e }) => e);
}

/** Each goes only as it was seen: a line that somebody has just changed stays. */
export const takeOps = (lines: readonly DiscussionEntry[]): CoreOp[] => lines.map((e) => ({ op: "del", id: e.id, ifSeq: e.seq }));

/** The note with these added, on top of the one that stands there. */
export function offOp(was: Off, lines: readonly Pick<DiscussionEntry, "id" | "lastSeq">[]): CoreOp {
  const items = new Map(was.items);
  for (const e of lines) { items.delete(e.id); items.set(e.id, e.lastSeq); }
  return { op: "set", id: OFF_ID, value: { v: 1, items: [...items].slice(-OFF_MAX) }, ifSeq: was.seq };
}
