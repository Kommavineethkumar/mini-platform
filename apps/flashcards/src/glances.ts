// What Mini's launcher shows of the decks and cards that have the words typed there. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { counted } from "./days";
import { type Card, cutTo, type Deck } from "./decks";

/** A side of a card can be a page long; a row is one line. */
const line = (s: string): string => { const t = s.replace(/[\s\p{Cc}]+/gu, " ").trim(); return t.length > 120 ? `${cutTo(t, 119)}…` : t; };
const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
const openDeck = (deck: Deck): LauncherAction => ({ do: "open", title: "Open deck", icon: "layers", view: "main", params: { deck: deck.id } });

/** Decks whose name has every word, then the cards. The back is beside the list, so a card's front does not give it away. */
export function findScreen(decks: readonly Deck[], cards: readonly { deck: Deck; card: Card }[], query: string): LauncherAnswer {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const named = decks.filter((d) => words.length > 0 && words.every((w) => plain(d.name).includes(w)));
  const items: LauncherItem[] = [
    ...named.map((d): LauncherItem => ({
      id: d.id, title: line(d.name) || "Deck", subtitle: counted(d.total, "card"), icon: "layers",
      actions: [openDeck(d), { do: "open", title: "Review this deck", icon: "play", view: "main", params: { review: true, deck: d.id } }],
    })),
    ...cards.map(({ deck, card }): LauncherItem => ({
      id: `${deck.id}/${card.id}`, title: line(card.front) || "Card", subtitle: line(deck.name), icon: "doc", detail: { text: card.back },
      actions: [openDeck(deck), ...(card.back.trim() ? [{ do: "copy" as const, title: "Copy the back", icon: "copy", text: card.back }] : [])],
    })),
  ];
  return { screen: "list", search: "app", placeholder: "Search decks and cards", items: items.slice(0, 100), empty: { title: "No card has those words", text: "Try another word, or part of one." } };
}
