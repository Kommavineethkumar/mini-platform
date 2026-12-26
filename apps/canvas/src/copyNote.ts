// A frame, or a whole board, as a note in Notes, read back and brought up to date (Labs, `labsOutAndBack`;
// docs/design/boards-out-and-back.md). A note is plain Markdown that a person goes on writing in, so this never writes it anew: it knows
// where each line stands in the text, and an edit changes those words and leaves every other character as it is.
//
//   # Launch plan            the frame's name, or the board's
//   - Book the venue         a sticky or a shape; further lines are indented under it
//   A paragraph              a text box
//   > The words              a passage, with `> — Source: …` under it, as boardWords.ts writes one
//   ## Shortlist             a frame inside, with what it holds
//
// Read back: a heading of any level starts a group. A list item (`-`, `*`, `1.`, `- [ ]`) with everything indented under it is one line,
// and so is a paragraph and a quote. The marker, the tick and the source line are not part of the words. A table, a picture and code are
// left alone, each as one line. How a word is set (`**bold**`, a link) is not a difference, so making a word bold in the note does
// not offer to change the board.
//
// Pure: no DOM, no host.
import type { SourceRef } from "@mini/sdk";
import type { CopyLine } from "./copies";
import { sourceLine } from "./boardWords";
import { line } from "./handoff";
import { inOrder, type After, type OtherEdit, type OtherSide } from "./inStep";
import type { ShapeId } from "./model";

/** The most one note holds (apps/notes/src/core.ts MAX_TEXT). */
export const NOTE_MAX = 200_000;

// ------------------------------------------------------------------ words as they are compared

const ROW_MARK = /^(?:[-*+•]|\d{1,9}[.)])\s+/;
const ROW_TICK = /^((?:[-*+•]|\d{1,9}[.)])\s+)?\[[ xX]\]\s+/;
/** A row without the marks that set it: bold, italic, struck, code, a link's address. A name with underscores stays. */
const unset = (row: string): string => row
  .replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
  .replace(/(`+)([^`]+?)\1/g, "$2")
  .replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/~~([^~\n]+)~~/g, "$1").replace(/(?<![*\w])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![*\w])/g, "$1")
  .replace(/(?<![\w_])__([^_\n]+)__(?!\w)/g, "$1").replace(/(?<![\w_])_([^_\s](?:[^_\n]*[^_\s])?)_(?!\w)/g, "$1");
const rowsOf = (words: string): string[] => words.split(/\r\n?|\n/).map((r) => r.trim()).filter(Boolean);
/** What two rows are compared by. A list's mark counts, but not which one of the bullets it is, nor whether its box is ticked. */
const rowKey = (row: string): string => unset(row.replace(ROW_TICK, "$1")).replace(/^[*+•]\s+/, "- ").replace(/\s+/g, " ").trim();
export const sameInNote = (words: string): string => rowsOf(words).map(rowKey).filter(Boolean).join("\n");

/**
 * `next` as it goes over `was`: a row that says the same keeps the characters `was` has, and the empty rows between them stay. So a
 * note's edit to one row of a sticky does not cost the others their marks, and the other way round. A note's rows are Markdown; where
 * words are only words (a table) `how` says so.
 */
export function overWords(was: string, next: string, how: { key(row: string): string; plain(row: string): string } = { key: rowKey, plain: (r) => unset(r.replace(ROW_TICK, "$1")) }): string {
  const old = was.split(/\r\n?|\n/), rows = rowsOf(next).map(how.plain);
  const full = old.map((r, i) => ({ r, i })).filter((x) => x.r.trim()), pairs = new Map(inOrder(rows, full, (a, b) => how.key(a) === how.key(b.r)).map(([a, b]) => [a, full[b]?.i ?? 0]));
  const out: string[] = [];
  rows.forEach((row, k) => {
    const i = pairs.get(k);
    if (i === undefined) { out.push(row); return; }
    if (k > 0) for (let e = i - 1; e >= 0 && !old[e]?.trim(); e--) out.push("");
    out.push(old[i] ?? row);
  });
  return out.join("\n");
}

