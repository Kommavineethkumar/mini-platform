// Unread messages where a person looks first: the count on Messages in the nav, and one row in Needs you for each direct message
// conversation with something unread. Pure; waiting.tsx reads and follows the list, CollaborationInbox draws the rows.
//
// Channels are left out: a mention there already has a row of its own. Only the person's own address counts, never a bot's.
import { others, unreadOf, readSeqOf } from "@mini/sdk/conversations";
import type { Address, Conversation } from "@mini/types";

type Listed = Pick<Conversation, "id" | "kind" | "members" | "mine" | "head" | "lastAt">;
/** What was read here a moment ago, by conversation: a list that was already on its way must not bring it back as unread. */
export type Reads = ReadonlyMap<string, number>;

/** A direct message conversation with something unread. */
export interface Talk { id: string; with: Address; count: number; head: number; at: number }
/** The same with what the row says: who it is with and the newest line, once they are known. */
export interface TalkRow extends Talk { name: string; line?: string | undefined }

const unread = (c: Listed, me: Address, reads: Reads): number =>
  !c.mine.some(x => x.address === me) ? 0
    : (reads.get(c.id) ?? 0) > readSeqOf(c, me) ? Math.max(0, c.head - (reads.get(c.id) ?? 0)) : unreadOf(c, me);

/** Unread messages written to this person: direct messages and mail. */
export const unreadCount = (list: readonly Listed[], me: Address, reads: Reads): number =>
  list.reduce((n, c) => n + (c.kind === "channel" ? 0 : unread(c, me, reads)), 0);

/** The direct message conversations with something unread, newest first. */
export const unreadTalks = (list: readonly Listed[], me: Address, reads: Reads): Talk[] =>
  list.flatMap(c => {
    const count = c.kind === "dm" ? unread(c, me, reads) : 0, who = others(c, me)[0];
    return count > 0 && who ? [{ id: c.id, with: who, count, head: c.head, at: c.lastAt }] : [];
  }).sort((a, b) => b.at - a.at);

/** "3 unread from Priya". */
export const talkWords = (t: Pick<TalkRow, "count" | "name">): string => `${t.count} unread from ${t.name}`;

/** What stands in the same conversation as a mention that has its own row: "and 2 more unread". */
export const moreWords = (more: number): string => (more > 0 ? `and ${more} more unread` : "");
