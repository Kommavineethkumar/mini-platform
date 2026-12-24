// Where a reader is in a conversation: the line where new messages start, the day over each day's first message, and what
// came in below while they read further up. Pure, so the rules are tested without a screen.
import type { Address, ChatMessage } from "@mini/types";
import { dayWords } from "./adminWords";

/** The line over a message: the day it starts, and whether the new ones start there. */
export interface Over { day?: string; fresh?: true }

const dayOf = (at: number): string => { const d = new Date(at); return Number.isFinite(d.getTime()) ? d.toDateString() : ""; };

/** What this person has not read of the messages shown: not their own, not one still being sent. */
const unread = (m: ChatMessage, me: Address, from: number): boolean => !m.pending && m.seq > from && m.from !== me;

/**
 * The first message that was new when the conversation was opened (`from`: how far they had read). `null` when there is
 * none, when they never read it (all of it is new then, and a line at the very top says nothing), or when it is further
 * back than what is loaded (`more`): the line would then stand over the wrong message.
 */
export function firstNew(items: readonly ChatMessage[], me: Address, from: number, more: boolean): ChatMessage | null {
  if (from <= 0) return null;
  const i = items.findIndex((m) => unread(m, me, from));
  return i < 0 || (i === 0 && more) ? null : items[i] ?? null;
}

/** New messages start further back than what is loaded. */
export const newIsFurtherBack = (items: readonly ChatMessage[], me: Address, from: number, more: boolean): boolean => {
  const first = items[0];
  return more && from > 0 && !!first && unread(first, me, from);
};

/** The lines over the messages, by place. The first message says its day only when that is not today: a conversation of today needs no heading. */
export function linesOver(items: readonly ChatMessage[], fresh: ChatMessage | null, now = Date.now()): Map<number, Over> {
  const over = new Map<number, Over>();
  let last = dayOf(now);
  items.forEach((m, i) => {
    const day = dayOf(m.at), line: Over = {};
    if (day && day !== last) { line.day = dayWords(m.at, now); last = day; }
    if (m === fresh) line.fresh = true;
    if (line.day || line.fresh) over.set(i, line);
  });
  return over;
}

/** How many came in from others after `seq`, the newest there was when the reader left the end. */
export const cameSince = (items: readonly ChatMessage[], me: Address, seq: number): number =>
  items.reduce((n, m) => n + (unread(m, me, seq) ? 1 : 0), 0);

export const belowWords = (n: number): string => (n === 0 ? "Newest" : n === 1 ? "1 new message" : `${n} new messages`);
