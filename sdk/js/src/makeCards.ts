// "Make flashcards" in the More menu of a note, a PDF or an article. The Agent opens with what the person has in front of them and
// the question filled in; the person sends it or not. The cards wait in Flashcards until they are checked there, each with the way back
// to `from` (docs/design/sources.md), so what has no place to open again is not offered. Imported as `@mini/sdk/makeCards`.
//
//   const ask = makeCardsRequest({ thing: "note", title, text, from: { kind: "note", id } });
//   if (ask) { const problem = await askForCards(mini, ask); if (problem) say(problem); }
import { parseSource, type SourceRef } from "./source";

/** What a menu row says. One wording everywhere, so a person learns it once. */
export const MAKE_CARDS_LABEL = "Make flashcards";
/** The Agent takes 40,000 characters of an attachment (apps/agent/src/core/launch.ts); this leaves room for the lines added here. */
export const CARDS_TEXT_MAX = 39_000;

export interface CardsFrom {
  thing: "note" | "article" | "PDF";
  title: string;
  /** What it says, or the words the person selected in it. */
  text: string;
  /** Only the selected words are sent. */
  selected?: boolean;
  from: SourceRef;
}
export interface CardsRequest {
  intent: "ask.agent";
  data: { prompt: string; attachments: [{ kind: "page" | "text"; title: string; url?: string; text: string; from?: SourceRef }] };
}

/** What the Agent is handed, or null when there are no words to make cards from or no way back to them. */
export function makeCardsRequest({ thing, title, text, selected, from }: CardsFrom): CardsRequest | null {
  const words = text.trim(), place = parseSource(from), name = title.trim().slice(0, 300) || `Untitled ${thing}`;
  if (!words || !place) return null;
  const cut = words.length > CARDS_TEXT_MAX;
  // The Agent names a page and a PDF by itself. A note is known by its id, which a card needs to lead back to it.
  const body = [place.kind === "note" ? `Note id: ${place.id}` : "", cut ? words.slice(0, CARDS_TEXT_MAX) : words, cut ? `(This is the start of the ${thing}. The rest is not here.)` : ""].filter(Boolean).join("\n\n");
  return {
    intent: "ask.agent",
    data: {
      prompt: `Make flashcards from ${selected ? "these words of " : ""}the ${thing} “${name}”. One fact on each card, a short question on the front and a short answer on the back. Use only what ${selected ? "they say" : `the ${thing} says`}.`,
      attachments: [place.kind === "page" ? { kind: "page", title: name, url: place.url, text: body } : { kind: "text", title: name, text: body, from: place }],
    },
  };
}

interface Host { intents: { send(m: CardsRequest): Promise<{ ok: boolean; status?: string }> } }

/** Opens the Agent with it. Answers what to tell the person when it did not open, or null. */
export async function askForCards(host: Host, ask: CardsRequest): Promise<string | null> {
  try {
    const r = await host.intents.send(ask);
    if (r.ok || r.status === "cancelled") return null;
    if (r.status === "pending") return "Making flashcards waits for your approval in Requests.";
    if (r.status === "none") return "The Agent makes flashcards, and it is not here. Add it from the Library, then try again.";
  } catch { /* said below */ }
  return "Could not open the Agent. Try again.";
}
