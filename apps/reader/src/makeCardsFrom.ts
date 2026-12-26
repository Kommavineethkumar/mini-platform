// "Make flashcards" in More: what the Agent is handed of the open PDF. The words the person selected, or, with none selected, what the
// PDF says from its start, page by page, so that each card can lead back to its page. Pure: App.tsx sends it. A PDF picked from the
// computer has no path, so no card could open it again, and a scan has no words: neither is offered this.
import { type CardsRequest, makeCardsRequest } from "@mini/sdk/makeCards";
import type { OpenPdf } from "./makeAppFrom";
import { passageSource } from "./notesHandoff";

/** Selected words, on page `d.page`. */
export const cardsFromPassage = (d: OpenPdf, words: string): CardsRequest | null => {
  const from = passageSource(d, d.page);
  return from && makeCardsRequest({ thing: "PDF", title: d.title, text: words, selected: true, from });
};

export function cardsFromPdf(d: Pick<OpenPdf, "title" | "path">, pages: readonly { text: string }[]): CardsRequest | null {
  const text = pages.map((p, i) => (p.text.trim() ? `(Page ${i + 1})\n${p.text.trim()}` : "")).filter(Boolean).join("\n\n");
  return d.path ? makeCardsRequest({ thing: "PDF", title: d.title, text, from: { kind: "document", path: d.path, title: d.title } }) : null;
}