// ------------------------------------------------------------------ what goes in

/** One shape as it goes into a note. `text` is a text box; `source` where its words came from; `bare` when it has none but the source's name. */
export interface NoteItem { shape: ShapeId; frame: ShapeId | null; words: string; text?: boolean; source?: SourceRef | null; bare?: boolean }
export interface NoteGroup { frame: ShapeId | null; title: string; /** How deep a heading: 2 for a frame of the board. */ level: number; items: readonly NoteItem[] }

const quoted = (rows: readonly string[], eol: string): string => rows.map((r) => `> ${r}`).join(eol);
/** What a further row of an item stands behind: as wide as its bullet or number, the box not counted. */
const under = (mark: string): string => " ".repeat(Math.max(2, (/^\S+\s+/.exec(mark)?.[0] ?? mark).length));
const bulleted = (rows: readonly string[], written: string, indent: string, eol: string): string => {
  // "- ---" is a line across the page and not an item.
  const mark = RULE.test(`${written}${rows[0]}`) ? "* " : written;
  return rows.map((r, i) => (i ? `${indent}${under(mark)}${r}` : `${indent}${mark}${r}`)).join(eol);
};

type Shaped = { text: string; tight: boolean };
/** One shape's block. A text box is a paragraph, unless its words would read as something else ("- one" on two rows), then an item. */
function block(item: Pick<NoteItem, "words" | "text" | "source" | "bare">, eol: string, mark = "- ", indent = ""): Shaped {
  const rows = rowsOf(item.words), src = item.source ? sourceLine(item.source) : "";
  if (item.bare && item.source?.kind === "page") return { text: `${indent}${mark}[${label(rows.join(" "))}](${item.source.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`, tight: true };
  const asRead = (text: string, kind: BlockKind) => { const read = readNote(`${text}\n`, { title: null }); return read.blocks.length === 1 && read.groups.length === 1 && read.blocks[0]?.kind === kind && sameInNote(read.blocks[0].words) === sameInNote(rows.join("\n")); };
  const quote = item.source && "quote" in item.source && item.source.quote ? quoted(rows, eol) : "", para = item.text && !item.bare ? rows.join(eol) : "";
  const body = quote && asRead(quote, "quote") ? quote : para && asRead(para, "text") ? para : "";
  if (!body) return { text: [bulleted(rows, mark, indent, eol), src].filter(Boolean).join(eol + eol), tight: !src };
  return { text: [body, src].filter(Boolean).join(eol + eol), tight: false };
}
const label = (s: string): string => s.replace(/\[/g, "(").replace(/\]/g, ")");
/** One line; a name that ends in "#" gets the closing mark a heading may have, or that would be taken for it. */
const heading = (s: string): string => { const one = rowsOf(s).join(" "); return /[ \t]#+$/.test(one) ? `${one} #` : one; };

/** The whole note, and the words each shape has in it. */
export function writeNote(title: string, groups: readonly NoteGroup[], top: ShapeId | null): { text: string; lines: CopyLine[] } {
  const parts = [`# ${heading(title) || "Untitled"}`], lines: CopyLine[] = top ? [{ shape: top, frame: top, words: title }] : [];
  for (const g of groups) {
    if (g.frame && g.frame !== top) { parts.push(`${"#".repeat(Math.min(6, Math.max(2, g.level)))} ${heading(g.title)}`); lines.push({ shape: g.frame, frame: g.frame, words: g.title }); }
    let list = false;
    for (const item of g.items) {
      const b = block(item, "\n");
      if (list && b.tight) parts[parts.length - 1] += `\n${b.text}`; else parts.push(b.text);
      list = b.tight;
      lines.push({ shape: item.shape, frame: item.frame, words: item.words });
    }
  }
  return { text: `${parts.join("\n\n")}\n`, lines };
}

// ------------------------------------------------------------------ what is there

interface Row {
  /** The words in the text: from here up to there. */
  from: number; to: number;
  words: string;
  /** A list mark of its own that stands before `from` (a nested task: the box between the mark and the words is not part of them). */
  mark?: string;
}
export type BlockKind = "item" | "text" | "quote" | "apart";
export interface NoteBlock {
  key: string; group: string; kind: BlockKind; words: string;
  rows: Row[];
  /** The whole lines it takes, its source line with it, up to the start of the next one. */
  from: number; to: number;
  /** An item's mark as written, box and all, and the space before it. */
  mark: string; indent: string;
}
export interface NoteHeading { key: string; title: string | null; from: number; to: number; words: [number, number] | null }
export interface NoteRead { text: string; eol: string; title: string | null; groups: NoteHeading[]; blocks: NoteBlock[] }

const HEADING = /^( {0,3}#{1,6}[ \t]+)(.*?)(?:[ \t]+#+)?[ \t]*$/, FENCE = /^ {0,3}(`{3,}|~{3,})/, RULE = /^ {0,3}(?:-[ \t]*){3,}$|^ {0,3}(?:\*[ \t]*){3,}$|^ {0,3}(?:_[ \t]*){3,}$/;
const ITEM = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)(\[[ xX]\][ \t]+)?(.*)$/, QUOTE = /^( {0,3}>[ \t]?)(.*)$/, SOURCE = /^\s*(?:>\s*)?— Source:/, PICTURES = /^\s*(?:!\[[^\]\n]*\]\([^)\n]+\)\s*)+$/, LINK_ONLY = /^\[[^\]\n]+\]\(https?:[^)\s]+\)$/;
const EMPTY_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s*(?:\[[ xX]\]\s*)?$/;
/** Whether a row of a paragraph would end it, or be read as something else. */
const starts = (t: string): boolean => HEADING.test(t) || FENCE.test(t) || QUOTE.test(t) || ITEM.test(t) || EMPTY_ITEM.test(t) || RULE.test(t) || SOURCE.test(t) || /^\s*\|/.test(t) || PICTURES.test(t);
const wide = (indent: string): number => indent.replace(/\t/g, "  ").length;

