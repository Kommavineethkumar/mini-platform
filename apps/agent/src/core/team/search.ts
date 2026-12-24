// Words inside the chats a team shared. The list holds only names and notes; the messages are in each chat's own copy, so a search
// reads those once and looks through them on this device. Nobody is told what was looked for.
import type { SharedChat, SharedCopy } from "./shared";

/** How many chats one search reads, newest first, and how many at a time. */
export const SEARCHED = 60;
const AT_ONCE = 4;
const BEFORE = 28, AFTER = 90;

const fold = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
/** The words of a search. A single letter fits nearly every message, so it finds nothing yet. */
export const wordsIn = (query: string): string[] => query.trim().length < 2 ? [] : [...new Set(fold(query).split(/\s+/).filter(Boolean))].slice(0, 12);

/** An answer's words without the signs that lay them out, on one line. */
export const flat = (text: string): string => text.replace(/^[ \t]*(?:```|~~~).*$/gm, "").replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => /^[\s:|-]+$/.test(row) ? "" : row.split("|").map((c) => c.trim()).join(", ")).replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1").replace(/\*\*|__|~~|`+/g, "").replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "").replace(/\s+/g, " ").trim();

/** Where the words stand: which message, and its part round the first of them. */
export interface Hit { at: number; before: string; word: string; after: string }

/** The first message that holds every word. */
export function hitIn(copy: SharedCopy, words: readonly string[]): Hit | undefined {
  if (!words.length) return undefined;
  for (const [at, turn] of copy.turns.entries()) {
    const text = flat(turn.text), low = fold(text);
    if (!words.every((w) => low.includes(w))) continue;
    // Folding can change how long a text is. Its places then say nothing about the text on screen, so it is shown from its start.
    const same = low.length === text.length, first = same ? words.map((w) => ({ w, i: low.indexOf(w) })).reduce((a, b) => b.i < a.i || (b.i === a.i && b.w.length > a.w.length) ? b : a) : undefined;
    if (!first) return { at, before: "", word: "", after: cut(text, 0, BEFORE + AFTER) };
    const end = first.i + first.w.length;
    let from = Math.max(0, first.i - BEFORE);
    // Not in the middle of a word, when one begins close by.
    if (from) { const space = text.indexOf(" ", from); if (space >= 0 && space < first.i) from = space + 1; }
    return { at, before: `${from ? "…" : ""}${text.slice(from, first.i).replace(/^[\udc00-\udfff]/, "")}`, word: text.slice(first.i, end), after: cut(text, end, end + AFTER) };
  }
  return undefined;
}
const cut = (text: string, from: number, to: number) => `${text.slice(from, to).replace(/[\ud800-\udbff]$/, "")}${to < text.length ? "…" : ""}`;

/** Read these copies, a few at a time, and say each one as it comes. A copy that can't be read is said too, and never stops the rest. */
export async function readThrough(chats: readonly SharedChat[], read: (chat: SharedChat, signal: AbortSignal) => Promise<SharedCopy>, signal: AbortSignal, came: (chat: SharedChat, copy: SharedCopy | undefined) => void): Promise<void> {
  const queue = [...chats];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
    for (let chat = queue.shift(); chat && !signal.aborted; chat = queue.shift()) {
      const copy = await read(chat, signal).catch(() => undefined);
      if (!signal.aborted) came(chat, copy);
    }
  }));
}
