// "Is this still right?" on a card of a shared deck (checks.ts): under its answer, on the deck's page, and the two dialogs.
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";
import { type AskValue, type Check, isAsked } from "./checks";
import { counted, dayOf } from "./days";
import type { CardRow } from "./decks";
import { Ask } from "./dialogs";
import { dayWords } from "./KnowBy";
import { SideField, Words } from "./parts";
import type { TeamDecks } from "./useTeamDecks";
import { PageLink } from "./PageView";
import type { SharedCard, Ways } from "./useWays";
import { tidyWay, WAY_MAX } from "./ways";

const RIGHT = "You said that it is right.", BACK = "Your question is taken back.";

/** "today", "yesterday", "on Fri, Jan 8" */
export function onDate(day: number): string {
  const today = dayOf(Date.now());
  return day >= today ? "today" : day === today - 1 ? "yesterday" : `on ${dayWords(day, today)}`;
}
/** The deck's card as the others know it, or undefined for one that only this copy has. */
export const sharedCard = (c: { front: string; back: string; shared?: { id: string } } | undefined): SharedCard | undefined => (c?.shared ? { id: c.shared.id, front: c.front, back: c.back } : undefined);

function Says({ check, me }: { check: AskValue; me: string }) {
  return (
    <p>{check.from === me ? "You ask" : <><bdi>{check.who}</bdi> asks</>} if this is still right{check.ask ? ": " : "."}{check.ask && <Words>{check.ask}</Words>}</p>
  );
}

/** Under the answer of a card in a review. */
export function CheckLine({ ways, card, tell, onEdit }: { ways: Ways; card: SharedCard; tell: Tell; onEdit: () => void }) {
  const check = ways.check(card);
  if (!check) return null;
  if (!isAsked(check)) return <p class="muted checked">{check.from === ways.me ? "You" : <bdi>{check.who}</bdi>} checked this {onDate(check.right)}.</p>;
  const own = check.from === ways.me;
  const settle = () => ways.setCheck(card, own ? null : "right").then((undo) => tell(own ? BACK : RIGHT, undo), (e: unknown) => tell(words(e)));
  return (
    <div class="check" role="note" aria-label="A question about this card">
      <Says check={check} me={ways.me} />
      {ways.mayWrite && <div class="do"><Button size="sm" onClick={() => void settle()}>{own ? "Take it back" : "It is right"}</Button><Button size="sm" onClick={onEdit}>Edit card</Button></div>}
    </div>
  );
}

export function AskCheck({ card, ways, onClose, onAsked }: { card: SharedCard; ways: Ways; onClose: () => void; onAsked: (undo: () => Promise<void>) => void }) {
  const [text, setText] = useState("");
  return (
    <Ask title="Is this still right?" sub={card.front} verb="Ask" onClose={onClose} act={() => (tidyWay(text).length > WAY_MAX ? `Keep it to ${WAY_MAX} characters.` : ways.setCheck(card, { ask: text }).then(onAsked))}>
      {(submit) => (
        <>
          <SideField label="What looks off? (optional)" value={text} onInput={(v) => setText(v.slice(0, WAY_MAX))} rows={2} placeholder="The price went up in May" onEnter={submit} />
          <p class="muted" data-tells>{`Everyone in ${ways.place} who has this deck sees it with the answer, and your name, until somebody changes the card or says it is right.`}</p>
        </>
      )}
    </Ask>
  );
}

/** A card with a question, from the deck's page. */
export function SeeCheck({ card, ways, tell, onEdit, onClose }: { card: SharedCard; ways: Ways; tell: Tell; onEdit: () => void; onClose: () => void }) {
  const check = ways.check(card), [error, setError] = useState(""), busy = useRef(false);
  // Somebody else answered it while it was on screen.
  useEffect(() => { if (!isAsked(check)) onClose(); }, [isAsked(check)]);
  if (!isAsked(check)) return null;
  const own = check.from === ways.me, page = ways.pageOf(card.id);
  async function settle() {
    if (busy.current) return;
    busy.current = true;
    try { const undo = await ways.setCheck(card, own ? null : "right"); tell(own ? BACK : RIGHT, undo); } catch (e) { setError(words(e)); }
    busy.current = false;
  }
  return (
    <Dialog title="Is this still right?" width={420} onClose={onClose} footer={<><Button onClick={onEdit}>Edit card</Button><Button kind={own ? undefined : "primary"} onClick={() => void settle()}>{own ? "Take it back" : "It is right"}</Button></>}>
      <div class="form">
        <Says check={check} me={ways.me} />
        <div class="asked-card"><Words lines>{card.front}</Words><Words lines class="muted">{card.back}</Words>{page && <PageLink page={page} tell={tell} />}</div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** Puts a number about the deck on screen right on the list of decks, once it is known. */
export function useListed(known: boolean, deck: string | undefined, n: number, listed: number, put: () => Promise<void> | undefined): void {
  useEffect(() => {
    if (!known || n === listed) return;
    // A moment later: a card and what is asked about it come from two rooms, and one may be ahead of the other.
    const t = setTimeout(() => { put()?.catch(() => {}); }, 400);
    return () => clearTimeout(t);
  }, [known, deck, n, listed]);
}

/** The cards of a deck that somebody asks about. Whoever has the deck in front of them keeps their number right on the list of decks. */
export function useAsked(deck: { id: string; name: string } | undefined, cards: readonly CardRow[] | undefined, ways: Ways | undefined, team: TeamDecks | undefined, behind: boolean): { cards: CardRow[]; of: (card: CardRow) => Check | undefined } {
  const of = (c: CardRow) => { const card = sharedCard(c); return card && ways?.check(card); };
  const asked = ways && cards ? cards.filter((c) => isAsked(of(c))) : [];
  const known = !!deck && !!cards && !!ways?.mayWrite && !!team?.ready && !behind, n = asked.length, listed = deck ? team?.askedOf(deck.id) ?? 0 : 0;
  useListed(known, deck?.id, n, listed, () => deck && team?.setAsked(deck.id, deck.name, n));
  return { cards: asked, of };
}

export function AskedLine({ asked, me, all, only, onOnly }: { asked: ReturnType<typeof useAsked>; me: string; all: number; only: boolean; onOnly: (only: boolean) => void }) {
  const { cards, of } = asked, first = cards[0] && of(cards[0]);
  if (!first) return null;
  const same = cards.every((c) => of(c)?.from === first.from);
  return (
    <div class="news">
      <p role="status">{!same ? `${counted(cards.length, "card")} need a check.` : <>{first.from === me ? "You ask" : <><bdi>{first.who}</bdi> asks</>}{cards.length > 1 ? ` if ${counted(cards.length, "card")} are still right.` : " if a card is still right."}</>}</p>
      {(only || cards.length < all) && <Button size="sm" onClick={() => onOnly(!only)}>{only ? "Show all cards" : cards.length === 1 ? "Show it" : "Show them"}</Button>}
    </div>
  );
}
