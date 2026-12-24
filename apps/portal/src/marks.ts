// Marks on messages: answering one with a press. What they are called, whose they are, and how one press changes them. Pure.
import { whoText, type Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";

/** The five Portal takes (docs/PORTAL_API.md, "Mark a message"), as on a task's comments, by what pressing one says. */
export const MARKS = [
  { emoji: "👍", label: "Agree" },
  { emoji: "❤️", label: "Love it" },
  { emoji: "🎉", label: "Celebrate" },
  { emoji: "👀", label: "Looking" },
  { emoji: "✅", label: "Done" },
] as const;

/** One mark on a message and the people (bare ids) who put it there, earliest first. */
export interface Mark { emoji: string; by: string[] }
export interface Marked { message: string; seq: number; marks: Mark[] }

export const markLabel = (emoji: string): string => MARKS.find((m) => m.emoji === emoji)?.label ?? emoji;
export const isMine = (marks: readonly Mark[], emoji: string, me: string): boolean => !!marks.find((m) => m.emoji === emoji)?.by.includes(me);

/** The marks after `me` puts `emoji` on or takes it off. A mark nobody has left is gone. */
export function withMine(marks: readonly Mark[], emoji: string, me: string, on: boolean): Mark[] {
  if (on === isMine(marks, emoji, me)) return [...marks];
  if (on && !marks.some((m) => m.emoji === emoji)) return [...marks, { emoji, by: [me] }];
  return marks.map((m) => (m.emoji !== emoji ? m : { emoji, by: on ? [...m.by, me] : m.by.filter((x) => x !== me) })).filter((m) => m.by.length > 0);
}

/** What a read of the seqs after `after`, up to `to`, changes: it answers for all of them, except the messages in `keep`. */
export function patched(had: ReadonlyMap<string, Marked>, after: number, to: number, read: readonly Marked[], keep: (message: string) => boolean): Map<string, Marked> {
  const out = new Map([...had].filter(([id, m]) => m.seq <= after || m.seq > to || keep(id)));
  for (const m of read) if (!keep(m.message)) out.set(m.message, m);
  return out;
}

/** "Agree: You, Bea Lund and 3 others". You come first. */
export function whoMarked(m: Mark, names: Names, me: Address, most = 6): string {
  const people = [...m.by].sort((a, b) => Number(`user:${b}` === me) - Number(`user:${a}` === me)).map((id) => whoText(`user:${id}` as Address, names, me));
  const shown = people.length > most ? [...people.slice(0, most - 1), `${people.length - most + 1} others`] : people;
  return `${markLabel(m.emoji)}: ${shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0] ?? ""}`;
}
