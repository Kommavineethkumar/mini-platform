// "Send to…" on the shell's card beside words selected in an answer: they go as the answer keeps them (a picked checklist with its boxes,
// the sources under it), with the way back to the chat at that answer, exactly as "Send to…" in the answer's own menu sends them. The
// answer's menu knows its text and sources, so it is asked through its row, as "Where does this come from?" is (whereFromAsk.ts).
import type { Mini } from "@mini/sdk";
import { answerSelection, type SendTextData } from "@mini/sdk/sendTo";
import { rowOfSelection } from "./whereFromAsk";

/** Sent to an answer's row; its menu puts the request in `detail.request`. */
export const WORDS_EVENT = "ag-selection-words";
export interface WordsAsk { request?: { data: SendTextData } | null }

export function offerSelectionWords(m: Pick<Mini, "handle">, doc: Document = document): () => void {
  return answerSelection(m, () => {
    const ask: WordsAsk = {};
    rowOfSelection(doc)?.dispatchEvent(new CustomEvent<WordsAsk>(WORDS_EVENT, { detail: ask }));
    return ask.request ?? null;
  });
}
