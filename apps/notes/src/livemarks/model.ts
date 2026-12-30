// "Text that looks like what it means" (labs, `labsLiveMarks`): what each line of a note is, and which of its letters are words
// and which are marks. Blocks are read as the preview reads them (markdown.tsx) and marks inside a line by the same grammar
// (inline.ts), one line at a time with what the lines above leave open, so a change is read again only where it matters.
// No view and no host. The letters of what comes out are always exactly the letters of the line.
import { TASK_LINE, safeUrl } from "../core";
import { INLINE_RE, trimBareLinkTail } from "../inline";

/** What a piece is: `m` a mark that steps back, `b` bold, `i` emphasis, `s` struck, `c` code, `a` a link's words, `w` a note's name, `t` a tag, `n` a list's bullet or number, `box` and `tick` a to-do's box, `at` an address behind words, `ime` words still being composed. */
/** Each is the class of its piece. A tag is "tag" and not "t": the kit has a rule about `.t` that looks into menus with :has(), and a
 *  browser then read every tag of a long note again at each key. */
export type Kind = "m" | "b" | "i" | "s" | "c" | "a" | "w" | "tag" | "n" | "box" | "tick" | "at" | "ime";
export interface Part { k: Kind; kids: Piece[]; /** `w`: the note it names. */ to?: string }
export type Piece = string | Part;

/** What the lines above leave open for the next one. */
export interface Open {
  /** The marks that opened a code block. */
  fence?: string;
  /** In a table: its rule comes next, or its rows. */
  table?: "rule" | "rows";
  /** Nothing but empty lines and pictures so far: the next line with words is the note's title. */
  top?: true;
  /** In a quote: the same, for what is quoted. */
  quote?: Open;
}
export interface Line { /** Classes for the whole line, "" for plain words. */ look: string; pieces: Piece[]; next: Open }

export const START: Open = { top: true };
/** A line longer than this is drawn without marks inside it: reading them would be felt while typing. */
const MOST = 8000;
const TITLE_MAX = 80;

const FENCE = /^(\s*(?:`{3,}|~{3,}))(.*)$/;
const HEADING = /^(\s{0,3}(#{1,6})\s+)(.*?)(\s*#*\s*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^(\s{0,3}>\s?)(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const PIPE = /(?<!\\)\|/;
const PICTURES = /^\s*(?:!\[[^\]\n]*\]\([^)\s]+\)\s*)+$/;
const TAG_TRAIL = /[/-]+$/;

const mark = (text: string): Part => ({ k: "m", kids: [text] });
const part = (k: Kind, ...kids: Piece[]): Part => ({ k, kids });
/** Empty text is no piece. */
const some = (pieces: Piece[]): Piece[] => pieces.filter((p) => (typeof p === "string" ? p !== "" : p.kids.some((k) => k !== "")));

/** The words and marks inside one line. */
export function inlinePieces(text: string): Piece[] {
  if (text.length > MOST) return [text];
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const all = m[0], from = m.index ?? 0;
    out.push(text.slice(at, from));
    at = from + all.length;
    const pair = (k: Kind, inner: string, width: number) => out.push(mark(all.slice(0, width)), part(k, ...inlinePieces(inner)), mark(all.slice(-width)));
    if (m[1] !== undefined) out.push(part("c", mark(m[1]), m[2] ?? "", mark(m[1])));
    else if (m[3] !== undefined) {
      const shown = m[4] ?? m[3];
      out.push(mark(all.slice(0, all.length - 2 - shown.length)), { k: "w", kids: [shown], to: m[3].trim() }, mark("]]"));
    } else if (m[5] !== undefined) {
      const open = all.startsWith("!") ? "![" : "[", url = m[6] ?? "", goes = safeUrl(url) !== null || open === "![";
      if (!m[5]) out.push(mark(`${open}](`), goes ? part("a", url) : url, mark(")"));
      else out.push(mark(open), ...(goes ? [part("a", ...inlinePieces(m[5]))] : inlinePieces(m[5])), mark("]("), part("at", url), mark(")"));
    } else if (m[7] !== undefined) pair("b", m[7], 2);
    else if (m[8] !== undefined) pair("s", m[8], 2);
    else if (m[9] !== undefined) pair("i", m[9], 1);
    else if (m[10] !== undefined) {
      const url = trimBareLinkTail(m[10]);
      out.push(safeUrl(url) ? part("a", url) : url, m[10].slice(url.length));
    } else if (m[12] !== undefined) {
      const tag = m[12].replace(TAG_TRAIL, "");
      out.push(m[11] ?? "", part("tag", `#${tag}`), m[12].slice(tag.length));
    } else if (m[13] !== undefined) pair("b", m[13], 2);
    else if (m[14] !== undefined) pair("i", m[14], 1);
    else if (m[16] !== undefined) out.push(part("c", mark("$"), m[16], mark("$")));
  }
  out.push(text.slice(at));
  return some(out);
}

const cellCount = (row: string): number => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(PIPE).length;
const tableStarts = (text: string, next: string | undefined): boolean =>
  !!next && text.includes("|") && next.includes("-") && TABLE_RULE.test(next) && cellCount(next) === cellCount(text);

/** A table's row: each cell on its own, as the preview reads it, and the lines between them. */
function rowPieces(text: string): Piece[] {
  return some(text.split(PIPE).flatMap((cell, i) => (i ? [mark("|"), ...inlinePieces(cell)] : inlinePieces(cell))));
}

