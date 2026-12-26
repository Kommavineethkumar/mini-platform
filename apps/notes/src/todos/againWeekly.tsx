// "Start this checklist again each week?" after a finished checklist was unticked for the next time: one quiet line, offered once
// (@mini/sdk/recipe-offer). Its button opens Recipes with "Start a checklist again" for this note, by its id: nothing that is
// written in the note goes, and nothing is saved until the person saves the routine there.
import { mini } from "@mini/sdk";
import { openRoutine, offerUsed, takeOffer } from "@mini/sdk/recipe-offer";
import { OfferLine } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { openCount, tickedCount, untickAll } from "./listAgain";

export const AGAIN_PLACE = "notes.checklist";
/** Fewer than this is hardly a list. */
const LEAST = 3;

/** Whether all of a checklist was done, and is now open again. */
export const listStartedAgain = (before: string, after: string): boolean => tickedCount(before) >= LEAST && !openCount(before) && after === untickAll(before);

export function useAgainWeekly({ noteId, draft, shared, taRef }: {
  /** The open note, while it can be changed here. */
  noteId: string | null; draft: string;
  /** A team's note: a recipe cannot read it by its id. */
  shared: boolean; taRef: RefObject<HTMLTextAreaElement>;
}): { changed: (noteId: string | null, before: string, after: string) => void; line: ComponentChildren } {
  const [offered, setOffered] = useState<string | null>(null);
  const open = useRef(noteId);
  open.current = noteId;
  // The offer speaks of one note as it is now: it goes when another is opened, or a box is ticked (an Undo ticks them all).
  const shown = offered !== null && offered === noteId && !shared && !tickedCount(draft);
  useEffect(() => { if (offered !== null && !shown) setOffered(null); }, [offered, shown]);
  return {
    changed: (id, before, after) => {
      if (id === null || shared || !listStartedAgain(before, after)) return;
      void takeOffer(mini, AGAIN_PLACE, id).then((yes) => { if (yes && open.current === id) setOffered(id); });
    },
    line: shown && (
      <OfferLine icon="refresh" returnFocus={() => taRef.current} onNotNow={() => setOffered(null)} onAct={() => {
        setOffered(null);
        void offerUsed(mini, AGAIN_PLACE, offered);
        openRoutine(mini, { recipeId: "checklist-again", inputs: { note: offered } });
      }}>
        Start this checklist again each week, as a new note?
      </OfferLine>
    ),
  };
}
