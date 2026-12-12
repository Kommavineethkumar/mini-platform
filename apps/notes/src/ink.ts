// Circle it in Notes (the shell's lab `labs.circleit`; CONTRACT § 5 "Ink"): the shell reads a pen stroke over this pane as a
// command on a block of the open note and asks Notes what is there. A block is what the preview draws as one piece: a
// paragraph (lines up to a blank line or the start of another block), one list or task item, a heading, a fenced code
// block, a table, a quote. Only the shell sends these commands, and each one waits for the person's press:
//
//   ink.at {x, y} | {caret: true}   which block is at that point of this frame's viewport (or holds the caret): its id and a
//                                   few words of it, never more than the person can see there. Changes nothing.
//   ink.pick {id, select?}          that block's text; with `select` (the default) it is also selected in the text box.
//   ink.cut {id}                    take that block out of the note, through the same path as typing, with a token
//   ink.uncut {token}               put a cut block back where it was, while the same note is open
//
// This file is the pure part: finding blocks, cutting and putting back. The DOM part (which block is under a point) is inkView.ts.

export const INK_AT = "ink.at";
export const INK_PICK = "ink.pick";
export const INK_CUT = "ink.cut";
export const INK_UNCUT = "ink.uncut";

export type BlockKind = "paragraph" | "item" | "heading" | "code" | "table" | "quote" | "rule";

/** One block of a note: `[start, end)` in the note's text (the end is before the newline that closes it), its first line. */
export interface NoteBlock { start: number; end: number; line: number; lines: number; kind: BlockKind; text: string }

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
function closesFence(line: string, mark: string): boolean {
  const close = line.match(FENCE);
  return !!close?.[1] && close[1][0] === mark[0] && close[1].length >= mark.length && !close[2]?.trim();
}

/** Keep the last line of an unfinished fenced block; only an actual closing fence is markup. */
export function fencedCodeBody(text: string): string {
  const lines = text.split("\n");
  const mark = lines[0]?.match(FENCE)?.[1];
  if (!mark) return text;
  const closed = lines.length > 1 && closesFence(lines[lines.length - 1] as string, mark);
  return lines.slice(1, closed ? -1 : undefined).join("\n");
}

const HEADING = /^\s{0,3}#{1,6}\s+/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const ITEM = /^\s*([-*+]|\d{1,9}[.)])\s+/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const isTableStart = (lines: readonly string[], i: number) => (lines[i] ?? "").includes("|") && TABLE_RULE.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("-");
const startsBlock = (lines: readonly string[], i: number) => { const t = lines[i] ?? ""; return FENCE.test(t) || HEADING.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t) || isTableStart(lines, i); };

/** Every block of `text`, in order. */
export function noteBlocks(text: string): NoteBlock[] {
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  const out: NoteBlock[] = [];
  const add = (from: number, to: number, kind: BlockKind) => {
    const start = starts[from] ?? 0;
    const last = to - 1;
    const end = (starts[last] ?? 0) + (lines[last] ?? "").replace(/\r$/, "").length;
    out.push({ start, end, line: from, lines: to - from, kind, text: text.slice(start, end) });
  };
  let i = 0;
  while (i < lines.length) {
    const t = lines[i] ?? "";
    if (!t.trim()) { i++; continue; }
    const fence = t.match(FENCE);
    if (fence) {
      const mark = fence[1] ?? "```";
      let j = i + 1;
      while (j < lines.length) { if (closesFence(lines[j++] as string, mark)) break; }
      add(i, j, "code"); i = j; continue;
    }
    if (HEADING.test(t)) { add(i, i + 1, "heading"); i++; continue; }
    if (RULE.test(t)) { add(i, i + 1, "rule"); i++; continue; }
    if (QUOTE.test(t)) { let j = i; while (j < lines.length && QUOTE.test(lines[j] ?? "")) j++; add(i, j, "quote"); i = j; continue; }
    if (isTableStart(lines, i)) { let j = i + 2; while (j < lines.length && (lines[j] ?? "").trim() && (lines[j] ?? "").includes("|")) j++; add(i, j, "table"); i = j; continue; }
    if (ITEM.test(t)) { add(i, i + 1, "item"); i++; continue; }
    let j = i + 1;
    while (j < lines.length && (lines[j] ?? "").trim() && !startsBlock(lines, j)) j++;
    add(i, j, "paragraph"); i = j;
  }
  return out;
}

/** The block that holds offset `pos` (or the line `pos` sits on), or null on a blank line. */
export function blockAtOffset(blocks: readonly NoteBlock[], pos: number): NoteBlock | null {
  return blocks.find((b) => pos >= b.start && pos <= b.end) ?? null;
}

