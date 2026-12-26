// The decks on Notes' shelf (`kept.items` v1, developer/kept-items.md). The same facts that "flashcards.decks.list.v1" gives any caller,
// and never a card. Pure.
import { keptInvalid, keptLimit, KEPT_LIMITS, keptPlain, type KeptItem, type KeptList, type KeptListInput } from "@mini/sdk/kept";
import { counted } from "./days";
import { type Deck, findCards } from "./decks";

const SOURCE = "decks";
/** The one deck used last comes first. */
const byUse = (a: Deck, b: Deck): number => b.changedAt - a.changedAt || (a.id < b.id ? -1 : 1);

/** `ready`: how many cards of a deck are ready now. */
export function keptList(decks: readonly Deck[], ready: (d: Deck) => number, input: KeptListInput = {}): KeptList {
  const { query, cursor } = input, limit = keptLimit(input.limit, KEPT_LIMITS.listItems, KEPT_LIMITS.listDefault);
  if (query !== undefined && typeof query !== "string") throw keptInvalid("query must be text.");
  if (cursor !== undefined && !(typeof cursor === "string" && /^\d{1,5}$/.test(cursor))) throw keptInvalid("cursor must be one that this list gave.");
  const itemOf = (d: Deck): KeptItem => {
    const now = ready(d);
    return {
      id: d.id, source: SOURCE, title: keptPlain(d.name, KEPT_LIMITS.title), snippet: `${counted(d.total, "card")}${now ? `, ${now} to review` : ""}`,
      ...(d.changedAt ? { updatedAt: d.changedAt } : {}), open: { view: "main", params: { deck: d.id } },
    };
  };
  const words = (query ?? "").slice(0, KEPT_LIMITS.query), here = input.source === undefined || input.source === SOURCE;
  const all = here ? findCards(decks.map((d) => ({ d, front: d.name, back: "" })), words).map((x) => x.d).sort(byUse) : [], from = Number(cursor ?? 0), next = from + limit;
  return { sources: [{ id: SOURCE, label: "Flashcard decks", icon: "layers", count: decks.length }], items: all.slice(from, next).map(itemOf), total: all.length, ...(next < all.length ? { nextCursor: String(next) } : {}) };
}
