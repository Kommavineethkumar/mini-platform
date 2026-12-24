// "Ask the Agent to make cards from your notes", where there are no cards yet. It opens the Agent with a question filled in
// (`ask.agent`, docs/CONTRACT.md § 3.8): the person changes it, and sends it or not. An app is not told which others are installed, so
// the button is always here and says so when nothing answers.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Tell } from "./App";
import { words } from "./api";

export const askPrompt = (deck?: string): string =>
  `Read my notes about … and make flashcards from them${deck ? `, in the deck “${deck}”` : ""}. One fact on each card, a short question on the front and a short answer on the back. Use only what the notes say.`;

export function AskAgent({ deck, tell }: { deck?: string; tell: Tell }) {
  async function ask() {
    try {
      const r = await mini.intents.send({ intent: "ask.agent", data: { prompt: askPrompt(deck) } });
      if (r.status === "none") tell("The Agent is not installed. You can add it from the Library.");
      else if (!r.ok && r.status !== "cancelled") tell(r.error?.message ?? "The Agent could not be opened. Try again.");
    } catch (e) { tell(words(e)); }
  }
  return <Button icon="agent" label="Ask the Agent to make cards from your notes" onClick={ask}><span>Ask the Agent to make cards<span class="wide"> from your notes</span></span></Button>;
}
