// Duplicate a session: a new one of the same kind, so with the same lanes, that votes by the same rules and has no cards.
// The rules are an entry of the session's own room, so both rooms are opened for a moment, without anyone showing as there.
import type { MiniCollab } from "@mini/sdk";
import { keepOrder, keptOrder } from "./cardOrder";
import { FREE_VOTES, LIMITS, roomOf, RULES_ID, rulesOf, validItem, type Item, type Person, type VoteRules } from "./model";
import { roomSettled } from "./trail";

/** "Copy of Planning", within a title's limit; a copy of a copy says it once. */
export const copyTitle = (title: string): string => `Copy of ${copyBase(title)}`.slice(0, LIMITS.title).trim();
/** The name a copy was made from: "Copy of Planning" is still Planning. */
export const copyBase = (title: string): string => title.replace(/^Copy of (?=\S)/, "");

/** Gives the session `to` the voting rules of `from`, and this device's order of its cards. False when the rules were not copied. */
export async function copySettings(collab: MiniCollab | undefined, from: string, to: string, by: Person): Promise<boolean> {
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
    if (rules.votes === FREE_VOTES.votes && rules.hidden === FREE_VOTES.hidden) return true;
    const made = await open(to);
    await made.update(RULES_ID, { t: "rules", votes: rules.votes, hidden: rules.hidden, by, at: Date.now() });
    return true;
  } catch { return false; } finally { for (const room of opened) room.close(); }
}

/** The voting rules of a session that is not open here, read once without anyone showing as there. Null when they cannot be read. */
export async function rulesIn(collab: MiniCollab | undefined, session: string): Promise<VoteRules | null> {
  if (!collab) return null;
  try {
    const room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    try {
      await roomSettled(room as never);
      if (room.status !== "live" && room.status !== "offline") return null;
      return rulesOf(room.entries());
    } finally { room.close(); }
  } catch { return null; }
}
