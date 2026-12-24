// What people in the team workspace or project in front do not eat (notEaten.ts has the rules), and the one change to it: a
// person's own words. In a personal workspace nothing is opened.
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import type { Done } from "./api";
import type { Dinner, SharedDish } from "./dinners";
import { clashes, clashText, dinnerClashes, type Eater, type EaterEntry, eaterKey, type EaterOp, eaterProblem, EATERS, eaterText, type EaterValue, foodsIn, type NotFor, readEaters, readWords } from "./notEaten";
import { listed } from "./sentences";
import { myName, same } from "./shared";
import { placeName, problem, roomError, useTeamRoom } from "./useTeamRoom";

export interface NotEaten {
  /** The workspace's or project's name. */
  place: string;
  me: string;
  /** Null until the Portal, or what this device kept, has answered. */
  people: readonly Eater[] | null;
  mayWrite: boolean;
  /** The line for a dish someone is about to plan, for a dinner and for a dish: "Ben does not eat nuts". */
  notFor: NotFor;
  dinner: (d: Dinner | undefined) => string[];
  dish: (d: SharedDish | null) => string[];
  /** The person's own words, in place of what they were. None takes them off. */
  write: (text: string) => Promise<Done>;
}

/** Undefined in a personal workspace. */
export function useNotEaten(team: CollabScope | undefined): NotEaten | undefined {
  const { room, rs } = useTeamRoom<EaterValue>(EATERS, team?.key, eaterProblem);
  const entries = rs.entries as readonly EaterEntry[], known = !!room && rs.status !== "loading";
  const people = useMemo(() => (known ? readEaters(entries) : null), [known, entries]);
  if (!team?.self) return undefined;
  const me = team.self.id, name = myName(team.self.name), key = eaterKey(me), lines = (all: ReturnType<typeof clashes>): string[] => all.map((c) => eaterText(c, me));
  const send = async (op: EaterOp): Promise<void> => { if (!room) throw problem("This is still opening. Try again in a moment."); try { await room.batch([op]); } catch (e) { throw roomError(e, "list"); } };
  const set = (words: string[]): Promise<void> => send(words.length ? { op: "set", id: key, value: { name, words } } : { op: "del", id: key });

  return {
    place: placeName(team), me, people, mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    notFor: (food) => clashText(clashes(people ?? [], food), me),
    dinner: (d) => (d ? lines(dinnerClashes(people ?? [], d)) : []),
    dish: (d) => (d ? lines(clashes(people ?? [], { name: d.name, items: foodsIn(d.ingredients) })) : []),
    async write(text) {
      const words = readWords(text), was = room?.get(key)?.value.words ?? [];
      if (!same(words, was)) await set(words);
      return {
        message: words.length ? `Everyone in ${placeName(team)} sees that you do not eat ${listed(words)}.` : "Nothing is written down for you.",
        undo: async () => { if (!same(room?.get(key)?.value.words ?? [], words)) throw problem("It was changed again since, so it was left as it is.", "conflict"); await set(was); },
      };
    },
  };
}
