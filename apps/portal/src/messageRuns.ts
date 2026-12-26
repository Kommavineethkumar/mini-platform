// Several messages in a row from one person read as one turn: the name and the time stand over the first. Pure.
import type { ChatMessage } from "@mini/types";

/** A pause this long starts a turn of its own, so a time is never far from the words it is for. */
export const RUN_MS = 5 * 60_000;

/** `m` goes on from the message right above it. Whatever its line says for itself (a reply, a bot's "via", "Edited", not sent yet) keeps the line. */
export function goesOn(above: ChatMessage | undefined, m: ChatMessage): boolean {
  if (!above || above.pending || m.pending || above.notice || m.notice || above.removed || m.removed) return false;
  if (!m.from || above.from !== m.from || m.replyTo || m.subject || m.edited !== undefined) return false;
  if (JSON.stringify(above.via ?? null) !== JSON.stringify(m.via ?? null)) return false;
  const apart = m.at - above.at;
  return apart >= 0 && apart <= RUN_MS;
}