/** A ticked to-do's words struck through, without the space at their ends, its marks and its tags. */
function struck(pieces: Piece[]): Piece[] {
  return some(pieces.flatMap((p): Piece[] => {
    if (typeof p !== "string") return p.k === "tag" || p.k === "m" || p.k === "at" ? [p] : [part("s", p)];
    const words = p.trim(), at = p.indexOf(words);
    return words ? [p.slice(0, at), part("s", words), p.slice(at + words.length)] : [p];
  }));
}

/** One line, after `open`. `next` is the line under it: a table's first row is only known by the rule below. */
export function readLine(text: string, next: string | undefined, open: Open): Line {
  const rest: Open = open.top && !text.trim() ? { top: true } : {};
  const plain = (look: string, pieces: Piece[], after: Open = {}): Line => ({ look, pieces: some(pieces), next: after });
  const f = FENCE.exec(text);
  if (open.fence) {
    const was = open.fence, now = f?.[1]?.trimStart() ?? "";
    if (now && now[0] === was[0] && now.length >= was.length && !f?.[2]?.trim()) return plain("code last", [mark(text)]);
    return plain("code", [text], { fence: was });
  }
  if (open.table === "rule") return plain("rule", [mark(text)], { table: "rows" });
  if (open.table === "rows" && text.trim() && text.includes("|")) return plain("", rowPieces(text), { table: "rows" });
  if (f) return plain("code first", [mark(f[1] ?? ""), part("at", f[2] ?? "")], { fence: f[1]?.trimStart() });
  const h = HEADING.exec(text);
  if (h) return plain(`h${h[2]?.length ?? 1}`, [mark(h[1] ?? ""), ...inlinePieces(h[3] ?? ""), mark(h[4] ?? "")]);
  if (RULE.test(text)) return plain("rule", [mark(text)]);
  const q = QUOTE.exec(text);
  // The first line of a box (rich/box.ts): what it is steps back, its title comes forward.
  const box = q && !open.quote && /^(\[![^\]\n]{1,32}\][+-]?\s*)(.*)$/.exec(q[2] ?? "");
  if (q && box) return plain("quote", [mark(`${q[1] ?? ""}${box[1] ?? ""}`), part("b", ...inlinePieces(box[2] ?? ""))], next !== undefined && QUOTE.test(next) ? { quote: {} } : {});
  if (q) {
    const under = next === undefined ? undefined : QUOTE.exec(next)?.[2];
    const inner = readLine(q[2] ?? "", under, open.quote ?? {});
    return plain(`quote ${inner.look}`.trim(), [mark(q[1] ?? ""), ...inner.pieces], under === undefined ? {} : { quote: inner.next });
  }
  if (tableStarts(text, next)) return plain("head", rowPieces(text), { table: "rule" });
  const item = ITEM.exec(text);
  if (item) {
    const task = TASK_LINE.exec(text);
    if (task) {
      const box = `[${task[2]}]`, at = text.indexOf(box, (item[1]?.length ?? 0) + (item[2]?.length ?? 0));
      const words = inlinePieces(text.slice(at + 3)), done = task[2] !== " ";
      return plain(done ? "done" : "", [part("n", text.slice(0, at)), part(done ? "tick" : "box", box), ...(done ? struck(words) : words)]);
    }
    return plain("", [part("n", `${item[1]}${item[2]}${item[3]}`), ...inlinePieces(item[4] ?? "")]);
  }
  if (open.top && PICTURES.test(text)) return plain("", inlinePieces(text), { top: true });
  if (open.top && text.trim() && text.trim().length <= TITLE_MAX) return plain("h1", inlinePieces(text));
  return plain("", inlinePieces(text), rest);
}

/** The same thing left open. */
export const sameOpen = (a: Open | undefined, b: Open | undefined): boolean =>
  a === b || (!!a && !!b && a.fence === b.fence && a.table === b.table && a.top === b.top && sameOpen(a.quote, b.quote));

export const lettersOf = (pieces: readonly Piece[]): string => pieces.map((p) => (typeof p === "string" ? p : lettersOf(p.kids))).join("");

/** The letters from `from` to `to` put in a piece of their own, through whatever they stand in. */
export function markRange(pieces: readonly Piece[], from: number, to: number, k: Kind): Piece[] {
  let at = 0;
  return some(pieces.flatMap((p): Piece[] => {
    const start = at, len = typeof p === "string" ? p.length : lettersOf(p.kids).length;
    at += len;
    const a = Math.max(0, Math.min(len, from - start)), b = Math.max(a, Math.min(len, to - start));
    if (a === b) return [p];
    if (typeof p !== "string") return [{ ...p, kids: markRange(p.kids, a, b, k) }];
    return [p.slice(0, a), part(k, p.slice(a, b)), p.slice(b)];
  }));
}

/** Which lines differ: `from` the first that does, `was` and `now` the ends of what differs in the old and the new lines. */
export function changedLines(old: readonly string[], lines: readonly string[]): { from: number; was: number; now: number } {
  const most = Math.min(old.length, lines.length);
  let from = 0;
  while (from < most && old[from] === lines[from]) from++;
  let tail = 0;
  while (tail < most - from && old[old.length - 1 - tail] === lines[lines.length - 1 - tail]) tail++;
  return { from, was: old.length - tail, now: lines.length - tail };
}
