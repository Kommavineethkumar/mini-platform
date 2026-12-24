// What people left on the cards of the shared deck on screen, what they ask about them, the web page they are from, and the cards that wait for an answer (ways.ts, checks.ts, page.ts, wanted.ts), followed while it is.
import { type Check, checkEntry, checkOf, leftProblem } from "./checks";
import { dayOf } from "./days";
import { type Pair, tidy } from "./decks";
import { type CardPage, pageEntry, pageOf, type PageValue, type WebPage } from "./page";
import { saying } from "./team";
import { newTag, useTeamRoom } from "./teamRoom";
import type { TeamDecks } from "./useTeamDecks";
import { sameFront, type Wanted, WANTED_MAX, wantedEntry, wantedOf, type WantedValue } from "./wanted";
import { tidyWay, type Way, wayEntry, waysOf, waysRoom, type WayValue } from "./ways";

type Left = WayValue | Check | WantedValue | PageValue;
/** A card with its id in the shared deck. */
export type SharedCard = Pair & { id: string };
export interface Ways {
  place: string; me: string;
  /** False for someone who may only look, and while the workspace cannot be reached. */
  mayWrite: boolean;
  of: (card: string) => Way[];
  /** Leaves the person's own, or with "" takes it back. */
  leave: (card: string, text: string) => Promise<void>;
  /** The web page a card is from. */
  pageOf: (card: string) => CardPage | undefined;
  /** Keeps it for everyone, or with null takes it away. Answers with the way back. */
  setPage: (card: string, page: WebPage | null) => Promise<() => Promise<void>>;
  /** The question about a card, or who said that it is right. */
  check: (card: SharedCard) => Check | undefined;
  /** Asks about it, says that it is right, or with null takes that back. Answers with the way back. */
  setCheck: (card: SharedCard, to: { ask: string } | "right" | null) => Promise<() => Promise<void>>;
  /** Cards that wait for an answer. `fronts`: what the deck asks already. */
  wanted: (fronts: readonly string[]) => Wanted[];
  /** Asks for the answers to these. Those that the deck has, or that somebody asks for already, are left out; with none left it says
   *  why. Answers with how many were new, and the way back. */
  want: (asked: readonly string[], fronts: readonly string[]) => Promise<{ asked: number; undo: () => Promise<void> }>;
  /** It has its answer, or nobody asks for it any more. Answers with the way back. */
  unwant: (card: Wanted) => Promise<() => Promise<void>>;
  /** Tells the team what was done to the deck (useTeamDecks.tsx). */
  did: (words: string) => void;
}

/** `shared`: the deck in its workspace. Undefined for one that is not shared where the person is, and until its room has answered. */
export function useWays(team: TeamDecks | undefined, shared: { id: string; place: string } | undefined): Ways | undefined {
  const link = team && shared?.place === team.key ? shared : undefined;
  const { room, rs } = useTeamRoom<Left>(waysRoom(link?.id ?? ""), link?.place, leftProblem);
  if (!team || !link || !room || room.scope.key !== link.place || rs.status === "access-removed") return undefined;
  const { me, who, place } = team;
  const away = () => new Error(`${place} cannot be reached right now. Try again in a moment.`);
  /** Answers with the number of the change, 0 for nothing there. */
  const put = async (id: string, v: Left | undefined) => { try { if (v) return (await room.update(id, v)).seq; if (room.get(id)) await room.remove(id); return 0; } catch { throw away(); } };
  return {
    place, me, mayWrite: !!me && !rs.readOnly && rs.status === "live", did: (words) => team.did(link.id, words),
    of: (card) => waysOf(rs.entries, card),
    leave: async (card, text) => {
      const id = wayEntry(card, me), way = tidyWay(text);
      try {
        if (way) await room.update(id, { text: way, who });
        else if (room.get(id)) await room.remove(id);
      } catch { throw away(); }
      if (way) team.did(link.id, "left a way to remember a card");
    },
    pageOf: (card) => pageOf(rs.entries, card),
    setPage: async (card, page) => {
      const id = pageEntry(card), was = room.get(id)?.value, now = await put(id, page ? { ...page, who } : undefined);
      if (page) team.did(link.id, "added the page a card is from");
      return async () => {
        if ((room.get(id)?.seq ?? 0) !== now) throw new Error("Somebody else changed the page since. Theirs stands.");
        await put(id, was);
      };
    },
    check: (card) => checkOf(rs.entries, card.id, card),
    setCheck: async (card, to) => {
      const id = checkEntry(card.id), was = room.get(id)?.value, as = saying(card);
      const now = await put(id, to === null ? undefined : to === "right" ? { right: dayOf(Date.now()), from: me, who, as } : { ask: tidyWay(to.ask), from: me, who, as });
      if (to !== null) team.did(link.id, to === "right" ? "said that a card is still right" : "asked if a card is still right");
      return async () => {
        // Somebody asked or answered since: theirs stands.
        if ((room.get(id)?.seq ?? 0) !== now) throw new Error("Somebody else asked or answered about this card since. Their words stand.");
        await put(id, was);
      };
    },
    wanted: (fronts) => wantedOf(rs.entries, me, fronts),
    want: async (texts, fronts) => {
      const all = room.entries().filter((e) => e.id.startsWith("n:")), there = wantedOf(all, me, fronts), fresh: string[] = [];
      for (const front of texts.map(tidy)) if (![...fronts, ...there.map((w) => w.front), ...fresh].some((f) => sameFront(f, front))) fresh.push(front);
      if (!fresh.length) {
        const one = texts.length === 1 ? there.find((w) => sameFront(w.front, texts[0] ?? "")) : undefined;
        throw new Error(one ? (one.from === me ? "You ask for this one already." : `${one.who} asks for this one already.`) : texts.length === 1 ? "The deck already has a card with this front." : "The deck has all of these already, or somebody asks for them.");
      }
      if (there.length + fresh.length > WANTED_MAX) throw new Error(`${WANTED_MAX} cards of a deck can wait for an answer. ${there.length ? `${there.length} ${there.length === 1 ? "waits" : "wait"} already.` : "Ask for fewer at a time."}`);
      const ids = fresh.map(() => wantedEntry(newTag()));
      // Those that the deck got in another way are swept up here, since nobody sees them any more.
      const old = all.filter((e) => !there.some((w) => wantedEntry(w.id) === e.id));
      try { await room.batch([...old.map((e) => ({ op: "del" as const, id: e.id })), ...ids.map((id, i) => ({ op: "set" as const, id, value: { front: fresh[i] ?? "", from: me, who } }))]); } catch { throw away(); }
      team.did(link.id, "asked for answers");
      return { asked: ids.length, undo: async () => { const left = ids.filter((id) => room.get(id)); try { if (left.length) await room.batch(left.map((id) => ({ op: "del" as const, id }))); } catch { throw away(); } } };
    },
    unwant: async ({ id, front, from, who: name }) => {
      const at = wantedEntry(id), was = room.get(at), answered = () => new Error("Somebody answered this one already.");
      if (!was) throw answered();
      // Two who answer it in the same moment would both add a card.
      try { await room.remove(at, { ifSeq: was.seq }); } catch (e) { throw (e as { collabCode?: string }).collabCode === "collab_conflict" ? answered() : away(); }
      return async () => { await put(at, { front, from, who: name }); };
    },
  };
}
