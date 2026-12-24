// What people left on the cards of the shared deck on screen, and what they ask about them (ways.ts, checks.ts), followed while it is.
import { type Check, checkEntry, checkOf, leftProblem } from "./checks";
import { dayOf } from "./days";
import type { Pair } from "./decks";
import { saying } from "./team";
import { useTeamRoom } from "./teamRoom";
import type { TeamDecks } from "./useTeamDecks";
import { tidyWay, type Way, wayEntry, waysOf, waysRoom, type WayValue } from "./ways";

/** A card with its id in the shared deck. */
export type SharedCard = Pair & { id: string };
export interface Ways {
  place: string; me: string;
  /** False for someone who may only look, and while the workspace cannot be reached. */
  mayWrite: boolean;
  of: (card: string) => Way[];
  /** Leaves the person's own, or with "" takes it back. */
  leave: (card: string, text: string) => Promise<void>;
  /** The question about a card, or who said that it is right. */
  check: (card: SharedCard) => Check | undefined;
  /** Asks about it, says that it is right, or with null takes that back. Answers with the way back. */
  setCheck: (card: SharedCard, to: { ask: string } | "right" | null) => Promise<() => Promise<void>>;
}

/** `shared`: the deck in its workspace. Undefined for one that is not shared where the person is, and until its room has answered. */
export function useWays(team: TeamDecks | undefined, shared: { id: string; place: string } | undefined): Ways | undefined {
  const link = team && shared?.place === team.key ? shared : undefined;
  const { room, rs } = useTeamRoom<WayValue | Check>(waysRoom(link?.id ?? ""), link?.place, leftProblem);
  if (!team || !link || !room || room.scope.key !== link.place || rs.status === "access-removed") return undefined;
  const { me, who, place } = team;
  const away = () => new Error(`${place} cannot be reached right now. Try again in a moment.`);
  return {
    place, me, mayWrite: !!me && !rs.readOnly && rs.status === "live",
    of: (card) => waysOf(rs.entries, card),
    leave: async (card, text) => {
      const id = wayEntry(card, me), way = tidyWay(text);
      try {
        if (way) await room.update(id, { text: way, who });
        else if (room.get(id)) await room.remove(id);
      } catch { throw away(); }
    },
    check: (card) => checkOf(rs.entries, card.id, card),
    setCheck: async (card, to) => {
      const id = checkEntry(card.id), was = room.get(id)?.value, as = saying(card);
      const put = async (v: WayValue | Check | undefined) => { try { if (v) return (await room.update(id, v)).seq; if (room.get(id)) await room.remove(id); return 0; } catch { throw away(); } };
      const now = await put(to === null ? undefined : to === "right" ? { right: dayOf(Date.now()), from: me, who, as } : { ask: tidyWay(to.ask), from: me, who, as });
      return async () => {
        // Somebody asked or answered since: theirs stands.
        if ((room.get(id)?.seq ?? 0) !== now) throw new Error("Somebody else asked or answered about this card since. Their words stand.");
        await put(was);
      };
    },
  };
}
