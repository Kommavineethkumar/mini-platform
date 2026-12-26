// "Run a recipe on this…" in a note's More menu: opens Recipes with this note as the thing to run on. Only the note's id and
// title travel, never its text (docs/design/cross-app-flow.md); Recipes reads the note itself when the person runs something,
// under their rules. Nothing runs from here. Offered while Recipes is here (the check the run block of a recipe note makes);
// a recipe or notebook note has its own Run, and a team's shared note cannot be read by its id, so neither gets the row.
import { mini } from "@mini/sdk";
import { several } from "@mini/sdk/run-on-several";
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

/** The row for several picked notes, or undefined when there is none. Asked when the first one is picked; `shared` as above. */
export function useRecipeThese(notes: readonly NoteView[], titleOf: (n: NoteView) => string, shared: boolean): { label: string; run: () => void } | undefined {
  const [here, setHere] = useState(false);
  const asking = notes.length > 0 && !shared;
  useEffect(() => {
    if (!asking) return;
    let live = true;
    void runsClient().available("recipe").then((a) => { if (live) setHere(a === "ready"); });
    return () => { live = false; };
  }, [asking]);
  if (!asking || !here) return undefined;
  const apt = notes.filter((n) => !runKindOf(kindOf(n)));
  const some = several(apt.map((n) => forNote(n, titleOf(n))), { runs: notes.length - apt.length });
  return some ? { label: some.label, run: () => { mini.ui.openView({ app: RECIPES, view: "main", params: { forThings: some.data } }); } } : undefined;
}
