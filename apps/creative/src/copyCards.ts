// Copy to another session: the cards selected here (picked.ts), written into another session of this workspace, each with its label
// and the name of who wrote it (a card written while names were off says nobody there too), its picture, link or file, and with its notes, checklist and cover, which say nobody, its size, and the days people gave it on the timeline. Votes, answers and their order by votes stay behind. The other session is opened for a moment with
// presence off, so nobody is shown in it, and once more to take them back.
import { withRecord } from "./cardRecord";
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { copiedDetails, NO_DETAILS, type Details, type DetailItem } from "./cardDetailRules";
import { copiedSize, NO_SIZES, type SizeItem, type Sizes } from "./sizes";
import { layoutOf, shownLane } from "./laneItems";
import { roomOf, SESSION_ID, sessionProblem, validItem, type Card, type CardView, type Entry, type Item, type Kind, type Person, type SessionInfo } from "./model";
import { whenId, type When } from "./timelineItems";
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

const NO_DAYS: ReadonlyMap<string, When> = new Map();
/** A card on its way to the other session, with what goes along beside it. */
export interface Copied { id: string; card: Card; more?: { op: "set"; id: string; value: DetailItem | SizeItem | When }[] }
/** The cards as the other session gets them: in the lane they are in where it has that lane, else in its first. `there`: what that
 *  session holds, for the lanes people made in it. `whens`: the cards' own days here; a day that a task or an action item keeps stays with it. */
export function copiesOf(cards: readonly CardView[], kind: Kind, me: Person, at: number, id: () => string = () => crypto.randomUUID(), details: Details = NO_DETAILS, sizes: Sizes = NO_SIZES, there: Iterable<Entry<Item>> = [], whens: ReadonlyMap<string, When> = NO_DAYS): Copied[] {
  const layout = layoutOf(there, kind);
  return cards.map(({ id: was, card: c }, i) => {
    const to = id();
    const days = whens.get(was);
    const more = [...copiedDetails(details.get(was), to, at + i), ...copiedSize(sizes.get(was), to, at + i), ...(days && !days.off ? [{ op: "set" as const, id: whenId(to), value: { ...days, card: to, by: me, at: at + i } }] : [])];
    return { id: to, ...(more.length ? { more } : {}), card: { t: "card", text: c.text, lane: shownLane(layout, c.lane), ...(c.anon && !c.by ? { anon: true as const } : { by: c.by ?? me }), at: at + i, ...(c.media ? { media: c.media } : {}), ...(c.label ? { label: c.label } : {}), ...(c.about && c.by ? { about: c.about } : {}), ...withRecord(c) } };
  });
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
