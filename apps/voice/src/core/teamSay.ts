// A message to the team, as plain data: words that somebody spoke or typed in Voice and sent to everyone in the workspace, perhaps
// meant for one of them, with short answers. Pure: no room, no storage, no DOM. It has a room of its own, so an older Voice goes on
// reading its handoffs. As with those (teamHandoff.ts), an entry counts only when the portal says it was written by the person its key names.
import { ANSWER_MOST, idIn, isForMe, isPerson, plain, type Answer, type RoomEntry } from "./teamHandoff";

export interface NewMessage { text: string; /** Who it is meant for, as a name; "" for everyone. */ to: string; /** That person's id at the portal, when they were picked from the people there. */ toId?: string }
export interface TeamMessage extends NewMessage {
  key: string; by: string; mine: boolean; at: number;
  /** It was meant for me. */
  forMe: boolean;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
  answers: Answer[];
}

export const MESSAGE_MOST = 2000;
export const TO_MOST = 80;
/** The most one entry may take in the room, in bytes: every character of the longest message at its widest. */
export const MESSAGE_ENTRY_MOST = 10 * 1024;
/** How many of one person's messages stay. Sending one more lets that person's oldest go. */
export const MESSAGES_KEEP = 20;
/** A message is news for this long. Somebody who joins, or was away for long, is not asked to listen to all there ever was. */
export const NEWS_MS = 7 * 86_400_000;

// t~<writer>~<message>            the message
// r~<writer>~<message>~<who>      one person's answer to it
const ID = /^[A-Za-z0-9_-]{1,40}$/;
export const messageKey = (me: string, id: string) => `t~${me}~${id}`;
export const replyKey = (message: string, me: string) => `r~${message.slice(2)}~${me}`;
export const isMessageKey = (key: string) => key.startsWith("t~");
export function parseMessageKey(key: string): { kind: "t" | "r"; message: string; writer: string } | null {
  const [kind, author = "", id = "", who = "", ...rest] = key.split("~"), n = key.split("~").length;
  if (rest.length || !isPerson(author) || !ID.test(id)) return null;
  if (kind === "t" && n === 3) return { kind, message: key, writer: author };
  return kind === "r" && n === 4 && isPerson(who) ? { kind, message: messageKey(author, id), writer: who } : null;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Why a room entry is refused, or null when it is one of ours. Run on what comes in and on what goes out. */
export function messageEntryProblem(id: string, v: unknown): string | null {
  const k = parseMessageKey(id);
  if (!k || !isRec(v) || v.v !== 1) return "not a message to the team";
  return plain(v.text, k.kind === "t" ? MESSAGE_MOST : ANSWER_MOST) ? null : "no words";
}

/** The messages in a room, newest first, each with its answers. `now` stands in for the time of what still waits here. */
export function readTeamMessages(entries: readonly RoomEntry[], me: { id: string; name: string }, now: number): TeamMessage[] {
  const good = entries.flatMap((e) => {
    const k = parseMessageKey(e.id), v = e.value;
    if (!k || k.writer !== e.by || !isRec(v) || v.v !== 1) return [];
    const text = plain(v.text, k.kind === "t" ? MESSAGE_MOST : ANSWER_MOST);
    return text ? [{ k, e, v, text }] : [];
  });
  const by = (e: RoomEntry, v: Record<string, unknown>) => (e.by === me.id ? "You" : plain(v.by, 80) || "A teammate");
  const at = (e: RoomEntry) => (e.pending || !(e.at > 0) ? now : e.at);
  const answers = new Map<string, Answer[]>();
  for (const { k, e, v, text } of good) {
    if (k.kind !== "r") continue;
    answers.set(k.message, [...(answers.get(k.message) ?? []), { key: e.id, by: by(e, v), mine: e.by === me.id, text, at: at(e), waiting: !!e.pending }]);
  }
  return good.filter(({ k }) => k.kind === "t").map(({ e, v, text }): TeamMessage => {
    const to = plain(v.to, TO_MOST), toId = to && idIn(v.toId), mine = e.by === me.id;
    return {
      key: e.id, by: by(e, v), mine, at: at(e), text, to, ...(toId ? { toId } : {}), forMe: !mine && isForMe(to, toId, me), waiting: !!e.pending,
      answers: (answers.get(e.id) ?? []).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key)),
    };
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting) || b.at - a.at || a.key.localeCompare(b.key));
}

/** A message with everything that hangs under it. */
export const withAnswers = (ids: readonly string[], message: string): string[] => ids.filter((id) => parseMessageKey(id)?.message === message);

/** What this person's own device clears when they send: their messages past the newest `MESSAGES_KEEP`, and answers of theirs to a message that is gone. */
export function oldMessages(entries: readonly RoomEntry[], me: string, keep = MESSAGES_KEEP): string[] {
  const ids = entries.map((e) => e.id), there = new Set(ids), own = entries.filter((e) => e.by === me).map((e) => ({ e, k: parseMessageKey(e.id) }));
  const old = own.filter(({ k }) => k?.kind === "t" && k.writer === me).sort((a, b) => Number(!!b.e.pending) - Number(!!a.e.pending) || b.e.seq - a.e.seq).slice(keep);
  const orphans = own.filter(({ k }) => k?.kind === "r" && !there.has(k.message)).map(({ e }) => e.id);
  return [...new Set([...old.flatMap(({ e }) => withAnswers(ids, e.id)), ...orphans])];
}

/** The message in a few words: its name for Mini, which everyone there may read as they may read the message. */
export function shortOf(text: string, most = 80): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, ""), space = cut.lastIndexOf(" ");
  return `${(space > most / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Said before a message is read aloud, so that a person who is not looking knows whose it is. */
export const leadOf = (m: Pick<TeamMessage, "by" | "mine" | "to" | "forMe">): string => (m.mine ? "" : `From ${m.by}${m.forMe ? ", for you" : m.to ? `, for ${m.to}` : ""}. `);
