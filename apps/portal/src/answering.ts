// An answer to one message: the line that stands for the message it answers, above the answer and above the box it is written in. Pure.
import type { ChatMessage, Message } from "@mini/types";
import { itemsWords, previewText, splitItems, whoText, type Names } from "@mini/sdk/conversations";
import { asRead } from "./sendTo";

/** Enough to know which message it was; the line is cut to the width it has. */
const QUOTE_CHARS = 160;

export interface Quote { who: string; words: string }

/** One line for a message: who wrote it, and what it says. A task or project in it is said in words. */
export function quoteOf(m: Message, names: Names, me: string): Quote {
  const { text, items } = splitItems(m.body);
  return { who: whoText(m.from, names, me), words: previewText(items.length ? text || itemsWords(items) : asRead(m).body, names, QUOTE_CHARS) };
}

/** The message `m` answers: itself when it is held here, `null` when it is earlier than what is held, nothing when `m` answers none. */
export function answered(m: ChatMessage, items: readonly ChatMessage[]): Message | null | undefined {
  if (!m.replyTo || m.notice) return undefined;
  return items.find((x): x is Message => !x.pending && x.id === m.replyTo) ?? null;
}

/** Whether a person may answer this message: one that someone wrote and the portal holds. */
export const canAnswer = (m: ChatMessage): m is Message => !m.pending && !m.notice && !m.removed;
