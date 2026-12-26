// New cards from the session (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "New cards from the session"). A session
// put on a board ("Put on a board") keeps growing after it was sent. Canvas asks for the session's cards as they are now
// (`work.cards.creative`, @mini/sdk workCards.ts) and brings in the ones it does not have yet. Creative serves the link only
// while its lab is on, and reads the session's own room without joining its presence: the room a session screen already has
// open, or one opened just to read with presence off (as Feedback comes home does, feedbackLink.ts).
//
// What leaves: each lane's title and each card's words, in the order they were written, with an opaque id that is the same for
// the same card every time (`workCardId`, a hash of the session and the card's entry id). Never who wrote a card, a vote, a
// count of votes or an order made from them (so hidden votes stay hidden), a reaction, a stack, or a card an app wrote
// (Builder's "What changed in …"). Only a session listed in this workspace, found by a way back Creative itself would open.
//
// "Put on a board" sends the same ids beside its notes (handoff.ts `toCanvas` with `cardIdOf`, only with the lab on), so the
// board knows from the start which cards it already has.
import { useEffect, useRef } from "preact/hooks";
import { fitWorkCards, mini, serveWorkCards, workCardId, type LinkProvider, type MiniCollab, type MiniLink, type WorkCardIn, type WorkCards } from "@mini/sdk";
import { boardOf, roomOf, validItem, type Entry, type Item, type Kind, type SessionInfo } from "./model";
import { checkBack, openRoomEntries, roomSettled } from "./trail";

/** A card's id on the link: opaque and stable, never the room entry's id. */
export const cardIdOf = (session: string, entry: string): string => workCardId("creative", session, entry);

/**
 * A session's cards as the link sends them: one lane per lane of the session's kind, each card's words in the order written.
 * The board is read with no person (`me` empty) and never by votes, so nothing about votes shapes the answer. A card an app
 * wrote is left out; a lane with no cards is left out.
 */
export function sessionCards(session: string, kind: Kind, entries: Iterable<{ id: string; value: unknown }>, at: number): WorkCards {
  const valid: Entry<Item>[] = [];
  for (const e of entries) if (validItem(e.id, e.value) === null) valid.push({ id: e.id, value: e.value as Item });
  const board = boardOf(valid, kind, "", false);
  const lanes = board.lanes.map(({ lane, cards }) => ({
    title: lane.title,
    cards: cards.filter((c) => !c.card.fromApp).map((c): WorkCardIn => ({ id: cardIdOf(session, c.id), text: c.card.text, at: c.card.at })),
  })).filter((l) => l.cards.length > 0);
  return fitWorkCards(lanes, at);
}

/** What the provider reads of Creative at the moment it is asked. */
export interface SessionCardsPane {
  collab: MiniCollab | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  /** The entries of a session's room when a session screen has it open; else null. */
  openEntries?: (session: string) => { id: string; value: unknown }[] | null;
  now?: () => number;
}

/**
 * The cards of the session `back` names, read again by Creative's own rule (checkBack) and only when that session is listed in
 * this workspace. Null otherwise, or when the session cannot be read. Never joins the session's presence.
 */
export async function readSessionCards(back: unknown, pane: SessionCardsPane): Promise<WorkCards | null> {
  const b = checkBack("creative", back);
  const session = typeof b?.session === "string" ? b.session : null;
  if (!session || !pane.collab) return null;
  const info = pane.listed(session);
  if (!info) return null;
  const at = (pane.now ?? Date.now)();
  const open = pane.openEntries?.(session) ?? null;
  if (open) return sessionCards(session, info.kind, open, at);
  // Presence off: reading the cards must never show this person in the session.
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await pane.collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    if (room.status === "access-removed" || room.status === "loading") return null;
    return sessionCards(session, info.kind, room.entries(), at);
  } catch {
    return null;
  } finally {
    room?.close();
  }
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Serve `work.cards.creative` while Creative's Trail lab is on. `pane` is read at each call. Off, nothing answers. */
export function useServeSessionCards(on: boolean, pane: () => Omit<SessionCardsPane, "openEntries">): void {
  const now = useRef(pane);
  now.current = pane;
  useEffect(() => {
    const link = linkApi();
    if (!on || !link) return;
    let served: LinkProvider | null = null;
    try { served = serveWorkCards(link, (back) => readSessionCards(back, { ...now.current(), openEntries: openRoomEntries })); } catch { return; }
    return () => served?.close();
  }, [on]);
}
