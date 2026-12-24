// What a person reads while a note is laid out on a board (LayNote.tsx, useLayNote.tsx), in plain words and in one place. Pure.
import type { NoteLook } from "./notesLink";
import { LAY_LIMITS, type NotePlan } from "./noteToBoard";

const many = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
/** "4 frames with 18 sticky notes": the headings' frames; a note without headings is the one frame with its name. */
export const layCount = (p: Pick<NotePlan, "groups" | "notes">): string => `${many(p.groups.length || 1, "frame")}${p.notes ? ` with ${many(p.notes, "sticky note")}` : ""}`;
export const REST_STAYS = "The rest of the note stays in the note.";

/** What stays in the note, each in one sentence. */
export function layStays(p: Pick<NotePlan, "stay" | "left" | "leftHeads">, choose: boolean): string[] {
  const out: string[] = [];
  if (p.left || p.leftHeads) {
    const what = [p.left ? many(p.left, "line") : "", p.leftHeads ? many(p.leftHeads, "heading") : ""].filter(Boolean).join(" and ");
    out.push(`At most ${LAY_LIMITS.notes} sticky notes and ${LAY_LIMITS.frames} headings go on the board at once, so ${what} ${p.left + p.leftHeads === 1 ? "stays" : "stay"} in the note.${choose ? " You can choose one heading instead." : ""}`);
  }
  if (p.stay) out.push(p.stay === 1 ? "1 long text, table or picture stays in the note." : `${p.stay} long texts, tables or pictures stay in the note.`);
  return out;
}

/** Why it cannot go on this board now, or null. */
export function layBlocked(o: { readOnly: boolean; full: boolean; empty: boolean; size: number; choose: boolean }): string | null {
  if (o.readOnly) return "You can look at this board and not change it, so no note can be put on it.";
  if (o.empty) return "Nothing here fits on a sticky note, so it all stays in the note.";
  if (o.full) return `This board does not have room for ${o.size} more shapes. Delete some${o.choose ? ", or choose one heading" : ", or open another board"}.`;
  return null;
}

/** What came of reading a note that did not open. */
export const lookWords = (look: NoteLook): string => (look.is === "gone" ? (look.trash ? "This note is in Trash. Restore it in Notes, then try again." : "This note was deleted. Choose another one.")
  : look.is === "away" ? look.why : "The note could not be read just now.");
