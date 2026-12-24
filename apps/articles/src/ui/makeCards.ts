// "Make flashcards" in an open article's More menu: the Agent opens with the article's title, address and words, and the question filled
// in (makeCardsRequest in the SDK). The person's highlights and their notes stay here. An agent may not read what is saved here by
// itself (worker.ts), so this press is how an article reaches it.
import { mini } from "@mini/sdk";
import { askForCards as ask, type CardsRequest, makeCardsRequest } from "@mini/sdk/makeCards";
import { blocksText } from "../core/blocks";
import type { Block } from "../core/types";
import type { Store } from "./store";

/** What the Agent is handed, or null when no text of the article is here: its title alone says too little. */
export const makeCardsFrom = (address: string, title: string, blocks: readonly Block[]): CardsRequest | null =>
  makeCardsRequest({ thing: "article", title, text: blocksText(blocks), from: { kind: "page", url: address } });

export async function askForCards(store: Store, request: CardsRequest): Promise<void> {
  const problem = await ask(mini, request);
  if (problem) store.toast({ text: problem, kind: "warn", icon: "warn", duration: 7000 });
}
