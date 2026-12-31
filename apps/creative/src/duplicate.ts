// Duplicate a session: a new one of the same kind, so with the same lanes, that votes by the same rules and has no cards.
// People may have named, coloured, added or taken off lanes (laneItems.ts): those come too.
// The rules and the lanes are entries of the session's own room, so both rooms are opened for a moment, without anyone showing as there.
import type { MiniCollab } from "@mini/sdk";
import { cut } from "./cut";
import { laneCopies } from "./laneItems";
import { shapeOf, type ShapeLane } from "./laneShape";
import { keepOrder, keptOrder } from "./cardOrder";
import { FREE_VOTES, LIMITS, roomOf, RULES_ID, rulesOf, validItem, type Item, type Kind, type Person, type VoteRules } from "./model";
import { roomSettled } from "./trail";

/** "Copy of Planning", within a title's limit; a copy of a copy says it once. */
export const copyTitle = (title: string): string => cut(`Copy of ${copyBase(title)}`, LIMITS.title).trim();
/** The name a copy was made from: "Copy of Planning" is still Planning. */
export const copyBase = (title: string): string => title.replace(/^Copy of (?=\S)/, "");

/** Gives the session `to` the voting rules and the lanes of `from`, and this device's order of its cards. False when they were not copied. `kind`: what both sessions are. */
export async function copySettings(collab: MiniCollab | undefined, from: string, to: string, by: Person, kind: Kind): Promise<boolean> {
  keepOrder(to, keptOrder(from));
  if (!collab) return false;
  const opened: { close(): void }[] = [];
  const open = async (session: string) => {
    const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    opened.push(room);
    if (room.status !== "live" && room.status !== "offline") throw new Error("The session did not open.");
    return room;
  };
  try {
    const old = await open(from);
    const rules = rulesOf(old.entries());
    const at = Date.now(), free = rules.votes === FREE_VOTES.votes && rules.hidden === FREE_VOTES.hidden;
    const writes: { id: string; value: Item }[] = [...laneCopies(old.entries(), kind, by, at), ...(free ? [] : [{ id: RULES_ID, value: { t: "rules" as const, votes: rules.votes, hidden: rules.hidden, by, at } }])];
    const [first] = writes;
    if (!first) return true;
    const made = await open(to);
    if (writes.length === 1) await made.update(first.id, first.value);
    else await made.batch(writes.map((w) => ({ op: "set" as const, ...w })));
    return true;
  } catch { return false; } finally { for (const room of opened) room.close(); }
}

/** Gives the session `to` the lanes people made in `from`, for a remix of the same kind. Without them its cards show in the lanes of its kind. */
export async function copyLanes(collab: MiniCollab | undefined, from: string, to: string, by: Person, kind: Kind): Promise<void> {
  if (!collab) return;
  const opened: { close(): void }[] = [];
  try {
    const old = await collab.room<Item, unknown>(roomOf(from), { validate: validItem, presenceMs: 0 });
    opened.push(old);
    await roomSettled(old as never);
    const writes = laneCopies(old.entries(), kind, by, Date.now());
    if (writes.length === 0) return;
    const made = await collab.room<Item, unknown>(roomOf(to), { validate: validItem, presenceMs: 0 });
    opened.push(made);
    await roomSettled(made as never);
    await made.batch(writes.map((w) => ({ op: "set" as const, ...w })));
  } catch { /* the cards are there all the same */ } finally { for (const room of opened) room.close(); }
}

/** The voting rules and own lanes of a session that is not open here, read once without anyone showing as there. Null when they cannot be read. */
export async function setupIn(collab: MiniCollab | undefined, session: string, kind: Kind): Promise<{ rules: VoteRules; lanes?: ShapeLane[] } | null> {
  if (!collab) return null;
  try {
    const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    try {
      await roomSettled(room as never);
      if (room.status !== "live" && room.status !== "offline") return null;
      const entries = room.entries(), lanes = shapeOf(entries, kind);
      return { rules: rulesOf(entries), ...(lanes ? { lanes } : {}) };
    } finally { room.close(); }
  } catch { return null; }
}
