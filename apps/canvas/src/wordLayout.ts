// Where every word of a shape goes when its words are more than one plain paragraph look: marks on some of them, a side or an end
// of the shape, another face, or a list. The board (render.ts), the SVG (exportSvg.ts), the growing of notes (textFit.ts), a press on
// a checklist (checklist.ts) and the field that is typed in (WordsField.tsx) all ask here, so they agree. Plain words keep the
// shorter way they always went (textLayout.ts `wrapLines`), and lines break by the same rule here.
//
// A list is read from the words, as a checklist is: "- milk" is drawn with a dot, "1. boil" with its number, and what does not fit
// the line goes on under the words, not under the dot. The shape keeps the characters that were typed, so a copy, a search and
// Mermaid have them. Two lines of a kind make a list, or one that is all there is: a dash before a name under a quote stays a dash.
import { isMoreKind, wordBox } from "./moreShapes";
import { LINE, labelPad, runsLeftward, wholeLetters } from "./textLayout";
import { type Align, type Look, type Place, type TextFont, type WordLook, readLook, usualAlign, usualPlace } from "./wordStyle";

/** What a piece of text is set in, beside its size. */
export interface Face { bold?: boolean; italic?: boolean; font?: TextFont | undefined }
/** The width of a piece of text; `as` is the same measure in another face. Without it, a bold letter is taken to be a little wider. */
export interface Measure { (text: string): number; as?: ((face: Face) => Measure) | undefined }
const BOLDER = 1.06;
export const inFace = (m: Measure, f: Face): Measure => (!f.bold && !f.italic && !f.font ? m : m.as ? m.as(f) : f.bold ? (t) => m(t) * BOLDER : m);

/** The faces words can have beside the theme's: what each computer has of that kind. */
const FAMILIES: Record<TextFont, string> = {
  serif: '"Iowan Old Style", Charter, Georgia, Cambria, "Times New Roman", "Noto Serif", serif',
  hand: '"Bradley Hand", "Segoe Print", "Ink Free", "Marker Felt", "Comic Sans MS", "Comic Neue", cursive',
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace',
};
export const familyOf = (font: TextFont | undefined, theme: string): string => (font ? FAMILIES[font] : theme);
/** The value of a canvas's `font`. Plain words in the theme's face have the one they always had. */
export const fontCss = (px: number, f: Face, theme: string): string => `${f.italic ? "italic " : ""}${f.bold ? "700 " : ""}${px}px ${familyOf(f.font, theme)}`;

// ------------------------------------------------------------------ lists

export type ListKind = "bullet" | "number";
/** What a line of a list starts with: `cut` characters of the words, drawn as `sign`. */
export interface Item { kind: ListKind | "check"; cut: number; /** Of these, the ones that only push it in. */ indent: number; deep: number; sign: string; n?: number }
const BULLET = /^([ \t]*)[-*•][ \t]+(?!\[[ xX]?\] )/, NUMBER = /^([ \t]*)(\d{1,3})([.)])[ \t]+/;
const CHECK = /^(\s*)(?:[-*] )?\[([ xX]?)\] (?=\S)/;
const DOTS = ["•", "◦", "▪"] as const;
const deepOf = (indent: string): number => Math.min(6, Math.floor([...indent].reduce((n, c) => n + (c === "\t" ? 2 : 1), 0) / 2));

/** What this line starts with, if it could be a line of a list. */
export function itemOf(line: string, sticky = false): Item | null {
  const c = sticky && line.includes("[") ? CHECK.exec(line) : null;
  if (c) return { kind: "check", cut: c[0].length, indent: c[1]?.length ?? 0, deep: deepOf(c[1] ?? ""), sign: c[2]?.trim() ? "☑" : "☐" };
  const b = BULLET.exec(line);
  if (b) { const deep = deepOf(b[1] ?? ""); return { kind: "bullet", cut: b[0].length, indent: b[1]?.length ?? 0, deep, sign: DOTS[deep % DOTS.length] ?? "•" }; }
  const n = NUMBER.exec(line);
  return n ? { kind: "number", cut: n[0].length, indent: n[1]?.length ?? 0, deep: deepOf(n[1] ?? ""), sign: `${n[2]}${n[3]}`, n: Number(n[2]) } : null;
}
const MAYBE = /(^|\n)[ \t]*([-*•]|\d{1,3}[.)])[ \t]/;
/** For each line of `text`, the item it is drawn as; null for the whole when it holds no list with dots or numbers, or, with `boxes`, no checklist either. */
export function listIn(kind: string, text: string, boxes = false): (Item | null)[] | null {
  if (!MAYBE.test(text) && !(boxes && kind === "sticky" && text.includes("["))) return null;
  const lines = text.split("\n"), found = lines.map((l) => itemOf(l, kind === "sticky")), worded = lines.filter((l) => l.trim()).length;
  const out = found.map((it, i) => (it && (it.kind === "check" || worded === 1 || found[i - 1] || found[i + 1]) ? it : null));
  return out.some((it) => it && (boxes || it.kind !== "check")) ? out : null;
}

