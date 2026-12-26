// "Format the words you choose" (labs): what bold, italic, strikethrough, code and a link make of the chosen words. No view:
// text and selection in, one edit out (one step for Undo), with the words still chosen after it.
//
// The marks are never pasted around a stretch of text. The words are read as the preview reads them (parse.ts), the change is
// made to what is on each word, and the part of the line it touches is written anew. Then it is read again: only an edit that
// shows every word as meant is made, so a bar never leaves loose stars in a note.
import type { Edit } from "../insert/rules";
import { chosen, isTitle, join, rowsIn, trimmed, type Change, type Piece } from "./lines";
import { BOLD, CODE, ITALIC, STRIKE, letters, parse, same, seen, type Leaf, type Letter, type Line } from "./parse";

export type Mark = "bold" | "italic" | "strike" | "code";
const BIT: Record<Mark, number> = { bold: BOLD, italic: ITALIC, strike: STRIKE, code: CODE };
/** Where a link goes: a web or mail address, or a note by its title. */
export type Target = { url: string } | { note: string };

type Todo = { mark: number; on: boolean } | { link: Target };
interface Style { bold: "**" | "__"; italic: "*" | "_" }
/** The marks tried, in order: the preview has no way to read a star inside stars, so underscores stand in where stars cannot. */
const STYLES: readonly Style[] = [{ bold: "**", italic: "*" }, { bold: "**", italic: "_" }, { bold: "__", italic: "*" }, { bold: "__", italic: "_" }];

/** A run in the part being written anew. `gap`: only space, which carries no marks. */
interface Item { kind: "text" | "gap" | "code" | "atom"; bits: number; src: string; sel: boolean; leaf?: Leaf; /** The words, inside `src`. */ words?: Piece }
interface Chunk { s: string; sel: boolean }
interface Made { text: string; want: Letter[]; sel: Piece }

const isSpace = (s: string) => !s.trim();