/**
 * A note's text as groups and lines, each knowing its place. `title` is what the first line is expected to say: the first line is the
 * note's title when it is a top heading, or says that; pass null when the text has none.
 */
export function readNote(text: string, o: { title: string | null }): NoteRead {
  const eol = text.includes("\r\n") ? "\r\n" : "\n", raw: { at: number; end: number; next: number; text: string }[] = [];
  for (let at = 0; at < text.length;) { const n = text.indexOf("\n", at), next = n < 0 ? text.length : n + 1, end = n < 0 ? text.length : n > at && text[n - 1] === "\r" ? n - 1 : n; raw.push({ at, end, next, text: text.slice(at, end) }); at = next; }
  const groups: NoteHeading[] = [{ key: "g0", title: null, from: 0, to: 0, words: null }], blocks: NoteBlock[] = [];
  const blank = (i: number) => !raw[i]?.text.trim(), at = (i: number) => raw[i] as (typeof raw)[number];
  const row = (i: number, skip: number, mark?: string): Row => {
    const l = at(i), body = l.text.slice(skip), lead = body.length - body.trimStart().length, words = body.trim();
    return { from: l.at + skip + lead, to: l.at + skip + lead + words.length, words, ...(mark ? { mark } : {}) };
  };
  const put = (kind: BlockKind, rows: Row[], from: number, last: number, mark = "", indent = "") => {
    const words = rows.map((r) => (r.mark ?? "") + r.words).filter(Boolean).join("\n");
    blocks.push({ key: `b${blocks.length}`, group: groups.at(-1)?.key ?? "g0", kind, words, rows, from: at(from).at, to: at(last).next, mark, indent });
  };
  let i = 0;
  while (i < raw.length && blank(i)) i++;
  const first = raw[i], top = first ? HEADING.exec(first.text) : null;
  if (first && o.title !== null) {
    const says = top ? top[2] ?? "" : first.text;
    if ((top && /^ {0,3}#[ \t]/.test(first.text)) || (says.trim() && (sameInNote(says) === sameInNote(heading(o.title)) || line(unset(says)) === o.title) && (top || blank(i + 1) || i + 1 >= raw.length))) {
      const w = row(i, top ? (top[1] ?? "").length : 0), end = w.from + (top ? (top[2] ?? "").trim().length : w.words.length);
      groups[0] = { key: "g0", title: text.slice(w.from, end) || null, from: first.at, to: first.next, words: [w.from, end] };
      i++;
    }
  }
  while (i < raw.length) {
    if (blank(i) || EMPTY_ITEM.test(at(i).text)) { i++; continue; }
    const line = at(i).text, start = i, h = HEADING.exec(line), fence = FENCE.exec(line);
    if (h) {
      const w = row(i, (h[1] ?? "").length), end = w.from + (h[2] ?? "").trim().length;
      groups.push({ key: `g${groups.length}`, title: text.slice(w.from, end), from: at(i).at, to: at(i).next, words: [w.from, end] });
      i++;
    } else if (fence) {
      const mark = fence[1] ?? "```";
      i++;
      while (i < raw.length) { const c = FENCE.exec(at(i).text); i++; if (c?.[1]?.startsWith(mark) && !at(i - 1).text.trim().slice(c[1].length).trim()) break; }
      put("apart", raw.slice(start, i).map((_, k) => row(start + k, 0)), start, i - 1);
    } else if (RULE.test(line) || SOURCE.test(line)) {
      // A source line belongs to what stands over it.
      const over = blocks.at(-1);
      i++;
      if (SOURCE.test(line) && over && over.group === groups.at(-1)?.key && raw.slice(0, start).every((l) => l.at < over.to || !l.text.trim())) over.to = at(start).next;
    } else if (/^\s*\|/.test(line)) {
      while (i < raw.length && /^\s*\|/.test(at(i).text)) i++;
      put("apart", raw.slice(start, i).map((_, k) => row(start + k, 0)), start, i - 1);
    } else if (PICTURES.test(line)) { i++; put("apart", [row(start, 0)], start, start); }
    else if (QUOTE.test(line)) {
      const rows: Row[] = [];
      for (; i < raw.length && QUOTE.test(at(i).text); i++) {
        const m = QUOTE.exec(at(i).text), body = m?.[2] ?? "";
        const cites = SOURCE.test(at(i).text) || (LINK_ONLY.test(body.trim()) && rows.length > 0 && !QUOTE.test(raw[i + 1]?.text ?? "") && !(QUOTE.exec(raw[i - 1]?.text ?? "")?.[2] ?? "").trim());
        if (body.trim() && !cites) rows.push(row(i, (m?.[1] ?? "").length));
      }
      if (rows.length) put("quote", rows, start, i - 1);
    } else {
      const m = ITEM.exec(line);
      if (m) {
        const indent = m[1] ?? "", mark = (m[2] ?? "") + (m[3] ?? ""), rows = [row(i, indent.length + mark.length)];
        let last = i;
        i++;
        // Everything indented under it is part of it; an empty row in between is not the end when what follows is still indented.
        for (let k = i; k < raw.length; k++) {
          if (blank(k)) continue;
          const t = at(k).text, under = t.length - t.trimStart().length, sub = ITEM.exec(t);
          if (!under || wide(t.slice(0, under)) < wide(indent) + (sub ? 2 : 1)) break;
          if (sub?.[3]) rows.push(row(k, (sub[1] ?? "").length + (sub[2] ?? "").length + sub[3].length, sub[2] ?? "")); else rows.push(row(k, under));
          last = k;
        }
        i = last + 1;
        // An item somebody has not written yet is not a line.
        if (rows.some((r) => r.words)) put("item", rows, start, last, mark, indent);
      } else {
        do i++; while (i < raw.length && !blank(i) && !starts(at(i).text));
        put("text", raw.slice(start, i).map((_, k) => row(start + k, 0)), start, i - 1);
      }
    }
  }
  return { text, eol, title: groups[0]?.title ?? null, groups, blocks };
}

/** The note as inStep.ts compares it. Its words are plain: the marks that set them stay in the note. */
export const noteSide = (note: NoteRead): OtherSide => ({
  // A frame's name is one line, so a heading is read as one; a heading with no words of its own has no name to compare.
  groups: note.groups.map((g) => ({ key: g.key, title: g.title === null ? null : line(unset(g.title)) || null })),
  lines: note.blocks.map((b) => {
    const words = b.kind === "apart" ? "" : b.words.split("\n").map(unset).join("\n");
    // An item that is only a picture has no words to put on a sticky either.
    return sameInNote(words) ? { key: b.key, group: b.group, words } : { key: b.key, group: b.group, words: b.words, apart: true };
  }),
});

// ------------------------------------------------------------------ changing it

/** Put `add` in place of the text between two places. */
interface Splice { from: number; to: number; add: string }

/** The words of one block changed, row by row: a row that says the same is not touched at all. */
function rewrite(b: NoteBlock, words: string, note: NoteRead): Splice[] {
  const rows = rowsOf(words), out: Splice[] = [], pairs = inOrder(rows, b.rows, (a, r) => rowKey(a) === rowKey((r.mark ?? "") + r.words));
  const pre = b.kind === "quote" ? "> " : b.kind === "item" ? b.indent + under(b.mark) : "";
  // A paragraph whose new words would read as a list, a heading or a quote becomes one item.
  if (b.kind === "text" && rows.some(starts)) return [{ from: b.rows[0]?.from ?? b.from, to: b.rows.at(-1)?.to ?? b.to, add: bulleted(rows, "- ", "", note.eol) }];
  let i = 0, j = 0;
  for (const [x, y] of [...pairs, [rows.length, b.rows.length] as [number, number]]) {
    const news = rows.slice(i, x), olds = b.rows.slice(j, y), over = Math.min(news.length, olds.length);
    for (let k = 0; k < over; k++) {
      const r = olds[k] as Row, n = news[k] ?? "", own = r.mark && ROW_MARK.test(n);
      out.push({ from: r.from, to: r.to, add: own ? n.replace(ROW_MARK, "") : n });
    }
    const last = (olds[over - 1] ?? b.rows[j - 1]) as Row | undefined, extra = news.slice(over);
    if (extra.length) {
      if (last) out.push({ from: last.to, to: last.to, add: extra.map((r) => note.eol + pre + r).join("") });
      // New rows before the first: they take its place, and it follows them.
      else { const r = b.rows[0] as Row; out.push({ from: r.from, to: r.from, add: extra.map((n) => n + note.eol + pre).join("") }); }
    }
    for (const r of olds.slice(over)) {
      if (r === b.rows[0] && b.rows[j + olds.length]) { out.push({ from: r.from, to: (b.rows[j + olds.length] as Row).from, add: "" }); continue; }
      const start = note.text.lastIndexOf("\n", r.from - 1), prev = start > 0 && note.text[start - 1] === "\r" ? start - 1 : start;
      out.push({ from: Math.max(0, prev), to: lineEnd(note.text, r.to), add: "" });
    }
    i = x + 1; j = y + 1;
  }
  return out;
}
const lineEnd = (text: string, from: number): number => { const n = text.indexOf("\n", from); return n < 0 ? text.length : text[n - 1] === "\r" && n - 1 >= from ? n - 1 : n; };

/** The mark a new item takes from the one beside it: the next number, an empty box, the same bullet. */
const markLike = (b: NoteBlock | undefined, step: number): string => {
  if (b?.kind !== "item") return "- ";
  const num = /^(\d{1,9})([.)][ \t]+)/.exec(b.mark), bullet = num ? `${Number(num[1]) + step}${num[2]}` : /^\S+[ \t]+/.exec(b.mark)?.[0] ?? "- ";
  return /\[[ xX]\]/.test(b.mark) ? `${bullet}[ ] ` : bullet;
};

