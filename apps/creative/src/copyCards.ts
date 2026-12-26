// Copy to another session: the cards selected here (picked.ts), written into another session of this workspace, each with its label
// and the name of who wrote it. Votes, answers and their order by votes stay behind. The other session is opened for a moment with
// presence off, so nobody is shown in it, and once more to take them back.
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { LANES, roomOf, SESSION_ID, sessionProblem, validItem, type Card, type CardView, type Item, type Kind, type Person, type SessionInfo } from "./model";
import { roomSettled } from "./trail";

/** How many sessions the list to copy to shows. */
export const COPY_TO_MAX = 6;
export interface CopyTarget { session: string; title: string; kind: Kind; at: number }

const heldAt = (s: SessionInfo): number => s.starts ?? s.at;
/** The other sessions nearest to now, the ones just held and the ones just ahead. */
export function copyTargets(sessions: Iterable<{ id: string; value: SessionInfo }>, here: string, now = Date.now()): CopyTarget[] {
  const far = (t: CopyTarget) => Math.abs(t.at - now);
  return [...sessions].filter((e) => e.id !== here && SESSION_ID.test(e.id) && sessionProblem(e.value) === null)
    .map((e) => ({ session: e.id, title: e.value.title, kind: e.value.kind, at: heldAt(e.value) }))
    .sort((a, b) => far(a) - far(b) || (a.session < b.session ? -1 : 1)).slice(0, COPY_TO_MAX);
}

/** The cards as the other session gets them: in the lane they are in where it has that lane, else in its first. */
export function copiesOf(cards: readonly CardView[], kind: Kind, me: Person, at: number, id: () => string = () => crypto.randomUUID()): { id: string; card: Card }[] {
  const lanes = LANES[kind];
  return cards.map(({ card: c }, i) => ({
    id: id(),
    card: { t: "card", text: c.text, lane: (lanes.find((l) => l.id === c.lane) ?? lanes[0])?.id ?? c.lane, by: c.by ?? me, at: at + i, ...(c.label ? { label: c.label } : {}), ...(c.about && c.by ? { about: c.about } : {}) },
  }));
}

/** Opens another session of `scope` for one change, without anyone showing as there. Throws, in words for the person, when it cannot be changed. */
export async function inSession<T>(collab: Pick<MiniCollab, "room">, scope: string, session: string, run: (room: CollabRoom<Item, unknown>) => Promise<T>): Promise<T> {
  const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
  try {
    await roomSettled(room);
    if (room.status !== "live") throw new Error("That session could not be reached.");
    if (room.scope.key !== scope || room.readOnly) throw new Error("You can only view that session.");
    return await run(room);
  } finally { room.close(); }
}
