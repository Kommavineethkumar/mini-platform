// What others did to a shared deck since the person last looked at it: one line above its cards, and only those cards on wish.
// Looking at the deck is having looked: they stay marked until the person leaves it, and are no news the next time.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { call } from "./api";
import { counted } from "./days";
import type { CardRow } from "./decks";
import type { News } from "./team";
import type { Standing } from "./useTeamDecks";

/** At most this many names, then "and 2 others". */
const NAMES = 3;

export interface DeckNews {
  /** The cards that somebody else added or changed, and still has in the deck. */
  cards: CardRow[];
  of: (card: CardRow) => keyof News | undefined;
  /** Who did it, when that is known. */
  who: string[];
}

/** Undefined while there is none, and until the workspace has answered. */
export function useNews(deck: string, cards: readonly CardRow[] | undefined, standing: Standing | undefined): DeckNews | undefined {
  /** All of this visit: the worker forgets them as soon as they were on screen. */
  const seen = useRef(new Map<string, keyof News>());
  const [visible, setVisible] = useState(true);
  useEffect(() => mini.on("visibility", (v: boolean) => setVisible(v)), []);
  const fresh = standing ? (cards ?? []).flatMap((c) => (c.news && c.shared ? [{ id: c.shared.id, news: c.news }] : [])) : [];
  for (const c of fresh) if (!seen.current.has(c.id)) seen.current.set(c.id, c.news);
  const ids = fresh.map((c) => c.id).join(" ");
  useEffect(() => {
    // Not kept is not lost: then they are news once more.
    if (ids && visible) call("flashcards.team.looked.v1", { deck, cards: ids.split(" ") }).catch(() => {});
  }, [ids, visible]);
  const of = (card: CardRow) => seen.current.get(card.shared?.id ?? ""), found = standing ? (cards ?? []).filter(of) : [];
  if (!found.length) return undefined;
  return { cards: found, of, who: [...new Set(found.flatMap((c) => standing?.who(c.shared?.id ?? "") ?? []))] };
}

/** "added 3 cards and changed 2" */
function did({ cards, of }: DeckNews): string {
  const added = cards.filter((c) => of(c) === "added").length, changed = cards.length - added;
  return [added && `added ${counted(added, "card")}`, changed && `changed ${added ? changed : counted(changed, "card")}`].filter(Boolean).join(" and ");
}

export function NewsLine({ news, all, only, onOnly }: { news: DeckNews; /** How many cards the deck has. */ all: number; /** Only these cards are listed. */ only: boolean; onOnly: (only: boolean) => void }) {
  const { who } = news, named = who.length > NAMES ? who.slice(0, NAMES - 1) : who, more = who.length - named.length;
  return (
    <div class="news">
      <p role="status">
        {named.map((name, i) => <span key={name}>{i === 0 ? "" : i === named.length - 1 && !more ? " and " : ", "}<bdi>{name}</bdi></span>)}
        {more ? ` and ${more} others` : who.length ? "" : "Others"} {did(news)} since you last looked.
      </p>
      {(only || news.cards.length < all) && <Button size="sm" onClick={() => onOnly(!only)}>{only ? "Show all cards" : news.cards.length === 1 ? "Show it" : "Show them"}</Button>}
    </div>
  );
}