// ------------------------------------------------------------------ the layout

/** A run of one line in one look. `x` is from the left side of the box. */
export interface Seg { text: string; look: Look; x: number; w: number }
export interface WordLine {
  /** What of the words is on it. */
  from: number; to: number;
  x: number; w: number; segs: Seg[];
  /** Which line of the text it starts, or -1 when it goes on from the one above. */
  para: number;
  /** The dot, number or box before it, in the look of its first letter. */
  sign?: Seg & { check?: boolean };
}
export interface Words {
  lines: WordLine[];
  /** How many lines there would be with room for all: more than `lines` when the last ends in "…". */
  total: number;
  /** The top of the first line, from the top of the box, and the height of each. */
  top: number; step: number;
  /** Where the block of a list starts, for the field that is typed in. */
  left: number;
  /** The width the lines wrap to, and the room at the left and right sides. */
  wrap: number; side: number;
  /** The words run from right to left (textLayout.ts `runsLeftward`). A list's dots stand at the left, so its lines run as they always did. */
  leftward: boolean;
}

/** Room taken off the sides of a shape that is narrower than its box where words at a side or an end would stand. */
function insets(kind: string, w: number, h: number, align: Align, place: Place): { x: number; top: number; bottom: number } {
  if (kind === "text") return { x: 0, top: 0, bottom: 0 };
  const pad = labelPad(w), end = place !== "middle", side = align !== "center";
  const y = kind === "diamond" ? 0.28 * h : kind === "ellipse" ? 0.16 * h : pad;
  const x = kind === "diamond" ? 0.25 * w : kind === "ellipse" ? 0.15 * w : kind === "hexagon" ? 0.14 * w : kind === "pill" ? Math.min(w, h) * 0.22 : pad;
  // A cylinder's words at the top stand under the front of its lid.
  const lid = Math.min(h * 0.15, w / 2);
  return { x: side || (end && (kind === "diamond" || kind === "ellipse")) ? Math.max(pad, x) : pad, top: kind === "cylinder" ? lid * 2 : y, bottom: kind === "cylinder" ? lid : y };
}

/** Whether these words need laying out here rather than as plain lines. */
export const laidHere = (kind: string, text: string, look: WordLook | null | undefined): boolean => !!look || listIn(kind, text) !== null;

