// "Make an app from this…" in a note's More menu (Labs: Mini's switch `labs.makeapp`): hands the open note to Builder, which shows
// what came and makes nothing until the person says so. Unlike a recipe, which reads the note by its id, this sends its words, so
// a recipe or notebook note and a team's note can go too. What is sent: makeAppFrom.ts.
import { useMakeApp } from "@mini/kit";
import { makeAppRequest, mini } from "@mini/sdk";
import type { NoteView } from "./core";
import { makeAppFrom } from "./makeAppFrom";

/** Where the open note is. `inRoom`: it is an entry of a shared room rather than a note on this device. */
export interface MakeAppPlace { inRoom: boolean; team: boolean; personalCopy: boolean }

/**
 * Whether `{ noteId }` opens this note again. A note on this device and one in the team's room do. A note in the person's copy of the
 * team's does not: Notes opens on the team's, which has another version of it, or none. Nor does one shown while the room is away.
 */
export const opensAgain = ({ inRoom, team, personalCopy }: MakeAppPlace): boolean => !personalCopy && inRoom === team;

/** What the row does, or undefined when it is not offered: while the switch is off, and for a note not saved yet. */
export function useMakeAppThis(note: NoteView | undefined, draft: string, place: MakeAppPlace): (() => void) | undefined {
  const on = useMakeApp();
  if (!on || !note) return undefined;
  return () => {
    const failed = () => { mini.ui.toastError("Could not make an app from this note. Try again."); };
    try { mini.intents.send(makeAppRequest(makeAppFrom(draft, opensAgain(place) ? note.id : undefined))).catch(failed); }
    catch { failed(); }
  };
}
