// "Make flashcards" in a note's More menu: the Agent opens with the open note's words and the question filled in. Each card leads back
// to the note, so a note that `{ noteId }` would not open again is not offered it. Nor is one not saved yet.
import { mini } from "@mini/sdk";
import { askForCards, makeCardsRequest } from "@mini/sdk/makeCards";
import { type NoteView, titleOf } from "./core";
import { type MakeAppPlace, opensAgain } from "./makeAppThis";

export function makeCardsThis(note: NoteView | undefined, draft: string, place: MakeAppPlace): (() => void) | undefined {
  if (!note || !opensAgain(place)) return undefined;
  return () => {
    const ask = makeCardsRequest({ thing: "note", title: titleOf(draft), text: draft, from: { kind: "note", id: note.id, title: titleOf(draft) } });
    if (ask) void askForCards(mini, ask).then((problem) => { if (problem) mini.ui.toastError(problem); });
  };
}
