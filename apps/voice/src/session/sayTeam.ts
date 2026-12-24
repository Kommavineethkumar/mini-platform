// What people say to their team: a room of Voice's own in the workspace Voice is open in. Words go there only when somebody presses
// "Send to the team" or "Share answer", and never a recording. What is in an entry, and what is believed when it comes back, is core/teamSay.ts.
import type { MiniCollab } from "@mini/sdk";
import { wordsProblem } from "../core/debrief";
import { ANSWER_MOST, idIn, plain } from "../core/teamHandoff";
import { MESSAGE_ENTRY_MOST, MESSAGE_MOST, messageEntryProblem, messageKey, oldMessages, parseMessageKey, readTeamMessages, replyKey, TO_MOST, withAnswers, type NewMessage, type TeamMessage } from "../core/teamSay";
import { openTeamRoom, type TeamPlace } from "./teamRoom";

/** Words that waited for a connection and were then refused, so they can be put back where they were written. */
export type Unsent = NewMessage | { /** The message it answers. */ answers: string; text: string };

export interface SayTeam extends TeamPlace {
  list(): TeamMessage[];
  /** Without a connection it waits on this device and goes when there is one. Rejects, with words for the person, when it may not go. */
  send(id: string, m: NewMessage): Promise</** Its key in the list. */ string>;
  /** Takes a message of mine away for everyone, with its answers. */
  takeBack(message: string): Promise<void>;
  /** My answer; another one takes the place of the last. */
  answer(message: string, text: string): Promise<void>;
  removeAnswer(answer: string): Promise<void>;
  /** Also what was refused before this was called. */
  onUnsent(f: (u: Unsent) => void): () => void;
}

export const MESSAGES_ROOM = "messages";

/** The messages of the team Voice is open in, or null in a person's own workspace. */
export async function openSayTeam(collab: Pick<MiniCollab, "scope" | "room">, now: () => number = Date.now): Promise<SayTeam | null> {
  const r = await openTeamRoom(collab, MESSAGES_ROOM, {
    maxEntryBytes: MESSAGE_ENTRY_MOST, validate: messageEntryProblem,
    cannot: "You can read these messages, but not add to them.", full: "Someone has to take back an older message first.",
  });
  if (!r) return null;
  const { id: me, room, place, attempt, drop, entries } = r, by = place.me;
  const onUnsent = r.givenBack((id, value): Unsent | null => {
    const k = parseMessageKey(id);
    if (k?.writer !== me || messageEntryProblem(id, value)) return null;
    const v = value as { text: unknown; to?: unknown; toId?: unknown }, toId = idIn(v.toId);
    return k.kind === "t" ? { text: plain(v.text, MESSAGE_MOST), to: plain(v.to, TO_MOST), ...(toId ? { toId } : {}) } : { answers: k.message, text: plain(v.text, ANSWER_MOST) };
  });
  const may = (problem: string | null) => { if (problem) throw new Error(problem); };
  return {
    ...place,
    onUnsent,
    list: () => readTeamMessages(entries(), { id: me, name: by }, now()),
    async send(id, m) {
      const text = m.text.trim(), to = m.to.trim(), toId = to && idIn(m.toId);
      // A person who was picked is called what everybody there sees them called, which may be their address.
      may(wordsProblem(toId ? [text] : [text, to], MESSAGE_MOST));
      const key = messageKey(me, id);
      await attempt(() => room.update(key, { v: 1, by, text: plain(text, MESSAGE_MOST), ...(to ? { to: plain(to, TO_MOST) } : {}), ...(toId ? { toId } : {}) }));
      // Room for the next one. It was sent either way, so a clean-up that fails waits for the next.
      if (room.status === "live") await drop(oldMessages(room.entries(), me)).catch(() => {});
      return key;
    },
    async takeBack(message) {
      const k = parseMessageKey(message);
      if (k?.kind === "t" && k.writer === me) await attempt(() => drop(withAnswers(room.entries().map((e) => e.id), message)));
    },
    async answer(message, text) {
      may(wordsProblem([text.trim()], ANSWER_MOST));
      const words = plain(text, ANSWER_MOST);
      if (words) await attempt(() => room.update(replyKey(message, me), { v: 1, by, text: words }));
    },
    async removeAnswer(answer) { const k = parseMessageKey(answer); if (k?.kind === "r" && k.writer === me) await attempt(() => room.remove(answer)); },
  };
}
