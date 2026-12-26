// "Format the words you choose" (labs, `labsFormat`): one line of a note read as the preview reads it (../inline.ts), as the
// words a person sees and what is on them, each with its place in the text. No view: the edits built on it are in model.ts.
import { INLINE_RE, trimBareLinkTail } from "../inline";

/** What can be on words, one bit each. */
export const BOLD = 1, ITALIC = 2, STRIKE = 4, CODE = 8;

/** A run of words with the same things on them. A link, a tag or an address is one piece: it is never cut in two. */
export interface Leaf {
  kind: "text" | "code" | "link" | "note" | "picture" | "url" | "tag";
  /** Its own stretch of the text, a link's brackets and address included. */
  from: number; to: number;
  /** The words a person sees in it. */
  at: number; end: number;
  bits: number;
  /** Where a link goes: its address, or the title of a note. */
  target?: string;
  /** The words of a link, which can have marks of their own. */
  kids?: Leaf[];
}
/** A pair of marks: `from`..`to` with them, `at`..`end` between them. */
export interface Span { bit: number; from: number; to: number; at: number; end: number; top: boolean }
export interface Line { leaves: Leaf[]; spans: Span[] }

const TAG_TRAIL = /[/-]+$/;

export function parse(text: string): Line {
  const spans: Span[] = [];
  const read = (from: number, to: number, bits: number, top: boolean): Leaf[] => {
    const out: Leaf[] = [], src = text.slice(from, to);
    const add = (a: number, b: number, more: Partial<Leaf> = {}) => { if (b > a) out.push({ kind: "text", from: a, to: b, at: a, end: b, bits, ...more }); };
    /** `a`..`b` without the space around it, or as it is when it is all space. */
    const words = (a: number, b: number): { at: number; end: number } => {
      const s = text.slice(a, b), t = s.trim(), lead = t ? s.indexOf(t) : 0;
      return { at: a + lead, end: a + lead + (t || s).length };
    };
    let done = from;
    for (const m of src.matchAll(INLINE_RE)) {
      const i = from + (m.index ?? 0), end = i + m[0].length;
      add(done, i);
      done = end;
      const pair = (inner: string, bit: number) => {
        const side = (m[0].length - inner.length) / 2, span = { bit, from: i, to: end, at: i + side, end: end - side, top };
        spans.push(span);
        out.push(...read(span.at, span.end, bits | bit, false));
      };
      if (m[1] !== undefined) add(i, end, { kind: "code", bits: bits | CODE, ...words(i + m[1].length, end - m[1].length) });
      else if (m[3] !== undefined) {
        const a = i + 2, b = a + m[3].length;
        add(i, end, { kind: "note", target: m[3].trim(), ...(m[4] === undefined ? words(a, b) : words(b + 1, end - 2)) });
      } else if (m[5] !== undefined) {
        const picture = m[0].startsWith("!"), a = i + (picture ? 2 : 1), b = a + m[5].length, target = m[6] ?? "";
        const leaf: Partial<Leaf> = { kind: picture ? "picture" : "link", target, at: m[5] ? a : b + 2, end: m[5] ? b : end - 1 };
        add(i, end, m[5] && !picture ? { ...leaf, kids: read(a, b, 0, false) } : leaf);
      } else if (m[7] !== undefined) pair(m[7], BOLD);
      else if (m[8] !== undefined) pair(m[8], STRIKE);
      else if (m[9] !== undefined) pair(m[9], ITALIC);
      else if (m[10] !== undefined) {
        const stop = i + trimBareLinkTail(m[10]).length;
        add(i, stop, { kind: "url", target: text.slice(i, stop) });
        add(stop, end);
      } else if (m[12] !== undefined) {
        const a = i + (m[11] ?? "").length, b = a + 1 + m[12].replace(TAG_TRAIL, "").length;
        add(i, a);
        add(a, b, { kind: "tag" });
        add(b, end);
      } else if (m[13] !== undefined) pair(m[13], BOLD);
      else if (m[14] !== undefined) pair(m[14], ITALIC);
      // A formula is one piece, whatever stars and lines it holds.
      else if (m[16] !== undefined) add(i, end, { kind: "tag" });
    }
    add(done, to);
    return out;
  };
  const leaves = read(0, text.length, 0, true);
  return { leaves, spans };
}

/** One letter as it is read: what is on it, and where it goes when pressed. */
export interface Letter { bits: number; target: string; char: string }

/** The letters of `leaves` between `lo` and `hi`, spaces left out: whether a space is bold is nothing a person sees. */
export function letters(text: string, leaves: readonly Leaf[], lo = 0, hi = text.length, bits = 0, target = ""): Letter[] {
  const out: Letter[] = [];
  for (const leaf of leaves) {
    if (leaf.to <= lo || leaf.from >= hi) continue;
    const goes = leaf.kind === "link" || leaf.kind === "note" || leaf.kind === "picture" ? `${leaf.kind} ${leaf.target}` : target;
    if (leaf.kids) { for (const l of letters(text, leaf.kids, 0, text.length, bits | leaf.bits, goes)) out.push(l); continue; }
    for (const char of text.slice(Math.max(lo, leaf.at), Math.min(hi, leaf.end))) if (char.trim()) out.push({ bits: bits | leaf.bits, target: goes, char });
  }
  return out;
}

export const same = (a: readonly Letter[], b: readonly Letter[]): boolean =>
  a.length === b.length && a.every((x, i) => { const y = b[i]; return !!y && x.char === y.char && x.bits === y.bits && x.target === y.target; });

/** The words a person sees in a line, and where each letter of them is in the text. */
export function seen(text: string, leaves: readonly Leaf[]): { words: string; at: number[] } {
  let words = "";
  const at: number[] = [];
  const add = (list: readonly Leaf[]) => {
    for (const leaf of list) {
      if (leaf.kids) { add(leaf.kids); continue; }
      words += text.slice(leaf.at, leaf.end);
      for (let i = leaf.at; i < leaf.end; i++) at.push(i);
    }
  };
  add(leaves);
  return { words, at };
}
