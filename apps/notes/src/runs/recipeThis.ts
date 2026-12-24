// "Run a recipe on this…" in a note's More menu: opens Recipes with this note as the thing to run on. Only the note's id and
// title travel, never its text (docs/design/cross-app-flow.md); Recipes reads the note itself when the person runs something,
// under their rules. Nothing runs from here. Offered while Recipes is here (the check the run block of a recipe note makes);
// a recipe or notebook note has its own Run, and a team's shared note cannot be read by its id, so neither gets the row.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { kindOf, type NoteView } from "../core";
import { runsClient } from "./host";
import { runKindOf } from "./starters";

const RECIPES = "dev.mini.recipes";
const TITLE_MAX = 200;

/** What Recipes is told: which thing, by id, and what to call it. */
export interface ForThing { kind: "note"; id: string; title: string }
export const forNote = (note: Pick<NoteView, "id">, title: string): ForThing => ({ kind: "note", id: note.id, title: title.slice(0, TITLE_MAX) });

/** What the row does, or undefined when it is not offered. `shared`: the note lives in a team's space. */
export function useRecipeThis(note: NoteView | undefined, title: string, shared: boolean): (() => void) | undefined {
  const [here, setHere] = useState(false);
  const apt = !!note && !shared && !runKindOf(kindOf(note));
  // Asked when such a note opens, so the menu does not grow under the pointer, and again for the next one: Recipes may come or go.
  const asking = apt ? note.id : null;
  useEffect(() => {
    if (!asking) return;
    let live = true;
    void runsClient().available("recipe").then((a) => { if (live) setHere(a === "ready"); });
    return () => { live = false; };
  }, [asking]);
  if (!apt || !here) return undefined;
  return () => { mini.ui.openView({ app: RECIPES, view: "main", params: { forThing: forNote(note, title) } }); };
}