/** The block that holds 0-based line `line`. */
export function blockAtLine(blocks: readonly NoteBlock[], line: number): NoteBlock | null {
  return blocks.find((b) => line >= b.line && line < b.line + b.lines) ?? null;
}

/** A short stable hash of a block's text, so an id goes stale when the block changes. */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** The id the shell holds for a block: where it starts and what it says. */
export const blockId = (b: NoteBlock): string => `${b.start}.${b.end}.${hash(b.text)}`;

/**
 * The block `id` names in `text` now: the same place and words, or, when text before it moved, the nearest block with the
 * same words. Null when it is gone or was changed.
 */
export function findBlock(text: string, id: string): NoteBlock | null {
  const m = /^(\d+)\.(\d+)\.([0-9a-z]+)$/.exec(id);
  if (!m) return null;
  const start = Number(m[1]), h = m[3];
  const same = noteBlocks(text).filter((b) => hash(b.text) === h);
  if (!same.length) return null;
  return same.reduce((a, b) => (Math.abs(b.start - start) < Math.abs(a.start - start) ? b : a));
}

/** Control, direction and other hidden characters as spaces, so a label shows what it says. */
function visible(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const hidden = c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2064) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff;
    out += hidden ? " " : ch;
  }
  return out;
}

/** A few words of a block for the prompt: list and heading marks dropped, one line, at most `n` characters. */
export function blockLabel(b: Pick<NoteBlock, "text" | "kind">, n = 48): string {
  const first = b.kind === "code" ? b.text.split("\n").slice(1).join(" ") : b.text;
  const one = visible(first.replace(/^\s*(#{1,6}|>|[-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/gm, "")).replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
}

/** What the prompt calls a block: "this paragraph", "this list item"… */
export const BLOCK_NOUN: Record<BlockKind, string> = { paragraph: "paragraph", item: "list item", heading: "heading", code: "code block", table: "table", quote: "quote", rule: "line" };

/** What a cut took out: the exact text removed and where, so it can go back. */
export interface CutPiece { at: number; removed: string }

/**
 * `text` without block `b` and one line break beside it (the one after it, or before it at the end of the note). A block
 * with an empty line on both sides (or that starts the note) takes the empty line after it too, so a cut paragraph does
 * not leave two empty lines where it was.
 */
export function cutBlock(text: string, b: Pick<NoteBlock, "start" | "end">): { text: string; piece: CutPiece } {
  let from = b.start, to = b.end;
  if (text[to] === "\n") {
    to++;
    const emptyBefore = from === 0 || (text[from - 1] === "\n" && (from === 1 || text[from - 2] === "\n"));
    if (emptyBefore && text[to] === "\n") to++;
  } else if (from > 0 && text[from - 1] === "\n") from--;
  return { text: text.slice(0, from) + text.slice(to), piece: { at: from, removed: text.slice(from, to) } };
}

/** `text` with a cut piece put back. Null when the note is now shorter than where it was. */
export function uncutBlock(text: string, piece: CutPiece): string | null {
  if (piece.at < 0 || piece.at > text.length) return null;
  return text.slice(0, piece.at) + piece.removed + text.slice(piece.at);
}

// ---------------------------------------------------------------- following a block (an arrow's cable, Patch cables)

export const INK_FOLLOW = "ink.follow";
export const INK_FOLLOW_READ = "ink.follow.read";

/**
 * Where `[start, end)` of `before` is in `after`, taking the change between them as one edited stretch (the longest common
 * start and end). Typing at the block's start or end counts as inside it. Null when the block was deleted.
 */
export function followRange(before: string, after: string, start: number, end: number): { start: number; end: number } | null {
  if (before === after) return { start, end };
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before.charCodeAt(p) === after.charCodeAt(p)) p++;
  let tail = 0;
  while (tail < max - p && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  const oldEnd = before.length - tail, newEnd = after.length - tail, delta = newEnd - oldEnd;
  const s = start <= p ? start : start >= oldEnd ? start + delta : p;
  const e = end < p ? end : end >= oldEnd ? end + delta : newEnd;
  return e > s ? { start: s, end: e } : null;
}

/** The block of `text` that a followed range now names: the one holding its start, else the first it overlaps. */
export function blockForRange(text: string, r: { start: number; end: number }): NoteBlock | null {
  const blocks = noteBlocks(text);
  return blockAtOffset(blocks, r.start) ?? blocks.find((b) => b.end > r.start && b.start < r.end) ?? null;
}
