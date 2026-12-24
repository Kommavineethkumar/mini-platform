// The words a search was made for, marked where they stand in a result, so the person sees why the chat is in the list.
import type { ComponentChildren } from "preact";
import { searchWords } from "../core/store";

/** `text` with each word of `query` in a `mark`, whatever its case. The text itself is unchanged. */
export function foundWords(text: string, query: string): ComponentChildren {
  // The longest first, so "plan plans" marks the whole of "plans".
  const words = searchWords(query).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return text;
  // Split on a captured group: every second part is a match.
  return text.split(new RegExp(`(${words.join("|")})`, "gi")).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