/** What stands before and after `s` to make it code: a fence longer than any it holds, and a space where a backtick would touch it. */
function codeMarks(s: string): [before: string, after: string] {
  const fence = "`".repeat(Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  return [`${fence}${s.startsWith("`") ? " " : ""}`, `${s.endsWith("`") ? " " : ""}${fence}`];
}

/** The items of `src`, with the space at its ends as items of their own. */
function spaced(src: string, item: Omit<Item, "src">): Item[] {
  const t = src.trim();
  if (!t) return src ? [{ ...item, kind: "gap", bits: 0, src }] : [];
  const lead = src.indexOf(t), gap = (s: string): Item[] => (s ? [{ kind: "gap", bits: 0, src: s, sel: item.sel }] : []);
  return [...gap(src.slice(0, lead)), { ...item, src: t }, ...gap(src.slice(lead + t.length))];
}

/** The runs of `line` between `lo` and `hi`, cut where the chosen words start and end. `cut`: code can be cut too. */
function itemsOf(text: string, line: Line, lo: number, hi: number, a: number, b: number, cut: boolean): Item[] {
  return line.leaves.flatMap((leaf): Item[] => {
    if (leaf.to <= lo || leaf.from >= hi) return [];
    const from = Math.max(lo, leaf.at), to = Math.min(hi, leaf.end), whole = leaf.kind !== "text" && !(cut && leaf.kind === "code");
    if (whole) return [{ kind: "atom", bits: leaf.bits, src: text.slice(leaf.from, leaf.to), sel: a < leaf.to && b > leaf.from, leaf }];
    const cuts = [from, ...[a, b].filter((x) => x > from && x < to), to];
    return cuts.slice(1).flatMap((end, i) => {
      const start = cuts[i] ?? from;
      return spaced(text.slice(start, end), { kind: leaf.kind === "code" ? "code" : "text", bits: leaf.bits, sel: a < end && b > start });
    });
  });
}

/** A link's own words with `mark` taken off all of them. */
function bare(leaf: Leaf, src: string, mark: number, style: Style): string {
  if (!leaf.kids) return src;
  const at = leaf.at - leaf.from, end = leaf.end - leaf.from, label = src.slice(at, end);
  return `${src.slice(0, at)}${build(label, 0, label.length, { mark, on: false }, style)?.text ?? label}${src.slice(end)}`;
}

/** The items with the change made to the chosen ones, or null when they cannot take it. */
function changed(items: Item[], todo: Todo, style: Style): Item[] | null {
  const first = items.findIndex((i) => i.sel && i.kind !== "gap");
  let last = first;
  items.forEach((i, n) => { if (i.sel && i.kind !== "gap") last = n; });
  if (first < 0) return null;
  const before = items.slice(0, first), after = items.slice(last + 1), mine = items.slice(first, last + 1), words = mine.filter((i) => i.kind !== "gap");
  const shared = words.reduce((bits, i) => bits & i.bits, 15);
  if ("link" in todo) {
    // A link in a link is no link: the words of the ones that were there are kept.
    const inner = words.length && mine.flatMap((i): Item[] => {
      if (i.leaf?.kind === "link") {
        const label = i.src.slice(i.leaf.at - i.leaf.from, i.leaf.end - i.leaf.from);
        return itemsOf(label, parse(label), 0, label.length, 0, label.length, false).map((k) => (k.kind === "gap" ? k : { ...k, bits: k.bits | i.bits }));
      }
      return i.leaf?.kind === "note" ? [{ kind: "text", bits: i.bits, src: i.src.slice(i.leaf.at - i.leaf.from, i.leaf.end - i.leaf.from), sel: true }] : [i];
    });
    if (!inner || mine.some((i) => i.leaf?.kind === "picture")) return null;
    const keep = shared & ~CODE;
    let src: string, at: Piece;
    if ("note" in todo.link) {
      const said = inner.map((i) => (i.kind === "atom" && i.leaf ? i.src.slice(i.leaf.at - i.leaf.from, i.leaf.end - i.leaf.from) : i.src)).join(""), title = todo.link.note;
      if (/[[\]|]/.test(said)) return null;
      src = said === title ? `[[${title}]]` : `[[${title}|${said}]]`;
      at = { from: src.length - 2 - said.length, to: src.length - 2 };
    } else {
      const label = write(inner.map((i) => ({ ...i, bits: i.bits & ~keep })), 0, style).map((c) => c.s).join("");
      src = `[${label}](${todo.link.url})`;
      at = { from: 1, to: 1 + label.length };
    }
    // Words with brackets of their own can end the link early.
    if (parse(src).leaves.length !== 1) return null;
    return [...before, { kind: "atom", bits: keep, src, sel: true, words: at }, ...after];
  }
  if (todo.mark === CODE) {
    if (!todo.on) return [...before, ...mine.map((i): Item => (i.kind === "code" ? { ...i, kind: "text", bits: i.bits & ~CODE } : i)), ...after];
    // Code shows its letters as they are, so a link, whose marks would show, cannot go in it.
    if (mine.some((i) => i.leaf && i.leaf.kind !== "url" && i.leaf.kind !== "tag")) return null;
    return [...before, { kind: "code", bits: shared | CODE, src: mine.map((i) => i.src).join(""), sel: true }, ...after];
  }
  const { mark, on } = todo;
  return [...before, ...mine.map((i): Item => (i.kind === "gap" ? i : { ...i, bits: on ? i.bits | mark : i.bits & ~mark, src: i.leaf ? bare(i.leaf, i.src, mark, style) : i.src, words: undefined })), ...after];
}

/** Code beside code is one stretch of code. */
function joined(items: readonly Item[]): Item[] {
  const out: Item[] = [];
  for (const i of items) {
    const was = out[out.length - 1];
    if (was?.kind === "code" && i.kind === "code" && was.bits === i.bits && was.sel === i.sel) out[out.length - 1] = { ...was, src: was.src + i.src };
    else out.push(i);
  }
  return out;
}

/** The items written out: each mark around the longest run that has it, and never touching a space. */
function write(items: readonly Item[], open: number, style: Style): Chunk[] {
  const out: Chunk[] = [];
  for (let i = 0; i < items.length; ) {
    const it = items[i];
    if (!it) break;
    const left = it.bits & ~open & (BOLD | ITALIC | STRIKE);
    if (!left) {
      if (it.kind === "code") {
        const [before, after] = codeMarks(it.src);
        out.push({ s: before, sel: false }, { s: it.src, sel: it.sel }, { s: after, sel: false });
      } else if (it.words) {
        out.push({ s: it.src.slice(0, it.words.from), sel: false }, { s: it.src.slice(it.words.from, it.words.to), sel: true }, { s: it.src.slice(it.words.to), sel: false });
      } else out.push({ s: it.src, sel: it.sel && it.kind !== "gap" });
      i++;
      continue;
    }
    let bit = 0, far = i;
    for (const b of [BOLD, STRIKE, ITALIC]) {
      if (!(left & b)) continue;
      let end = i;
      for (let j = i; j < items.length; j++) { const n = items[j]; if (!n || (n.kind !== "gap" && !(n.bits & b))) break; if (n.kind !== "gap") end = j + 1; }
      if (end > far) { far = end; bit = b; }
    }
    const mark = bit === BOLD ? style.bold : bit === ITALIC ? style.italic : "~~";
    out.push({ s: mark, sel: false }, ...write(items.slice(i, far), open | bit, style), { s: mark, sel: false });
    i = far;
  }
  return out;
}

/** The part of the line to write anew: the words, every pair of marks they touch, and pieces that cannot be cut. */
function reach(text: string, line: Line, a: number, b: number, todo: Todo): Piece {
  let from = a, to = b;
  const code = "mark" in todo && todo.mark === CODE, more = "mark" in todo && todo.on ? todo.mark : 0;
  const whole = [...line.spans.filter((s) => s.top).map((s) => ({ ...s, touch: true })), ...line.leaves.filter((l) => l.kind !== "text").map((l) => ({ from: l.from, to: l.to, bit: l.bits, touch: code && l.kind === "code" }))];
  for (let moved = true; moved; ) {
    moved = false;
    for (const s of whole) {
      if (s.from >= from && s.to <= to) continue;
      const meets = s.touch ? s.from <= to && s.to >= from : s.from < to && s.to > from;
      // Words next to ones that have the mark already join them: "**one** two" is made "**one two**".
      const beside = !!(s.bit & more) && (s.to <= from ? isSpace(text.slice(s.to, from)) : s.from >= to && isSpace(text.slice(to, s.from)));
      if (!meets && !beside) continue;
      from = Math.min(from, s.from); to = Math.max(to, s.to); moved = true;
    }
  }
  return { from, to };
}

function build(text: string, a: number, b: number, todo: Todo, style: Style): Made | null {
  const line = parse(text), mark = "mark" in todo ? todo.mark : 0;
  const link = mark ? line.leaves.find((l) => l.kids && a >= l.at && b <= l.end) : undefined;
  if (link && !(link.bits & mark) && (isSpace(text.slice(link.at, a)) ? !isSpace(text.slice(b, link.end)) : true)) {
    // Some of the words of a link: the marks go inside it.
    const made = build(text.slice(link.at, link.end), a - link.at, b - link.at, todo, style);
    if (!made) return null;
    const goes = `link ${link.target}`;
    return {
      text: text.slice(0, link.at) + made.text + text.slice(link.end),
      want: [...letters(text, line.leaves, 0, link.from), ...made.want.map((l) => ({ ...l, bits: l.bits | link.bits, target: goes })), ...letters(text, line.leaves, link.to)],
      sel: { from: made.sel.from + link.at, to: made.sel.to + link.at },
    };
  }
  // Inside code everything is a letter: no mark means anything there.
  if (!(mark & CODE) && line.leaves.some((l) => l.kind === "code" && a >= l.from && b <= l.to && !(isSpace(text.slice(l.at, a)) && isSpace(text.slice(b, l.end))) && a >= l.at && b <= l.end)) return null;
  const area = reach(text, line, a, b, todo);
  const items = changed(itemsOf(text, line, area.from, area.to, a, b, mark === CODE), todo, style);
  if (!items) return null;
  const all = joined(items), chunks = write(all, 0, style);
  let out = text.slice(0, area.from), selFrom = -1, selTo = -1;
  for (const c of chunks) { if (c.sel && c.s) { if (selFrom < 0) selFrom = out.length; selTo = out.length + c.s.length; } out += c.s; }
  const want = [...letters(text, line.leaves, 0, area.from)];
  for (const i of all) {
    if (i.kind === "atom") { for (const l of letters(i.src, parse(i.src).leaves)) want.push({ ...l, bits: l.bits | i.bits }); }
    else for (const char of i.src) if (char.trim()) want.push({ bits: i.bits, target: "", char });
  }
  // One by one: a long line holds more letters than one call takes.
  for (const l of letters(text, line.leaves, area.to)) want.push(l);
  return { text: out + text.slice(area.to), want, sel: { from: selFrom, to: selTo } };
}

/** The change to one line's words, written in the first way the preview reads right. */
function make(text: string, a: number, b: number, todo: Todo): Made | null {
  const under = parse(text).spans.filter((s) => s.from <= b && s.to >= a && text[s.from] === "_");
  // Marks written with underscores stay so.
  const liked = [...STYLES].sort((x, y) => Number(under.some((s) => s.bit === ITALIC) && y.italic === "_") - Number(under.some((s) => s.bit === ITALIC) && x.italic === "_")
    || Number(under.some((s) => s.bit === BOLD) && y.bold === "__") - Number(under.some((s) => s.bit === BOLD) && x.bold === "__"));
  let fall: Made | null = null;
  for (const style of liked) {
    const made = build(text, a, b, todo, style);
    if (!made) return null;
    if (/^\s*(`{3,}|~{3,})/.test(made.text)) continue;
    if (same(letters(made.text, parse(made.text).leaves), made.want)) return made;
    fall ??= made;
  }
  // Taking code off can bring back marks that were only letters in it. It has to come off all the same.
  return "mark" in todo && !todo.on ? fall : null;
}

/** What is on every one of the words `a`..`b` of a line. */
function bitsOf(text: string, a: number, b: number): number | null {
  let bits: number | null = null;
  const walk = (leaves: readonly Leaf[], more: number) => {
    for (const l of leaves) {
      if (l.kids && b > l.from && a < l.to) { walk(l.kids, more | l.bits); continue; }
      const from = Math.max(a, l.kind === "text" || l.kind === "code" ? l.at : l.from), to = Math.min(b, l.kind === "text" || l.kind === "code" ? l.end : l.to);
      if (to > from && !isSpace(text.slice(from, to))) bits = (bits ?? 15) & (l.bits | more);
    }
  };
  walk(parse(text).leaves, 0);
  return bits;
}

const partsOf = (text: string, from: number, to: number) => {
  const rows = rowsIn(text, from, to);
  const parts = chosen(text, rows, from, to).map(({ piece, words }) => {
    const line = text.slice(piece.from, piece.to), a = words.from - piece.from, b = words.to - piece.from;
    return { piece, line, a, b, bits: bitsOf(line, a, b) };
  }).filter((p): p is typeof p & { bits: number } => p.bits !== null);
  const title = rows.find((r) => r.kind !== "blank"), rest = title && isTitle(text, title) ? parts.filter((p) => p.piece.from > title.to) : parts;
  return { rows, parts: rest.length ? rest : parts };
};
type Part = ReturnType<typeof partsOf>["parts"][number];

function changeAll(text: string, parts: readonly Part[], todo: Todo): Edit | null {
  const changes: Change[] = [];
  let shift = 0, selFrom = -1, selTo = -1;
  for (const p of parts) {
    const made = make(p.line, p.a, p.b, todo);
    const sel = made?.sel ?? { from: p.a, to: p.b }, at = p.piece.from + shift;
    if (selFrom < 0) selFrom = at + sel.from;
    selTo = at + sel.to;
    if (!made) continue;
    changes.push({ from: p.piece.from, to: p.piece.to, insert: made.text });
    shift += made.text.length - p.line.length;
  }
  return join(text, changes, { from: selFrom, to: selTo });
}

/** The lines of code that hold the whole selection, with their fences; null when it is not all in one block of code. */
function codeBlock(text: string, from: number, to: number): { open: Piece; close: Piece | null } | null {
  const rows = rowsIn(text, 0, to), first = rows.findIndex((r) => r.to >= from), last = rows.length - 1;
  if (rows[last]?.kind !== "code" || rows[first]?.kind !== "code") return null;
  let open = last;
  while (open >= 0 && rows[open]?.kind !== "fence") open--;
  const start = rows[open];
  if (!start || open >= first) return null;
  const rest = rowsIn(text, 0, text.length).slice(last + 1).find((r) => r.kind === "fence");
  return { open: start, close: rest ?? null };
}

function code(text: string, from: number, to: number, parts: readonly Part[]): Edit | null {
  const block = codeBlock(text, from, to);
  if (block) {
    const { open, close } = block, start = open.to + 1, end = close ? close.from - 1 : text.length;
    const less = start - open.from, sel = trimmed(text, from, to);
    return join(text, [{ from: open.from, to: close ? close.to : text.length, insert: text.slice(start, Math.max(start, end)) }], { from: sel.from - less, to: sel.to - less });
  }
  const lines = rowsIn(text, parts[0]?.piece.from ?? from, to);
  if (parts.length > 1 && !lines.some((r) => r.kind === "table") && !parts.every((p) => p.bits & CODE)) {
    // Several lines of code are a block of it.
    const a = lines.find((r) => r.kind !== "blank"), b = [...lines].reverse().find((r) => r.kind !== "blank");
    if (!a || !b || lines.some((r) => r.kind === "code" || r.kind === "fence")) return null;
    const inner = text.slice(a.from, b.to), fence = "`".repeat(Math.max(3, ...[...inner.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    const at = a.from + fence.length + 1;
    return join(text, [{ from: a.from, to: b.to, insert: `${fence}\n${inner}\n${fence}` }], { from: at, to: at + inner.length });
  }
  return changeAll(text, parts, { mark: CODE, on: !parts.every((p) => p.bits & CODE) });
}

/** Put `mark` on the chosen words, or take it off when all of them have it. Null when nothing can change. */
export function toggle(text: string, from: number, to: number, mark: Mark): Edit | null {
  const { parts } = partsOf(text, from, to);
  if (mark === "code") return code(text, from, to, parts);
  return parts.length ? changeAll(text, parts, { mark: BIT[mark], on: !parts.every((p) => p.bits & BIT[mark]) }) : null;
}

export interface Found { target: Target; /** The whole link. */ from: number; to: number; /** Its words. */ at: number; end: number }
/** The link that `from`..`to` (or the caret) is in, all of it. */
export function linkAt(text: string, from: number, to: number): Found | null {
  const row = rowsIn(text, from, from)[0], piece = row?.pieces.find((p) => from >= p.from && to <= p.to);
  if (!piece) return null;
  const line = text.slice(piece.from, piece.to), a = from - piece.from, b = to - piece.from;
  const leaf = parse(line).leaves.find((l) => (l.kind === "link" || l.kind === "note") && a >= l.from && b <= l.to && (a < l.to || a === b));
  if (!leaf) return null;
  return { target: leaf.kind === "note" ? { note: leaf.target ?? "" } : { url: leaf.target ?? "" }, from: piece.from + leaf.from, to: piece.from + leaf.to, at: piece.from + leaf.at, end: piece.from + leaf.end };
}

/**
 * Make the chosen words a link to `target`; change where the link they are in goes; or, with no target, take the link off and
 * keep its words. With nothing chosen the word at the caret is meant, and where there is none the link stands for itself.
 */
export function link(text: string, from: number, to: number, target: Target | null): Edit | null {
  const was = linkAt(text, from, to);
  if (was) {
    const words = text.slice(was.at, was.end), table = rowsIn(text, from, from)[0]?.kind === "table";
    let insert = words, at = 0;
    if (target && "url" in target) { insert = `[${words}](${target.url})`; at = 1; }
    else if (target) {
      const plain = "note" in was.target ? words : seen(words, parse(words).leaves).words;
      if (/[[\]|]/.test(plain) || (table && plain !== target.note)) return null;
      insert = plain === target.note ? `[[${plain}]]` : `[[${target.note}|${plain}]]`;
      at = insert.length - 2 - plain.length;
    }
    const size = target && "note" in target ? insert.length - 2 - at : words.length;
    return join(text, [{ from: was.from, to: was.to, insert }], { from: was.from + at, to: was.from + at + size });
  }
  if (!target) return null;
  let a = from, b = to;
  if (from === to) {
    const word = wordAt(text, from);
    if (word) { a = word.from; b = word.to; }
    else {
      const row = rowsIn(text, from, from)[0], leaf = row && place(text, from)?.leaf;
      if (!row || row.kind === "code" || row.kind === "fence" || row.kind === "rule" || (leaf && leaf.kind !== "text")) return null;
      const insert = "url" in target ? target.url : `[[${target.note}]]`;
      return { from, to, insert, selFrom: from + insert.length, selTo: from + insert.length };
    }
  }
  const all = trimmed(text, a, b), { rows, parts } = partsOf(text, a, b);
  if (text.slice(all.from, all.to).includes("\n")) return null;
  // In a table the "|" of a note link with words of its own would start a new cell.
  if (parts.length !== 1 || (rows[0]?.kind === "table" && "note" in target && parts[0]?.line.slice(parts[0].a, parts[0].b) !== target.note)) return null;
  return changeAll(text, parts, { link: target });
}

/** The piece of a line the caret is in, read. */
function place(text: string, caret: number) {
  const row = rowsIn(text, caret, caret)[0], piece = row?.pieces.find((p) => caret >= p.from && caret <= p.to) ?? (row?.kind === "blank" ? { from: caret, to: caret } : undefined);
  if (!piece) return null;
  const line = text.slice(piece.from, piece.to), at = caret - piece.from, read = parse(line);
  return { piece, line, at, read, leaf: read.leaves.find((l) => at > l.from && at < l.to) };
}

let words: Intl.Segmenter | null | undefined;
/** The word that `at` is in or next to. Words are found as the language writes them, also where no space parts them. */
function wordIn(s: string, at: number): Piece | null {
  words ??= typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
  const all = words ? [...words.segment(s)].filter((w) => w.isWordLike).map((w) => ({ from: w.index, to: w.index + w.segment.length })) : [...s.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)].map((m) => ({ from: m.index ?? 0, to: (m.index ?? 0) + m[0].length }));
  return all.find((w) => at > w.from && at < w.to) ?? all.find((w) => at === w.from || at === w.to) ?? null;
}

/** The word at the caret, in the note's text; null between words and in code. */
export function wordAt(text: string, caret: number): Piece | null {
  const here = place(text, caret);
  if (!here || here.leaf?.kind === "code") return null;
  const { words: said, at } = seen(here.line, here.read.leaves), n = at.filter((x) => x < here.at).length;
  const word = wordIn(said, n), a = word && at[word.from], b = word && at[word.to - 1];
  return a === null || a === undefined || b === null || b === undefined ? null : { from: here.piece.from + a, to: here.piece.from + b + 1 };
}

/**
 * The key for a mark with nothing chosen: the word at the caret takes it or gives it back, with the caret where it was in the
 * word. Between words, a pair of marks is put in to type between; at the end of marked words the caret steps out of them, so
 * the same key that started them ends them.
 */
export function toggleAtCaret(text: string, caret: number, mark: Exclude<Mark, "code">): Edit | null {
  const here = place(text, caret);
  if (!here) return null;
  const { line, at, read, leaf, piece } = here, bit = BIT[mark], move = (to: number): Edit => ({ from: caret, to: caret, insert: "", selFrom: to, selTo: to });
  if (leaf?.kind === "code") return null;
  for (const m of mark === "bold" ? ["**", "__"] : mark === "italic" ? ["*", "_"] : ["~~"]) {
    const n = m.length, one = m[0];
    if (line.slice(at - n, at) === m && line.slice(at, at + n) === m && line[at - n - 1] !== one && line[at + n] !== one) return { from: caret - n, to: caret + n, insert: "", selFrom: caret - n, selTo: caret - n };
  }
  const end = read.spans.find((s) => s.bit === bit && at > s.at && at <= s.end && !seen(line, read.leaves).at.some((x) => x >= at && x < s.end));
  if (end) return move(piece.from + end.to);
  const word = wordAt(text, caret);
  if (word) {
    const made = toggle(text, word.from, word.to, mark);
    if (!made) return null;
    const inWord = Math.min(Math.max(0, caret - word.from), word.to - word.from);
    let to = made.selFrom + (caret >= word.to ? made.selTo - made.selFrom : inWord);
    if (caret >= word.to) {
      // Past the marks it was given: typing goes on as before.
      const now = place(text.slice(0, made.from) + made.insert + text.slice(made.to), to), span = now?.read.spans.find((s) => s.bit === bit && s.end === now.at);
      if (now && span) to = now.piece.from + span.to;
    }
    return { ...made, selFrom: to, selTo: to };
  }
  if (leaf && leaf.kind !== "text") return null;
  if (read.spans.some((s) => s.bit === bit && at > s.from && at < s.to)) return null;
  const star = line[at - 1] === "*" || line[at] === "*", pair = mark === "bold" ? (star ? "__" : "**") : mark === "italic" ? (star ? "_" : "*") : "~~";
  return { from: caret, to: caret, insert: pair + pair, selFrom: caret + pair.length, selTo: caret + pair.length };
}

export interface FormatState {
  /** What is on all of the chosen words. */
  on: Record<Mark, boolean>;
  /** What can be done to them: a mark their own letters stand in the way of cannot. */
  can: Record<Mark | "link", boolean>;
  link: Found | null;
  /** The chosen words, in one line, for naming them. */
  words: string;
}

/** Past this many lines the buttons are not tried out first: they do what they can. */
const TRIED = 40;

/** What the bar shows for the chosen words; null when no words are chosen. */
export function stateOf(text: string, from: number, to: number): FormatState | null {
  if (isSpace(text.slice(from, to))) return null;
  const { parts } = partsOf(text, from, to), block = codeBlock(text, from, to);
  if (!parts.length && !block) return null;
  const all = (bit: number) => parts.length > 0 && parts.every((p) => p.bits & bit), tried = (mark: Mark) => parts.length > TRIED || toggle(text, from, to, mark) !== null;
  const found = linkAt(text, from, to), sel = trimmed(text, from, to);
  return {
    on: { bold: all(BOLD), italic: all(ITALIC), strike: all(STRIKE), code: !!block || all(CODE) },
    can: { bold: tried("bold"), italic: tried("italic"), strike: tried("strike"), code: tried("code"), link: !!found || (parts.length === 1 && link(text, from, to, { url: "https://a.b" }) !== null) },
    link: found,
    words: parts[0] && parts.length === 1 ? seen(parts[0].line.slice(parts[0].a, parts[0].b), parse(parts[0].line.slice(parts[0].a, parts[0].b)).leaves).words : text.slice(sel.from, sel.to).replace(/\s+/g, " "),
  };
}