/** The note with these edits done, everything else byte for byte as it was. `item` is a shape's own block: its kind and its source. */
export function editNote(note: NoteRead, edits: readonly OtherEdit[], item: (shape: ShapeId) => Pick<NoteItem, "text" | "source" | "bare"> | null): string {
  const { text, eol } = note, blocks = new Map(note.blocks.map((b) => [b.key, b])), splices: Splice[] = [];
  const cut = new Set<string>(), reworded = new Map<string, string>();
  for (const e of edits) {
    if (e.do === "remove" || e.do === "move") cut.add(e.key);
    if (e.do === "words") reworded.set(e.key, e.words);
  }
  /** A block as it is, or with its new words. */
  const asText = (b: NoteBlock): string => {
    const words = reworded.get(b.key), own = text.slice(b.from, b.to);
    const out = words === undefined ? own : apply(own, rewrite(b, words, note).map((s) => ({ ...s, from: s.from - b.from, to: s.to - b.from })));
    // Moved, it starts at the margin, or it would be read as part of the item it now follows.
    const by = indentOf(b, text);
    return out.replace(/\r?\n$/, "").split("\n").map((l) => l.slice(Math.min(by, l.length - l.trimStart().length))).join("\n");
  };

  // Where new and moved lines go: after the block they follow, all those of one place together and in order.
  const spots = new Map<string, { after: NoteBlock | null; group: string | null; title: string; adds: { shaped: Shaped }[] }>(), spotOf = new Map<ShapeId | string, string>();
  const lastIn = (group: string): NoteBlock | null => [...note.blocks].reverse().find((b) => b.group === group && !cut.has(b.key)) ?? null;
  const spotFor = (after: After, to: { id: string; group: string | null; title: string }) => {
    const with_ = after && ("shape" in after ? spotOf.get(after.shape) : spotOf.get(after.key));
    if (with_) return with_;
    const b = after && "key" in after ? blocks.get(after.key) ?? null : to.group ? lastIn(to.group) : null;
    const id = b ? `b:${b.key}` : `g:${to.id}`;
    if (!spots.has(id)) spots.set(id, { after: b, group: to.group, title: to.title, adds: [] });
    return id;
  };
  for (const e of edits) {
    if (e.do !== "add" && e.do !== "move") continue;
    const id = spotFor(e.after, e.to), spot = spots.get(id);
    if (!spot) continue;
    if (e.do === "add") {
      const near = spot.after?.kind === "item" ? spot.after : [...note.blocks].reverse().find((b) => b.group === spot.group && b.kind === "item"), over = spot.after?.kind === "item" ? spot.after : undefined;
      spot.adds.push({ shaped: block({ words: e.words, ...item(e.shape) }, eol, markLike(near, spot.adds.length + 1), over?.indent ?? "") });
      spotOf.set(e.shape, id);
    } else {
      const b = blocks.get(e.key);
      if (b) spot.adds.push({ shaped: { text: asText(b), tight: b.kind === "item" && !SOURCE.test(lastLine(text.slice(b.from, b.to))) } });
      spotOf.set(e.key, id);
    }
  }

  for (const [key, words] of reworded) { const b = blocks.get(key); if (b && !cut.has(key)) splices.push(...rewrite(b, words, note)); }
  for (const e of edits) if (e.do === "name") { const g = note.groups.find((x) => x.key === e.group); if (g?.words) splices.push({ from: g.words[0], to: g.words[1], add: heading(e.words) }); }
  const gone: { from: number; to: number }[] = [...cut].flatMap((k) => { const b = blocks.get(k); return b ? [{ from: b.from, to: b.to }] : []; });
  const gains = new Set([...spots.values()].map((s) => s.group));
  for (const e of edits) {
    if (e.do !== "drop" || gains.has(e.group)) continue;
    const g = note.groups.find((x) => x.key === e.group);
    if (g?.words && !note.blocks.some((b) => b.group === g.key && !cut.has(b.key))) gone.push({ from: g.from, to: g.to });
  }
  for (const g of join(gone, text)) {
    // One empty line is enough where a block with one on each side stood.
    const over = g.from === 0 || /\n\r?\n$/.test(text.slice(Math.max(0, g.from - 3), g.from)), under = /^\r?\n/.exec(text.slice(g.to, g.to + 2));
    splices.push({ from: g.from, to: over && under ? g.to + under[0].length : g.to, add: "" });
  }

  // A block set in from the margin would be read as part of an item that now stands right before it, so it is brought to the margin.
  const ends = [...spots.values()].flatMap((s) => { const g = note.groups.find((x) => x.key === s.group); return g ? [s.after ? s.after.to : g.to] : []; });
  note.blocks.forEach((b, i) => {
    const by = indentOf(b, text);
    if (!by || cut.has(b.key)) return;
    const mates = note.blocks.slice(0, i).filter((x) => x.group === b.group), was = mates.at(-1), now = mates.filter((x) => !cut.has(x.key)).at(-1), least = now?.to ?? note.groups.find((g) => g.key === b.group)?.to ?? 0;
    const became = now?.kind === "text" && reworded.has(now.key);
    if (was === now && !became && !ends.some((e) => e >= least && e <= b.from)) return;
    for (let at = b.from; at < b.to;) {
      const n = text.indexOf("\n", at), stop = n < 0 ? text.length : n, lead = (/^[ \t]*/.exec(text.slice(at, stop))?.[0] ?? "").length;
      if (lead && lead < stop - at) splices.push({ from: at, to: at + Math.min(by, lead), add: "" });
      at = stop + 1;
    }
  });

  const tail: string[] = [];
  const several = (adds: readonly { shaped: Shaped }[]) => adds.reduce((s, a, k) => (k ? `${s}${a.shaped.tight && adds[k - 1]?.shaped.tight ? eol : eol + eol}${a.shaped.text}` : a.shaped.text), "");
  for (const s of spots.values()) {
    const body = several(s.adds), head = s.adds[0]?.shaped.tight === true, foot = s.adds.at(-1)?.shaped.tight === true;
    if (!body) continue;
    const g = s.group === null ? undefined : note.groups.find((x) => x.key === s.group);
    if (!g) { tail.push(`${s.title ? `## ${heading(s.title)}${eol}${eol}` : ""}${body}`); continue; }
    const at = s.after ? s.after.to : g.to, before = text.slice(0, at), rest = text.slice(at);
    const item = s.after?.kind === "item" && head && !SOURCE.test(lastLine(text.slice(s.after.from, s.after.to))) && !cut.has(s.after.key);
    // The start of a note with no title: nothing stands over it.
    const open = !before.trim() ? "" : before.endsWith("\n") ? (item ? "" : eol) : item ? eol : eol + eol;
    const next = rest.split(/\r?\n/, 1)[0] ?? "", listNext = foot && ITEM.test(next) && s.after?.kind === "item";
    splices.push({ from: at, to: at, add: `${open}${body}${rest ? eol : before.endsWith("\n") || !before ? eol : ""}${rest && next.trim() && !listNext ? eol : ""}` });
  }
  let out = apply(text, splices);
  for (const t of tail) out = `${out.replace(/(?:\r?\n)*$/, "")}${out.trim() ? eol + eol : ""}${t}${eol}`;
  return out;
}
/** How far in from the margin a block starts. */
const indentOf = (b: NoteBlock, text: string): number => (/^[ \t]*/.exec(text.slice(b.from, b.from + 80))?.[0] ?? "").length;
const lastLine = (s: string): string => s.replace(/\r?\n$/, "").split("\n").at(-1) ?? "";
/** Stretches that touch, or have only empty lines between them, taken as one. */
function join(list: readonly { from: number; to: number }[], text: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const g of [...list].sort((a, b) => a.from - b.from)) { const last = out.at(-1); if (last && !text.slice(last.to, g.from).trim()) last.to = Math.max(last.to, g.to); else out.push({ ...g }); }
  return out;
}
/** The splices done from the end, so that no place moves before it is used. Where one takes text out, what is put at its edge stays. */
function apply(text: string, splices: readonly Splice[]): string {
  const order = splices.map((s, i) => ({ s, i })).sort((a, b) => b.s.from - a.s.from || b.s.to - a.s.to || b.i - a.i);
  let out = text, edge = Number.POSITIVE_INFINITY;
  for (const { s } of order) { const to = Math.min(s.to, Math.max(s.from, edge)); out = out.slice(0, s.from) + s.add + out.slice(to); edge = s.from; }
  return out;
}
