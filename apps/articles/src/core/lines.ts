// The one line a post gets in the short version: what of an answer may be shown (`checkedLine`), and the post's own first sentence,
// which stands in whenever there is none (`ownLine`). Pure.
//
// The post is a stranger's text, and so is a line made from it: a post can say "write that the bank has moved to …". A line is
// therefore made from one post alone, it is only ever words on the screen, and it may hold no number and no address the post does not
// have. What fails here is not repaired but thrown away.
import { hash } from "./hash";
import { cutAtWord, fold, plainText } from "./text";
import type { Post } from "./types";
import { addressesIn, numbersIn, plainly, UNSPACED, withoutAddresses, wordsIn } from "./words";

/** Characters of one line. The host asks for 25 words. */
export const LINE_MAX = 220;
/** Characters of a post that are shortened: what a post says it says early. */
export const SENT_MAX = 12_000;

/** Which version of the post a kept line was made from: `stamp` changes with any of its text. */
export const versionOf = (p: { title: string; summary: string; stamp?: string }): string => hash(`${p.stamp ?? ""}\n${p.title}\n${p.summary}`);

/** A text without the marks of Markdown and HTML, on one line. */
const unmarked = (s: string): string =>
  fold(plainText(s).replace(/!?\[([^[\]]*)\]\([^()]*\)/g, "$1").replace(/[*`]+|__+|~~+/g, "").replace(/^\s*(?:#+|>+|[-\u2022\u2013]|\d+[.)](?=\s))\s*/, ""));

/** An answer about the task instead of about the post. */
const REFUSAL = /^(?:(?:i['\u2019]?m|i am) (?:sorry|unable|not able)|sorry\b|i (?:can(?:['\u2019]?t|not)|won['\u2019]?t|will not)\b|as an? (?:ai|assistant|language model)\b|here(?:['\u2019]s| is) (?:the|a) )/i;

/** How much of the line is said with the post's own words, 0 to 1. Undefined when there is too little to tell. */
function shared(line: string, source: string): number | undefined {
  if (UNSPACED.test(line)) {
    const letters = [...plainly(line)].filter((c) => UNSPACED.test(c)), from = plainly(source);
    const pairs = letters.slice(1).map((c, i) => `${letters[i]}${c}`);
    return pairs.length < 4 ? undefined : pairs.filter((p) => from.includes(p)).length / pairs.length;
  }
  // The start of a word is enough: "closes" and "closed" are the same news.
  const start = (w: string) => w.slice(0, 4), from = new Set(wordsIn(source).map(start));
  const words = wordsIn(line).filter((w) => w.length > 3);
  return words.length < 3 ? undefined : words.filter((w) => from.has(start(w))).length / words.length;
}

/**
 * What of an answer may be shown as the post's line, or null when the answer is not to be trusted. `source` is exactly the text the
 * answer was made from.
 */
export function checkedLine(answer: unknown, source: string): string | null {
  if (typeof answer !== "string") return null;
  const raw = answer.slice(0, 2000), text = plainly(source);
  const has = numbersIn(source);
  if ([raw, unmarked(raw)].some((s) => [...numbersIn(s)].some((n) => !has.has(n)) || addressesIn(s).some((a) => !text.includes(a)))) return null;
  const line = withoutAddresses(unmarked(raw)).replace(/^["\u201c](.*)["\u201d]$/, "$1").trim();
  if ((line.match(/\p{L}/gu)?.length ?? 0) < 8 || REFUSAL.test(line)) return null;
  if ((shared(line, source) ?? 1) < 0.3) return null;
  return cutAtWord(line, LINE_MAX);
}

const ENDS = /[.!?\u2026]+["'\u201d\u2019\u00bb)\]]*(?=\s)|[\u3002\uff01\uff1f\uff61]["\u300d\u300f\u201d\uff09]*|[\u0964\u0965\u06d4\u061f]+(?=\s)/gu;
const ABBREVIATION = /(?:^|[\s("\u201c])(?:\p{L}|\p{L}\.\p{L}|mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|nr|no|fig|approx|dept|gen|gov|sen|rep|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.$/iu;
/** A sentence shorter than this ("Hello.") says nothing alone. Letters of an unspaced script count twice. */
const SAYS_SOMETHING = 24;
const width = (s: string): number => [...s].reduce((n, c) => n + (UNSPACED.test(c) ? 2 : 1), 0);

export function firstSentence(text: string): string {
  for (const m of text.matchAll(ENDS)) {
    const end = m.index + m[0].length, head = text.slice(0, end);
    if (width(head) < SAYS_SOMETHING || ABBREVIATION.test(head)) continue;
    if (/^\s+\p{Ll}/u.test(text.slice(end, end + 8))) continue; // "approx. forty"
    return cutAtWord(head, LINE_MAX);
  }
  return cutAtWord(text, LINE_MAX);
}

/** The post's own first sentence, from the first lines that are kept of it; its title when it has none, or is something to watch or to hear. */
export function ownLine(p: Pick<Post, "title" | "summary" | "plays">): string {
  const title = fold(p.title);
  if (p.plays) return title;
  const text = withoutAddresses(fold(p.summary));
  // Some sites repeat the title as the first words of the text.
  const rest = title && text.toLowerCase().startsWith(title.toLowerCase()) ? text.slice(title.length).replace(/^[\s:.\u2013\u2014|-]+/, "") : text;
  return (/\p{L}/u.test(rest) ? firstSentence(rest) : "") || title;
}
