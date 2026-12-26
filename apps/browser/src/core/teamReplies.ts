// Replies to a passage a teammate points out on a page of the team reading list: a question about those words gets its answer beside
// them, and whoever opens the page later finds both. The pure part: what is believed of what comes in, which replies belong to which
// passage, and which of them are for a person. The changes are in ../teamReplies.ts, the dialog in ui/TeamReplyDialog.tsx.
//
// It lives in the reading list's room (core/teamPages.ts), one entry for each reply (`y:<page>:<passage>:<id>`), so two people who
// reply at once never undo each other. A reply goes to the whole team, as the passage did; who has read one is told to nobody.
import type { CollabEntry } from "@mini/types";
import { plainLine } from "./readLater";
import { isObj, isPerson, isText, isTime, type Person } from "./teamPages";
import { goneLong, type GoneAt, type TeamPassageRow, type TeamPassages } from "./teamPassages";

/** On all passages together, and on one of them. */
export const TEAM_REPLIES_MAX = 400;
export const PASSAGE_REPLIES_MAX = 20;
export const REPLY_MAX = 400;

export interface TeamReply { v: 1; reply: string; at: number; by: Person }
export interface TeamReplyRow extends TeamReply { id: string; mine: boolean; pending: boolean }
/** By the passage's entry id, the first to arrive first. */
export type TeamReplies = Readonly<Record<string, readonly TeamReplyRow[]>>;

const REPLY_ID = /^y:([A-Za-z0-9_-]{4,64}):([A-Za-z0-9_-]{4,64}):[A-Za-z0-9_-]{4,64}$/;
/** `passage` is the passage's own entry id, `q:<page>:<passage>`. */
export const replyEntryId = (passage: string, id: string) => `y:${passage.slice(2)}:${id}`;
/** The entry id of the passage a reply is to, or undefined for any other entry. */
export const passageOfReply = (entry: string): string | undefined => { const m = REPLY_ID.exec(entry); return m ? `q:${m[1]}:${m[2]}` : undefined; };

export const cleanReply = (s: string): string => plainLine(s).slice(0, REPLY_MAX).replace(/[\ud800-\udbff]$/, "").trim();
const isReply = (v: unknown): v is TeamReply => isObj(v) && v.v === 1 && isText(v.reply, REPLY_MAX) && v.reply !== "" && cleanReply(v.reply) === v.reply && isTime(v.at) && isPerson(v.by);

/** What is wrong with a reply, null when nothing is, or undefined when the id is not one of theirs. */
export function teamReplyProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("y:")) return undefined;
  return REPLY_ID.test(id) && isReply(value) ? null : "That is not a reply to a passage on the reading list.";
}

/**
 * The replies to each passage that is shown, as they reached the team: one written offline comes after what the others said meanwhile.
 * Only what the Portal says its writer wrote as themselves.
 */
export function teamReplyRows(entries: readonly CollabEntry<unknown>[], passages: TeamPassages, me: string | undefined): TeamReplies {
  const shown = new Set(Object.values(passages).flatMap((list) => list.map((p) => p.id))), out: Record<string, TeamReplyRow[]> = {};
  const said = entries.flatMap((e) => {
    const to = passageOfReply(e.id);
    return to && shown.has(to) && isReply(e.value) && e.value.by.id === e.by ? [{ to, seq: e.seq, row: { ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending } }] : [];
  }).sort((a, b) => a.seq - b.seq || a.row.at - b.row.at || (a.row.id < b.row.id ? -1 : 1));
  for (const { to, row } of said) {
    const held = out[to];
    if (!held) out[to] = [row]; else if (held.length < PASSAGE_REPLIES_MAX) held.push(row);
  }
  return out;
}

/** The replies that are for the person: from somebody else, to what they pointed out, or after they replied to it themselves. */
export function repliesToMe(passage: TeamPassageRow, list: readonly TeamReplyRow[] = []): readonly TeamReplyRow[] {
  const from = passage.mine ? 0 : list.findIndex((r) => r.mine);
  return from < 0 ? [] : list.slice(from).filter((r) => !r.mine);
}

/** My replies to passages that were taken off long enough ago that nobody is about to put them back. */
export const spentReplies = (entries: readonly CollabEntry<unknown>[], me: string, now: number, goneAt?: GoneAt): string[] => {
  const passages = new Set(entries.filter((e) => e.id.startsWith("q:")).map((e) => e.id));
  return entries.filter((e) => { const to = passageOfReply(e.id); return !!to && !passages.has(to) && e.by === me && isReply(e.value) && goneLong(to, e.value.at, now, goneAt); }).map((e) => e.id);
};
