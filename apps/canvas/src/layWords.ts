// What a person reads while a note or a table is laid out on a board (LayOut.tsx, useLayOut.tsx), in plain words and in one place. Pure.
import type { KeptKind } from "./copies";
import { LAY_LIMITS, type LayPlan } from "./layPlan";
import type { OtherLook } from "./copyWay";
import type { NotePlan } from "./noteToBoard";
import type { TablePlan } from "./tableToBoard";

const many = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`), stay = (n: number): string => (n === 1 ? "stays" : "stay");
/** "4 frames with 18 sticky notes": the headings' or groups' frames; without any it is the one frame with its name. */
export const layCount = (p: Pick<LayPlan, "groups" | "notes">): string => `${many(p.groups.length || 1, "frame")}${p.notes ? ` with ${many(p.notes, "sticky note")}` : ""}`;

/** What stays in the note, each in one sentence. `choose`: one heading can be chosen; `one`: it was. */
export function noteStays(p: Pick<NotePlan, "stay" | "left" | "leftHeads" | "notes" | "groups">, choose: boolean, one: boolean): string[] {
  if (!p.notes && !p.groups.length) return [];
  const out: string[] = [];
  if (p.left || p.leftHeads) {
    const what = [p.left ? many(p.left, "line") : "", p.leftHeads ? many(p.leftHeads, "heading") : ""].filter(Boolean).join(" and ");
    out.push(`At most ${LAY_LIMITS.notes} sticky notes and ${LAY_LIMITS.frames} headings go on the board at once, so ${what} ${stay(p.left + p.leftHeads)} in the note.${choose ? " You can choose one heading instead." : ""}`);
  }
  if (p.stay) out.push(p.stay === 1 ? "1 long text, table or picture stays in the note." : `${p.stay} long texts, tables or pictures stay in the note.`);
  if (one) out.push("The rest of the note stays in the note.");
  return out;
}

/** What stays in the table; `words` is the heading of the column the words are from. */
export function tableStays(p: Pick<TablePlan, "left" | "blank" | "long" | "columns" | "notes">, words: string): string[] {
  const out: string[] = [];
  if (p.left) out.push(`At most ${LAY_LIMITS.notes} sticky notes and ${LAY_LIMITS.frames} frames go on the board at once, so ${many(p.left, "row")} ${stay(p.left)} in the table.`);
  if (p.long) out.push(`${many(p.long, "row")} ${p.long === 1 ? "is" : "are"} too long for a sticky note and ${stay(p.long)} in the table.`);
  if (p.notes && p.blank) out.push(`${many(p.blank, "row")} with nothing under “${words}” ${stay(p.blank)} in the table.`);
  if (p.notes && p.columns) out.push(`${many(p.columns, "column")} ${stay(p.columns)} in the table.`);
  return out;
}

/** Why it cannot go on this board now, or null. `choose`: a smaller part of it can be chosen. */
export function layBlocked(o: { kind: KeptKind; readOnly: boolean; full: boolean; empty: boolean; size: number; choose: boolean }): string | null {
  if (o.readOnly) return `You can look at this board and not change it, so no ${o.kind} can be put on it.`;
  if (o.empty) return `Nothing here fits on a sticky note, so it all stays in the ${o.kind}.`;
  if (o.full) return `This board does not have room for ${o.size} more shapes. Delete some${o.choose ? ", or choose one heading" : ", or open another board"}.`;
  return null;
}

/** What came of reading something that did not open. */
export const lookWords = (kind: KeptKind, look: Exclude<OtherLook, { is: "read" }>): string => (look.is === "gone"
  ? kind === "table" ? "This table was moved, renamed or deleted. Choose another one." : look.trash ? "This note is in Trash. Restore it in Notes, then try again." : "This note was deleted. Choose another one."
  : look.is === "away" || look.is === "closed" ? look.why : `The ${kind} could not be read just now.`);
export const BOOK_WORDS = "This is an Excel file. Save it as CSV in Tables first, then choose that file here.";
