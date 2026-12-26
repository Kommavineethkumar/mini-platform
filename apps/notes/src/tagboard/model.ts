// The board of notes (labs, `labsCards`): a group for each #tag, side by side, and what a note's own words become when it is
// brought from one group to another. A tag lives only in the words of a note, so a move writes them. Pure: no SDK, no DOM.
import type { NoteView } from "../core";
import { cardOf } from "../cards/model";
import { changeTags, cleanTag, putTagOn, type Changed, type TagChange } from "../picknotes/tags";

/** The group of the notes without a tag. */
export const NO_TAG = "";
/** How many tags stand on a board nobody has arranged yet, and the most it can hold. */
export const FIRST_TAGS = 8;
export const MOST_GROUPS = 40;

export interface TagColumn { tag: string; label: string; hue: number; items: NoteView[] }
export interface TagCount { tag: string; count: number }
export interface TagBoard {
  columns: TagColumn[];
  /** The tags that have no group on the board, the most used first. */
  others: TagCount[];
  /** Notes that stand in none of the groups shown. */
  beyond: number;
}

export const labelOf = (tag: string): string => (tag ? `#${tag}` : "No tag");
/** One of eight colours, the same for a tag wherever it stands. The kit's own person colours, which read in light and dark. */
export function hueOf(tag: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tag.length; i++) h = Math.imul(h ^ tag.charCodeAt(i), 0x01000193) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) % 8;
}

/** The groups somebody chose, in their order, or null when nothing (readable) was chosen yet. */
export function groupsOf(v: unknown): string[] | null {
  const kept = (v as { groups?: unknown } | null | undefined)?.groups;
  if (!Array.isArray(kept)) return null;
  const tags = kept.filter((t): t is string => typeof t === "string" && (t === NO_TAG || cleanTag(t) === t));
  return [...new Set(tags)].slice(0, MOST_GROUPS);
}

export function countTags(notes: readonly NoteView[]): { tags: TagCount[]; none: number } {
  const count = new Map<string, number>();
  let none = 0;
  for (const n of notes) { const own = cardOf(n).tags; if (!own.length) none++; for (const t of own) count.set(t, (count.get(t) ?? 0) + 1); }
  return { tags: [...count].map(([tag, n]) => ({ tag, count: n })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)), none };
}

/**
 * The board over `notes` (in their order already). `chosen`: the groups the person arranged, which stand also while they are
 * empty; without them the most used tags do, after the notes that have none. `filtered`: a search or a filter is on, so a
 * group it leaves empty says nothing.
 */
export function boardOf(notes: readonly NoteView[], chosen: readonly string[] | null, filtered = false): TagBoard {
  const { tags, none } = countTags(notes);
  const stand = chosen ?? [...(none || !tags.length ? [NO_TAG] : []), ...tags.slice(0, FIRST_TAGS).map((t) => t.tag)];
  const by = new Map(stand.map((tag) => [tag, { tag, label: labelOf(tag), hue: hueOf(tag), items: [] as NoteView[] }]));
  let beyond = 0;
  for (const n of notes) {
    const own = cardOf(n).tags;
    let stands = false;
    for (const t of own.length ? own : [NO_TAG]) { const c = by.get(t); if (c) { c.items.push(n); stands = true; } }
    if (!stands) beyond++;
  }
  const columns = [...by.values()];
  return { columns: filtered ? columns.filter((c) => c.items.length) : columns, others: tags.filter((t) => !by.has(t.tag)), beyond };
}

/** What bringing a note from one group to another asks of its tags. `keep`: it stays in the first one too. */
export const moveTags = (from: string, to: string, keep: boolean): TagChange => ({ add: to && to !== from ? [to] : [], off: from && from !== to && !keep ? [from] : [] });
export const movedText = (text: string, from: string, to: string, keep = false): Changed => changeTags(text, moveTags(from, to, keep));
/** The same step the other way, for a note that was written on since. `had`: it was in the second group before the move. */
export const movedBack = (text: string, from: string, to: string, keep: boolean, had: boolean): Changed => changeTags(text, { add: from && !keep ? [from] : [], off: to && !had ? [to] : [] });
/** A new note's words in a group. */
export const newText = (words: string, tag: string): Changed => { const text = words.trimEnd(); return tag ? putTagOn(text, tag) : { text }; };

/** `groups` with the one at `tag` brought before `before` (null: to the end). */
export function reorder(groups: readonly string[], tag: string, before: string | null): string[] {
  if (tag === before || !groups.includes(tag)) return [...groups];
  const rest = groups.filter((t) => t !== tag), at = before === null ? -1 : rest.indexOf(before);
  return at < 0 ? [...rest, tag] : [...rest.slice(0, at), tag, ...rest.slice(at)];
}

/** What happened, for the line with Undo. `still`: the groups it is in now, when it was taken off the last one it was dropped from. */
export function movedWords(titles: readonly string[], from: string, to: string, keep: boolean): string {
  const [one = ""] = titles, what = titles.length === 1 ? `“${one.length > 48 ? `${one.slice(0, 47)}…` : one}”` : `${titles.length} notes`;
  if (!to) return `Took ${labelOf(from)} off ${what}`;
  return keep || !from ? `Added ${labelOf(to)} to ${what}` : `Moved ${what} to ${labelOf(to)}`;
}
