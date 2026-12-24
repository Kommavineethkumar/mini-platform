// "Make flashcards" in an open article's More menu: the Agent opens with the article's title, address and words, and the question filled
// in. The person sends it or not. The cards it makes wait in Flashcards until they are checked, each with a link back to this page.
// The person's highlights and their notes stay here. An agent may not read what is saved here by itself (worker.ts), so this press is
// how an article reaches it.
import { mini, sourceUrl } from "@mini/sdk";
import { blocksText } from "../core/blocks";
import type { Block } from "../core/types";
import type { Store } from "./store";

export const MAKE_CARDS_LABEL = "Make flashcards";
export interface CardsAsk { prompt: string; attachments: [{ kind: "page"; title: string; url?: string; text: string }] }

/** What the Agent is handed, or null when no text of the article is here: its title alone says too little. */
export function makeCardsFrom(address: string, title: string, blocks: readonly Block[]): CardsAsk | null {
  const text = blocksText(blocks).trim(), url = sourceUrl(address), name = title.slice(0, 300);
  if (!text) return null;
  return {
    prompt: `Make flashcards from the article “${name}”. One fact on each card, a short question on the front and a short answer on the back. Use only what the article says.`,
    attachments: [{ kind: "page", title: name, ...(url ? { url } : {}), text }],
  };
}

export async function askForCards(store: Store, data: CardsAsk): Promise<void> {
  const failed = "Could not hand the article to the Agent.";
  try {
    const r = await mini.intents.send({ intent: "ask.agent", data });
    if (r.status === "none") store.toast({ text: "The Agent is not here.", sub: "Add it from the Library, then try again.", kind: "warn", icon: "warn", duration: 7000 });
    else if (!r.ok && r.status !== "cancelled") store.failed(failed, r.error ? new Error(r.error.message) : undefined);
  } catch (e) { store.failed(failed, e); }
}
