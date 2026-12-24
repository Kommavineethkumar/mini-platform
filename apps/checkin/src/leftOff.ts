// "Pick up where you left off" (Labs, this app's `labsLeftOff` setting, off by default). The "Up next" and "Blockers" lines of the
// person's own last check-in, each with a choice. Pure: LeftOffCard.tsx draws it and App.tsx owns the draft.
//
// Whose check-in it is must be certain. In a shared project only the author id the portal gives counts, never a name; when the
// signed-in person is not known, or a newer update does not say who wrote it, nothing is offered.
import { mergeDraft, type Draft, type Update } from "./core";
import { authorId, newestFirst, parseCheckin, sameWords, type Entry } from "./checkinBody";

export type Field = "done" | "next" | "blockers";
export type Choice = "done" | "keep" | "drop";
export interface LeftItem extends Entry { id: string; from: "next" | "blockers" }
/** What a press did: the choice, and the lines it added to a box (none when the text was already there). */
export interface Held { choice: Choice; added: string[] }
export type Text = Pick<Draft, Field>;

export const fieldLabel: Record<Field, string> = { done: "Completed", next: "Up next", blockers: "Blockers" };
const FIELDS: readonly Field[] = ["done", "next", "blockers"];

/**
 * The person's own last check-in. `me` is their id in a shared project; "only-me" is a list only this person writes to; null
 * means not known.
 */
export function lastOwn(feed: readonly Update[], me: string | "only-me" | null): Update | null {
  if (!me) return null;
  for (const u of newestFirst(feed)) {
    if (me !== "only-me") {
      const author = authorId(u);
      if (!author) return null; // this one could be theirs, and newer
      if (author !== me) continue;
    }
    if (parseCheckin(u.body)) return u;
  }
  return null;
}

/** What it leaves to pick up: its Up next lines, then its blockers. */
export function leftItems(u: Update | null): LeftItem[] {
  const parts = u && parseCheckin(u.body);
  if (!parts) return [];
  return (["next", "blockers"] as const).flatMap(from => parts[from].map((e, i) => ({ ...e, id: `${from}:${i}`, from })));
}

/** The box a choice puts the line in; none for Drop. */
export const boxFor = (item: LeftItem, choice: Choice): Field | null => choice === "drop" ? null : choice === "done" ? "done" : item.from;

const rows = (text: string) => text.split("\n");
const says = (text: string, item: LeftItem) => { const words = sameWords(item.text); return rows(text).some(l => l.trim() && sameWords(l) === words); };

/** Put a line where its choice says, by mergeDraft's rules: added at the end, never twice, and only that box is touched. */
export function putIn<T extends Text>(draft: T, item: LeftItem, choice: Choice): { draft: T; held: Held } {
  const box = boxFor(item, choice);
  if (!box || says(draft[box], item)) return { draft, held: { choice, added: [] } };
  const have = new Set(rows(draft[box]).map(l => l.trim()));
  const added = item.lines.filter(l => !have.has(l.trim()));
  const merged = mergeDraft(draft, { done: "", next: "", blockers: "", [box]: item.lines.join("\n") });
  return { draft: { ...draft, [box]: merged[box] }, held: { choice, added } };
}

/** Take a press back: only the lines it added, and only while they still read as they were added. `left` is true when text stays. */
export function takeBack<T extends Text>(draft: T, item: LeftItem, held: Held): { draft: T; left: boolean } {
  const box = boxFor(item, held.choice);
  if (!box) return { draft, left: false };
  const lines = rows(draft[box]), n = held.added.length;
  if (n) for (let i = lines.length - n; i >= 0; i--) {
    if (!held.added.every((l, k) => lines[i + k]?.trimEnd() === l)) continue;
    return { draft: { ...draft, [box]: [...lines.slice(0, i), ...lines.slice(i + n)].join("\n") }, left: false };
  }
  return { draft, left: says(draft[box], item) || n > 0 };
}

/** The other boxes that also hold this line, so a person can see when one thing is said twice. */
export function alsoIn(draft: Text, item: LeftItem, choice: Choice): Field[] {
  const box = boxFor(item, choice);
  return FIELDS.filter(f => f !== box && says(draft[f], item));
}

export const blank = (draft: Text): boolean => FIELDS.every(f => !draft[f].trim());