/** `text` in a `w` by `h` box of `kind`, its letters `px` large. `measure` is for that size. */
export function layWords(kind: string, text: string, w: number, h: number, look: WordLook | null | undefined, measure: Measure, px: number): Words {
  if (isMoreKind(kind)) {
    // A shape of the library: laid out in the part of it that holds words (moreShapes.ts), and told from the corner of the whole.
    const part = wordBox(kind, { x: 0, y: 0, w, h }), l = layWords("rect", text, part.w, part.h, look, measure, px), by = part.x;
    return { ...l, top: l.top + part.y, left: l.left + by, lines: l.lines.map((r) => ({ ...r, x: r.x + by, segs: r.segs.map((s) => ({ ...s, x: s.x + by })), ...(r.sign ? { sign: { ...r.sign, x: r.sign.x + by } } : {}) })) };
  }
  const chars = look?.chars ?? null, font = look?.font, align = look?.align ?? usualAlign(kind), place = look?.place ?? usualPlace(kind);
  const step = px * LINE, room = insets(kind, w, h, align, place), wrap = Math.max(1, w - room.x * 2);
  const measures = new Map<Look, Measure>();
  const by = (key: Look): Measure => {
    let m = measures.get(key);
    if (!m) { const l = readLook(key); m = inFace(measure, { bold: l.b, italic: l.i, font }); measures.set(key, m); }
    return m;
  };
  const runs = (a: number, b: number): { text: string; look: Look }[] => {
    if (!chars) return b > a ? [{ text: text.slice(a, b), look: "" }] : [];
    const out: { text: string; look: Look }[] = [];
    for (let i = a; i < b;) { const key = chars[i] ?? ""; let j = i + 1; while (j < b && (chars[j] ?? "") === key) j++; out.push({ text: text.slice(i, j), look: key }); i = j; }
    return out;
  };
  const wide = (a: number, b: number): number => { let n = 0; for (const r of runs(a, b)) n += by(r.look)(r.text); return n; };

  const listed = listIn(kind, text, true), paras = text.split("\n");
  // The words of a list stand under each other, whatever its dots and numbers take.
  const signWide = Math.max(0, ...(listed ?? []).flatMap((it) => (it ? [by("")(it.sign)] : []))), gap = px * 0.45;
  const column = Math.max(px * 0.5, signWide) + gap;
  const all: (WordLine & { hang: number })[] = [];
  let at = 0;
  for (const [n, para] of paras.entries()) {
    const it = listed?.[n] ?? null, start = at + (it?.cut ?? 0), stop = at + para.trimEnd().length, hang = it ? it.deep * px * 1.1 + column : 0;
    let first = true;
    for (const [a, b] of breaks(text, Math.min(start, stop), stop, Math.max(1, wrap - hang), Math.max(1, w - hang), wide)) {
      const line: WordLine & { hang: number } = { from: a, to: b, x: 0, w: wide(a, b), segs: [], para: first ? n : -1, hang };
      if (it && first) { const look = chars?.[start] ?? "", sw = by(look)(it.sign); line.sign = { text: it.sign, look: it.kind === "check" ? "" : look, x: it.kind === "number" ? hang - gap - sw : hang - column, w: sw, ...(it.kind === "check" ? { check: true } : {}) }; }
      all.push(line);
      first = false;
    }
    at += para.length + 1;
  }

  // Lines that do not fit are left out, and the last one shown ends in "…", so nothing reads as the whole of it. A text box is cut off at its foot.
  const total = all.length, fits = kind === "text" ? total : Math.max(1, Math.floor(h / step + 0.1)), lines = all.slice(0, fits);
  let more: Seg | undefined;
  const last = lines[lines.length - 1];
  if (total > lines.length && last) {
    const key = chars?.[Math.max(last.from, last.to - 1)] ?? "", dots = by(key)("…");
    while (last.to > last.from && (last.w + dots > wrap - last.hang || /\s/.test(text[last.to - 1] ?? ""))) { last.to = Math.max(last.from, wholeLetters(text, last.to - 1)); last.w = wide(last.from, last.to); }
    more = { text: "…", look: key, x: last.w, w: dots };
    last.w += dots;
  }
  const block = Math.max(0, ...lines.map((l) => l.hang + l.w)), startAt = (width: number) => room.x + (align === "left" ? 0 : align === "right" ? wrap - width : (wrap - width) / 2);
  const left = listed ? startAt(block) : room.x, leftward = !listed && runsLeftward(text);
  for (const l of lines) {
    const x = listed ? left : startAt(l.w);
    l.x = x + l.hang;
    if (l.sign) l.sign.x += x;
    let to = l.x;
    for (const r of runs(l.from, l.to)) { const rw = by(r.look)(r.text); l.segs.push({ ...r, x: to, w: rw }); to += rw; }
    if (more && l === last) l.segs.push({ ...more, x: l.x + more.x });
    // Words from right to left: the first run stands at the right end of the line, and each next one to the left of it.
    if (leftward) for (const s of l.segs) s.x = l.x + l.w - (s.x - l.x) - s.w;
  }
  const tall = lines.length * step, spare = Math.max(0, h - tall);
  const top = place === "middle" ? (kind === "text" ? spare : h - tall) / 2 : place === "top" ? Math.min(room.top, spare) : spare - Math.min(room.bottom, spare);
  return { lines, total, top, step, left, wrap, side: room.x, leftward };
}

