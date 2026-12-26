// "Make a note" in the recap: the session as a note to keep. Notes opens its own "Save to Notes" sheet (apps/notes/src/capture)
// with the title and this Markdown in it; the person chooses where it goes and presses Save there, and nothing is saved before.
//
// It is told in the recap's own order (recapOrder.ts). Who wrote or voted is never in it (an answer
// under a card says who gave it, and a card's task who has it, as in Copy summary), and while the votes are hidden
// neither are the counts nor an order made from them (the board handed in is veiled already, as Copy summary's is).
import { isTask, LIMITS, oneLine, type CardView, type Lane } from "./model";

export const MAKE_A_NOTE = "Make a note";
/** The most text Notes' sheet reads (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT). */
export const NOTE_TEXT_MAX = 100_000;
export const NOTE_CUT = "The rest of the cards are in the session in Creative.";

/** Whether a card is an action still to do: any card of a list of actions, and one labelled Action anywhere but in Done. */
export const toDo = (lane: Lane, c: CardView) => isTask(lane, c.card);

/** What Notes' sheet is opened with. `kinFrom` is the session's row in Mini's sidebar: with it a new note keeps a link back to here. */
export interface ToNotes { capture: { title: string; text: string; textCut?: true; app: "Creative"; prefer: "page" }; kinFrom: string }

export function toNotes(s: { session: string; title: string }, text: string): ToNotes {
  const cut = text.length > NOTE_TEXT_MAX;
  // Cut at the end of a row, and say so in the note itself.
  const start = cut ? text.slice(0, text.lastIndexOf("\n", NOTE_TEXT_MAX - NOTE_CUT.length - 3)).trimEnd() : text;
  return {
    capture: { title: oneLine(s.title, LIMITS.title) || "Untitled session", text: cut ? `${start}\n\n${NOTE_CUT}\n` : text, ...(cut ? { textCut: true as const } : {}), app: "Creative", prefer: "page" },
    kinFrom: s.session,
  };
}
