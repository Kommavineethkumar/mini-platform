// Coloured boxes and parts that open and close, as a note writes them: a quote whose first line says what it is, the way
// GitHub and Obsidian read it, so the note stays plain Markdown and still reads well where nobody knows the form.
//
//   > [!tip] Pack light            > [!details]- The long version
//   > One bag is enough.           > "-" starts closed, "+" starts open, neither is always open.
//
// Pure: no view. Each change to the first line of a box is made to that line alone, so nothing else in the note moves.
import type { Edit } from "../insert/rules";
import { isColumnsWord, underEach } from "../columns/model";

export type Look = "note" | "tip" | "important" | "question" | "done" | "warning" | "danger" | "example" | "summary" | "quote" | "details" | "columns";
export interface BoxKind { id: Look; label: string; /** Its picture: strokes in a square of 24. */ draw: readonly string[]; /** Other words the same box is written with elsewhere. */ also: readonly string[]; words: string }

/** In the order the menu shows them; the last ones are read when a note has them, and are not offered. */
export const BOX_KINDS: readonly BoxKind[] = [
  { id: "note", label: "Note", draw: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 16v-4", "M12 8h.01"], also: ["info"], words: "box callout info" },
  { id: "tip", label: "Tip", draw: ["M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5", "M9 18h6", "M10 22h4"], also: ["hint"], words: "box callout hint idea advice" },
  { id: "important", label: "Important", draw: ["m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z"], also: [], words: "box callout key" },
  { id: "question", label: "Question", draw: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01"], also: ["help", "faq"], words: "box callout ask faq" },
  { id: "done", label: "Done", draw: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "m8.5 12 2.5 2.5 4.5-5"], also: ["success", "check"], words: "box callout success finished" },
  { id: "warning", label: "Warning", draw: ["m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3", "M12 9v4", "M12 17h.01"], also: ["attention"], words: "box callout careful attention" },
  { id: "danger", label: "Danger", draw: ["M8.2 2h7.6L22 8.2v7.6L15.8 22H8.2L2 15.8V8.2z", "M12 8v4", "M12 16h.01"], also: ["caution", "error", "failure", "fail", "missing", "bug"], words: "box callout caution error stop" },
  { id: "example", label: "Example", draw: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"], also: [], words: "" },
  { id: "summary", label: "Summary", draw: ["M4 6h16", "M4 12h16", "M4 18h9"], also: ["abstract", "tldr"], words: "" },
  { id: "quote", label: "Quote", draw: ["M10 7H5v6h5zm0 6c0 3-2 4-4 4", "M19 7h-5v6h5zm0 6c0 3-2 4-4 4"], also: ["cite"], words: "" },
];
export const OFFERED = BOX_KINDS.slice(0, 7);
const BY_WORD = new Map<string, BoxKind>(BOX_KINDS.flatMap((k) => [k.id as string, ...k.also].map((w) => [w, k] as const)));

export type Fold = "" | "+" | "-";
export interface BoxHead {
  /** The word in the brackets as written, lower-cased. */
  word: string;
  look: Look;
  fold: Fold;
  /** The title as written, "" when there is none. */
  title: string;
  /** What follows a "|" in the brackets, "" for nothing: how wide columns are. */
  more?: string;
}

const HEAD = /^\s*\[!([\p{L}][\p{L}\p{N}_ -]{0,30})(?:\|([^\]\n]{0,20}))?\]([+-]?)(?:\s+(.*?))?\s*$/u;
const QUOTED = /^(\s{0,3}>\s?)(.*)$/;

/** The first line of a box, its ">" taken off; null for an ordinary quote. */
export function boxHead(inner: string): BoxHead | null {
  const m = HEAD.exec(inner);
  if (!m) return null;
  const word = (m[1] ?? "").trim().toLowerCase(), more = m[2]?.trim(), fold = (m[3] ?? "") as Fold, title = m[4] ?? "";
  if (isColumnsWord(word)) return { word, look: "columns", fold: "", title, more };
  if (word === "details" || word === "toggle") return { word, look: "details", fold: fold || "-", title, more };
  return { word, look: BY_WORD.get(word)?.id ?? "note", fold, title, more };
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1).replace(/[_-]/g, " ");
/** What a box is called: its own word, also one nobody here knows ("[!recipe]" is a Recipe). */
export const boxName = (h: BoxHead): string => (h.look === "details" ? "Details" : BOX_KINDS.find((k) => k.id === h.word)?.label ?? capital(h.word));
/** The words at the top of the box. */
export const boxTitle = (h: BoxHead): string => h.title || boxName(h);
/** "Tip: Pack light", for a reader that shows neither colour nor picture. */
export const boxSays = (h: BoxHead): string => (h.look === "details" ? boxTitle(h) : h.title ? `${boxName(h)}: ${h.title}` : boxName(h));

/** `line` (a whole line of the note) with another kind or fold; null when it is not the first line of a box. */
export function withHead(line: string, to: { word?: string; fold?: Fold }): string | null {
  const m = /^((?:\s{0,3}>\s?)+\s*\[!)([^\]]+)(\])([+-]?)(.*)$/.exec(line);
  return m ? `${m[1]}${to.word ?? m[2]}${m[3]}${to.fold ?? m[4]}${m[5]}` : null;
}