/** Where a paragraph breaks: `wrapLines` (textLayout.ts) on a stretch of the text, so that each line knows which letters it has. */
function breaks(text: string, from: number, to: number, width: number, edge: number, wide: (a: number, b: number) => number): [number, number][] {
  const out: [number, number][] = [];
  const trimEnd = (a: number, b: number) => { while (b > a && /\s/.test(text[b - 1] ?? "")) b--; return b; };
  let a = from, b = from;
  for (const word of text.slice(from, to).split(/(\s+)/)) {
    const next = b + word.length;
    if (b > a && wide(a, next) > width) {
      if (text.slice(a, b).trim()) out.push([a, trimEnd(a, b)]);
      a = b + (word.length - word.trimStart().length);
    }
    b = next;
    while (wide(a, b) > edge) {
      let lo = 0, hi = b - a;
      while (lo < hi) { const n = Math.ceil((lo + hi) / 2); if (wide(a, a + n) <= width) lo = n; else hi = n - 1; }
      lo = wholeLetters(text, a + lo) - a;
      if (lo < 3) break;
      out.push([a, a + lo]);
      a += lo;
    }
  }
  out.push([a, b]);
  return out;
}

/** The letter of the words nearest a point in the box, for the caret. */
export function letterAt(text: string, words: Words, look: WordLook | null | undefined, measure: Measure, at: { x: number; y: number }): number {
  const line = words.lines[Math.min(words.lines.length - 1, Math.max(0, Math.floor((at.y - words.top) / words.step)))];
  if (!line) return text.length;
  let best = line.from, gap = Infinity, i = line.from;
  const { leftward } = words;
  for (const s of line.segs) {
    const l = readLook(s.look), m = inFace(measure, { bold: l.b, italic: l.i, font: look?.font });
    for (let k = 0; k <= s.text.length; k++) { if (wholeLetters(s.text, k) !== k) continue; const d = Math.abs(s.x + (leftward ? s.w - m(s.text.slice(0, k)) : m(s.text.slice(0, k))) - at.x); if (d < gap && i + k <= line.to) { gap = d; best = i + k; } }
    i += s.text.length;
  }
  return best;
}

/** The lines `from` to `to` of `text` touch, as [start, end) of each. */
function linesOver(text: string, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const l of text.split("\n")) { if (at <= to && at + l.length >= from) out.push([at, at + l.length]); at += l.length + 1; }
  return out;
}
/** The kind of list all the lines with words from `from` to `to` are in, or null. */
export function listNow(kind: string, text: string, from = 0, to = text.length): ListKind | null {
  const kinds = new Set(linesOver(text, from, to).flatMap(([a, b]) => { const l = text.slice(a, b), it = itemOf(l, kind === "sticky"); return l.trim() ? [it && it.kind !== "check" ? it.kind : null] : []; }));
  const [only] = kinds;
  return kinds.size === 1 && only ? only : null;
}
/** One stretch of the words that becomes another. */
export interface Splice { from: number; to: number; put: string }
/** The changes that make the lines from `from` to `to` a list of this kind, or plain lines again, last first. A box, a dot or a number that was there makes way. */
export function listEdits(kind: string, text: string, list: ListKind | null, from = 0, to = text.length): Splice[] {
  const lines = linesOver(text, from, to), out: Splice[] = [], some = lines.some(([a, b]) => text.slice(a, b).trim());
  let n = 0;
  for (const [a, b] of lines) {
    const line = text.slice(a, b);
    if (!line.trim() && some) continue;
    const it = itemOf(line, kind === "sticky"), indent = it ? it.indent : line.length - line.trimStart().length;
    out.push({ from: a + indent, to: a + (it ? it.cut : indent), put: list === "bullet" ? "- " : list === "number" ? `${++n}. ` : "" });
  }
  return out.filter((e) => text.slice(e.from, e.to) !== e.put).reverse();
}
export const spliced = (text: string, edits: readonly Splice[]): string => edits.reduce((t, e) => t.slice(0, e.from) + e.put + t.slice(e.to), text);

/** Enter at `at` in a list: the next line starts with its dot or its number, and on an item with nothing in it the list ends. Null for any other line. */
export function nextListItem(text: string, from: number, to: number): Splice | null {
  const a = text.lastIndexOf("\n", from - 1) + 1, stop = text.indexOf("\n", from), line = text.slice(a, stop < 0 ? undefined : stop);
  const m = /^([ \t]*)(?:([-*•])|(\d{1,3})([.)]))([ \t]+)(?!\[[ xX]?\] )/.exec(line);
  if (!m || from - a < m[0].length) return null;
  if (from === to && !line.slice(m[0].length).trim()) return { from: a, to: a + line.length, put: "" };
  return { from, to, put: `\n${m[1] ?? ""}${m[2] ?? `${Number(m[3]) + 1}${m[4]}`} ` };
}
