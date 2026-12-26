// Words from another tool's file, made fit for a task: no control characters, the board's own lengths, and web addresses only
// when they are http or https. The words are shown as text and never run. Pure.
import { LIST_NOTES_MAX, LIST_TITLE_MAX } from "./listTasks";

export const TITLE_MAX = LIST_TITLE_MAX;
export const NOTES_MAX = LIST_NOTES_MAX;
/** What an organisation's board takes. A personal board keeps to the same, so a task looks the same on both. */
export const LABELS_MAX = 8;
export const LABEL_MAX = 24;

// Control characters, and the marks that turn the direction of the text after them, so a title cannot pass for another one.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** A text with lines, as written. */
export const lines = (text: string): string => text.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(HIDDEN, "");
/** A text on one line. */
export const oneLine = (text: string): string => lines(text).replace(/\s+/g, " ").trim();
/** The start of a text, never ending in half a character. */
export const cutTo = (text: string, n: number): string => (text.length > n ? text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") : text);

/** An address that can be opened, or null. Anything but http and https ("javascript:", "file:") is no address here. By its letters alone: the worker has no URL. */
export function webAddress(text: string): string | null {
  const s = text.trim();
  return /^https?:\/\/[^\s<>"\\/?#@]+(:\d+)?([/?#][^\s<>"\\]*)?$/i.test(s) && s.length <= 2000 && !/\p{Cc}/u.test(s) ? s : null;
}

const ENTITIES: ReadonlyMap<string, string> = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["#39", "'"], ["nbsp", " "]]);
/** The words of a small piece of HTML, for tools that keep notes as HTML. */
export const plainOfHtml = (html: string): string => html
  .replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/gi, "").replace(/<(br|\/p|\/div|\/li)\b[^<>]*>/gi, "\n").replace(/<[^<>]*>/g, "")
  .replace(/&(#39|[a-z]{2,4});/gi, (whole, name: string) => ENTITIES.get(name.toLowerCase()) ?? whole).trim();

/** Labels as the board takes them: one line, not too long, each once. `over` counts what was cut or left out. */
export function fitLabels(raw: readonly string[]): { labels: string[]; over: number } {
  const labels: string[] = [], seen = new Set<string>();
  let over = 0;
  for (const words of raw) {
    // Labels are typed with commas between them, so a comma inside one would make it two.
    const whole = oneLine(words).replace(/\s*,\s*/g, " ").trim();
    if (!whole || seen.has(whole.toLowerCase())) continue;
    seen.add(whole.toLowerCase());
    if (labels.length >= LABELS_MAX) { over++; continue; }
    const cut = cutTo(whole, LABEL_MAX).trim();
    if (cut !== whole) over++;
    if (!labels.some((l) => l.toLowerCase() === cut.toLowerCase())) labels.push(cut);
  }
  return { labels, over };
}

/** A short mark of a text: the same text always has the same one. */
export function markOf(text: string): string {
  const hash = (seed: number): string => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36);
  };
  return `${hash(0x811c9dc5)}${hash(0x2f0b4a17)}`;
}

export const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const tasksWord = (n: number): string => count(n, "task", "tasks");
/** "a", "a and b", "a, b and c". */
export const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] ?? ""}`;

/** "Estimate, Sprint and 3 more". */
export const columnWords = (names: readonly string[]): string => (names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : listed(names));