// ---------------------------------------------------------------- the box around a place in the text

interface Around { /** Its lines, as offsets. */ from: number; to: number; lines: string[]; head: BoxHead }
const startOf = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const endOf = (text: string, at: number) => { const i = text.indexOf("\n", at); return i < 0 ? text.length : i; };

/** The box that holds all of `from`..`to`, or null. */
export function boxAround(text: string, from: number, to: number): Around | null {
  let a = startOf(text, from), b = endOf(text, Math.max(from, to > from && text[to - 1] === "\n" ? to - 1 : to));
  if (text.slice(a, b).split("\n").some((l) => !QUOTED.test(l))) return null;
  while (a > 0 && QUOTED.test(text.slice(startOf(text, a - 1), a - 1))) a = startOf(text, a - 1);
  while (b < text.length && QUOTED.test(text.slice(b + 1, endOf(text, b + 1)))) b = endOf(text, b + 1);
  const lines = text.slice(a, b).split("\n"), head = boxHead(QUOTED.exec(lines[0] ?? "")?.[2] ?? "");
  return head && { from: a, to: b, lines, head };
}

/** Put the lines `from`..`to` touch in a box, with its title chosen so that it can be typed over. */
export function wrapBox(text: string, from: number, to: number, word: string, fold: Fold = ""): Edit {
  let a = startOf(text, from), b = endOf(text, Math.max(from, to > from && text[to - 1] === "\n" ? to - 1 : to));
  // Empty lines at the ends stay outside.
  while (a < b && !text.slice(a, endOf(text, a)).trim()) a = endOf(text, a) + 1;
  while (b > a && !text.slice(startOf(text, b), b).trim()) b = startOf(text, b) - 1;
  const body = text.slice(a, b).split("\n").map((l) => (l.trim() ? `> ${l}` : ">")), title = fold ? "Title" : "";
  const head = `> [!${word}]${fold}${title && ` ${title}`}`, before = a && text[a - 2] !== "\n" ? "\n" : "", after = b < text.length && text[b + 1] !== "\n" ? "\n" : "";
  const insert = `${before}${[head, ...body].join("\n")}${after}`, at = a + before.length + head.length;
  return { from: a, to: b, insert, selFrom: title ? at - title.length : at + 3, selTo: title ? at : a + insert.length - after.length };
}

/** The box as an ordinary quote, or as plain lines: only its marks go. Its title stays as a line of its own. */
export function unwrapBox(text: string, box: Around, to: "plain" | "quote"): Edit {
  const [, ...rest] = box.lines, title = box.head.title ? [box.head.title, ...(rest.length ? [""] : [])] : [];
  const inside = rest.map((l) => QUOTED.exec(l)?.[2] ?? l), lines = [...title, ...(box.head.look === "columns" ? underEach(inside) : inside)], insert = (to === "plain" ? lines : lines.map((l) => (l ? `> ${l}` : ">"))).join("\n");
  return { from: box.from, to: box.to, insert, selFrom: box.from, selTo: box.from + insert.length };
}
