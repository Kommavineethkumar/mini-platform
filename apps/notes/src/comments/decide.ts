// "Suggest a change" (labs): deciding on one, so that it is decided once. The decision is written before the note is touched,
// on the state as this person's Mini last saw it, and the room takes only one of two written at the same moment: whoever comes
// second is told so and changes nothing. docs/design/note-text-comments.md.
import type { CollabRoom } from "@mini/sdk";
import { nameOf, stateKey, threadsOf, type Author, type How, type Thread, type Value } from "./model";

/** Why something was not done, in words for the person. */
export class Refused extends Error {}
export const OFFLINE = "You are offline. Accept or decline this when you are back.";
type Room = Pick<CollabRoom<Value, unknown>, "entries" | "update" | "status">;

const find = (room: Room, me: string, id: string): Thread | undefined => threadsOf(room.entries(), me).find((t) => t.id === id);
/** "Asha accepted this already." */
const already = (t: Thread, me: string): string => `${t.resolved?.by.id === me ? "You" : nameOf(t.resolved?.by ?? { name: "" })} ${t.resolved?.how === "declined" ? "declined" : t.resolved?.how ? "accepted" : "resolved"} this already.`;
const say = (room: Room, by: Author, id: string, how?: How) => room.update(stateKey(id), { t: "state", on: id, resolved: how !== undefined, by, at: Date.now(), ...(how ? { how } : {}) });

/** Decide on `id`, or throw what to tell the person. It is theirs once this returns. */
export async function claim(room: Room, by: Author, id: string, how: How): Promise<void> {
  if (room.status !== "live") throw new Refused(OFFLINE);
  const open = find(room, by.id, id);
  if (open?.suggest === undefined) throw new Refused("This suggestion was deleted.");
  if (open.resolved) throw new Refused(already(open, by.id));
  let kept: { pending?: true };
  try { kept = await say(room, by, id, how); }
  catch (e) {
    if ((e as { collabCode?: string } | null)?.collabCode !== "collab_conflict") throw e;
    const now = find(room, by.id, id);
    throw new Refused(now?.resolved ? already(now, by.id) : "Someone else changed this at the same moment. Look at it again.");
  }
  // The connection went meanwhile: whether it was first is not known, so it is not decided.
  if (kept.pending) { await reopen(room, by, id); throw new Refused(OFFLINE); }
}
/** The words are in the note. */
export const settle = (room: Room, by: Author, id: string) => say(room, by, id, "accepted");
export const reopen = (room: Room, by: Author, id: string) => say(room, by, id);
