// What another app hands over with "Count down to a day" (`share.text`, docs/CONTRACT.md § 3.8): an exam date in a PDF, an event, a line of
// a note. The first day still to come that its words name goes into the form with what the words say of it. They are a stranger's text:
// cut to size, and nothing is added until the person presses Add. Pure.
import { fullDate, timeText } from "./days";
import { readLine } from "./read";

const TEXT_MAX = 20_000, PIECE_MAX = 400, PIECES = 80, NAME_ROOM = 80;
/** "When: Fri, Mar 12" says something about the event, and does not name it. */
const LABEL = /^(?:when|dates?|day|times?|starts?|due|deadline)$/i;
const one = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max).replace(/\s+/g, " ").trim() : "");
/** Without the marks that a note or a quote puts before a line, or round a part of it. */
const bare = (line: string): string => line.replace(/^\s*(?:(?:#{1,6}|>|[-*+•]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, "$2").trim();
/** Cut after a whole word. */
const short = (s: string): string => (s.length <= NAME_ROOM ? s : s.slice(0, NAME_ROOM + 1).replace(/\s+\S*$/, "").slice(0, NAME_ROOM));

/** The line for the form, or null when this is no hand-off of words. */
export function sentLine(params: unknown, today: string): string | null {
  const { intent, data } = (params ?? {}) as { intent?: unknown; data?: { text?: unknown; title?: unknown } | null };
  if (intent !== "share.text" || typeof data?.text !== "string") return null;
  const title = one(data.title, NAME_ROOM * 4);
  // "[Course guide, p. 3]" under a quote says where it is from.
  const lines = data.text.slice(0, TEXT_MAX).split("\n").map(bare).filter((l) => l && !/^\[[^\]]*\]$/.test(l));
  // A full stop ends a sentence only before a capital: "12 a.m." and "14. März" go on.
  const pieces = lines.flatMap((l) => l.split(/(?<=[.!?])\s+(?=\p{Lu})/u)).slice(0, PIECES).map((p) => p.slice(0, PIECE_MAX));
  for (const piece of [...pieces, title]) {
    const read = readLine(piece.replace(/[.!?]+$/, ""), today);
    if (!read?.date || read.up || (read.date < today && !read.yearly)) continue;
    const name = short(/\p{L}/u.test(read.name) && !(title && LABEL.test(read.name)) ? read.name : title || (pieces.find((p) => p !== piece) ?? ""));
    // Words picked from the middle of a sentence begin in lower case, and a name does not.
    return `${name.replace(/^\p{Ll}(?=\p{Ll}|\s)/u, (c) => c.toUpperCase())} ${fullDate(read.date)}${read.time ? ` ${timeText(read.time)}` : ""}${read.yearly ? " every year" : ""}`.trim();
  }
  return short(title || pieces[0] || "");
}
