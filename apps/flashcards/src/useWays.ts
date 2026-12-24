// What people left on the cards of the shared deck on screen (ways.ts), followed while it is.
import type { DeckRow } from "./decks";
import { useTeamRoom } from "./teamRoom";
import type { TeamDecks } from "./useTeamDecks";
import { tidyWay, type Way, wayEntry, wayProblem, waysOf, waysRoom, type WayValue } from "./ways";

export interface Ways {
  place: string; me: string;
  /** False for someone who may only look, and while the workspace cannot be reached. */
  mayWrite: boolean;
  of: (card: string) => Way[];
  /** Leaves the person's own, or with "" takes it back. */
  leave: (card: string, text: string) => Promise<void>;
}

/** Undefined for a deck that is not shared where the person is, and until its room has answered. */
export function useWays(team: TeamDecks | undefined, deck: DeckRow | undefined): Ways | undefined {
  const link = team && deck?.team?.place === team.key ? deck.team : undefined;
  const { room, rs } = useTeamRoom<WayValue>(waysRoom(link?.id ?? ""), link?.place, wayProblem);
  if (!team || !link || !room || room.scope.key !== link.place || rs.status === "access-removed") return undefined;
  const { me, who, place } = team;
  return {
    place, me, mayWrite: !!me && !rs.readOnly && rs.status === "live",
    of: (card) => waysOf(rs.entries, card),
    leave: async (card, text) => {
      const id = wayEntry(card, me), way = tidyWay(text);
      try {
        if (way) await room.update(id, { text: way, who });
        else if (room.get(id)) await room.remove(id);
      } catch { throw new Error(`${place} cannot be reached right now. Try again in a moment.`); }
    },
  };
}
