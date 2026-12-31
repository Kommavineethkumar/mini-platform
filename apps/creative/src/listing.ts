// Putting a session on the list as it is opened (from Schedule, a link, another app), which everyone who opens it does by itself.
import type { SessionInfo } from "./model";
import type { Room } from "./rooms";

/**
 * Lists `session` as `info`, or brings what the list `have`s up to date with it. Whoever was first stays: opening a session is no change
 * of a person's own, so when it waited for the connection and somebody listed the session meanwhile, nobody hears that a change was lost.
 */
export async function listSession(room: Pick<Room<SessionInfo>, "update">, session: string, info: SessionInfo, have?: SessionInfo): Promise<void> {
  if (have) { await room.update(session, info, { base: have }); return; }
  const put = await room.update(session, info);
  // Made from itself, it changes nothing of another's, and is the new entry it is where there is none.
  if (put.pending) await room.update(session, info, { base: info });
}
