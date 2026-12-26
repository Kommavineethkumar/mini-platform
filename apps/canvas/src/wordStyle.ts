// How the words of a shape look beside their size (textSize.ts): bold, italic, underlined or struck through, a colour, where they
// stand in the shape, and one of a few faces. The words themselves stay the shape's plain `text`, so search, Mermaid, copying as
// notes, the Agent and a Canvas that does not know these fields read what they always read.
//
// Four optional fields, so two people who change different ones both keep their change: `textMarks`, `textAlign`, `textPlace` and
// `textFont`. All are read leniently: a value this build does not know is the usual look, and the shape stands.
//
// `textMarks` on chosen words keeps the text it was made for beside its ranges. Words changed by something that knows nothing of
// it (an older Canvas, the Agent, a box ticked, a name typed in Layers) are compared with that text when they are read, so the
// marks stay on their words. Nothing has to be written for it, and every device reads the same. Pure.
import type { BoxShape } from "./model";

export type Mark = "b" | "i" | "u" | "s";
export const MARKS: readonly Mark[] = ["b", "i", "u", "s"];
/** The colours words can have beside the board's ink, by the names of the theme's own. */
export const INKS = ["muted", "danger", "warn", "ok", "progress", "private"] as const;
export type Ink = (typeof INKS)[number];
export type Align = "left" | "center" | "right";
export const ALIGNS: readonly Align[] = ["left", "center", "right"];
export type Place = "top" | "middle" | "bottom";
export const PLACES: readonly Place[] = ["top", "middle", "bottom"];
export type TextFont = "serif" | "hand" | "mono";
export const FONTS: readonly TextFont[] = ["serif", "hand", "mono"];

/**
 * The marks as a shape keeps them. `["all", marks, ink]`: every word looks like this. `["words", text, [from, to, marks, ink], …]`: the
 * ranges of `text` that do. A list, not an object: a room merges an object field by field, and a range means nothing beside another text.
 */
export type TextMarks = readonly ["all", string, string?] | readonly ["words", string, ...(readonly [number, number, string, string?])[]];

/** How one letter looks, as a word that can be compared: its marks in order and its colour, "bi|danger"; "" is plain. */
export type Look = string;
export interface Looks { b: boolean; i: boolean; u: boolean; s: boolean; ink?: Ink }

const isInk = (v: unknown): v is Ink => (INKS as readonly unknown[]).includes(v);
export function lookKey(l: Partial<Looks>): Look {
  const m = MARKS.filter((k) => l[k]).join("");
  return l.ink ? `${m}|${l.ink}` : m;
}
const looks = new Map<Look, Looks>();
export function readLook(key: Look): Looks {
  let l = looks.get(key);
  if (!l) {
    const [m = "", ink] = key.split("|");
    l = { b: m.includes("b"), i: m.includes("i"), u: m.includes("u"), s: m.includes("s"), ...(isInk(ink) ? { ink } : {}) };
    looks.set(key, l);
  }
  return l;
}
/** What was stored, as one of ours: letters this build does not know, and colours it does not have, are left out. */
const cleanKey = (marks: unknown, ink: unknown): Look => lookKey({ ...(typeof marks === "string" ? readLook(marks.split("|")[0] ?? "") : {}), ...(isInk(ink) ? { ink } : {}) });

// ------------------------------------------------------------------ the words changed since

const pieces = (t: string): string[] => t.match(/\s|[^\s]+/g) ?? [];
/** The most pieces of the old and the new words compared one by one; past that what lies between their ends is one change. */
const COMPARE = 400_000;

/** The parts of `was` that became parts of `now`: the letters between them are the same. */
function changes(was: string, now: string): { a0: number; a1: number; b0: number; b1: number }[] {
  const a = pieces(was), b = pieces(now);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail, same: [number, number][] = [];
  if (n && m && n * m <= COMPARE) {
    // The longest run of pieces both have, in order.
    const w = m + 1, t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[head + i] === b[head + j] ? (t[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(t[(i + 1) * w + j] ?? 0, t[i * w + j + 1] ?? 0);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[head + i] === b[head + j]) { same.push([head + i, head + j]); i++; j++; }
      else if ((t[(i + 1) * w + j] ?? 0) >= (t[i * w + j + 1] ?? 0)) i++; else j++;
    }
  }
  // Not one word is left of what there was: only letters at the two ends can still be the same, and spaces say nothing.
  const word = (p: string | undefined) => !!p?.trim();
  if (!a.slice(0, head).some(word) && !a.slice(a.length - tail).some(word) && !same.some(([i]) => word(a[i]))) {
    let x = 0, y = 0;
    while (x < was.length && x < now.length && was[x] === now[x]) x++;
    while (y < was.length - x && y < now.length - x && was[was.length - 1 - y] === now[now.length - 1 - y]) y++;
    return [{ a0: x, a1: was.length - y, b0: x, b1: now.length - y }];
  }
  const starts = (list: readonly string[]) => { const at = [0]; for (const p of list) at.push((at[at.length - 1] ?? 0) + p.length); return at; };
  const sa = starts(a), sb = starts(b), out: { a0: number; a1: number; b0: number; b1: number }[] = [];
  let i = head, j = head;
  for (const [x, y] of [...same, [a.length - tail, b.length - tail] as [number, number]]) {
    if (x > i || y > j) {
      let a0 = sa[i] ?? 0, a1 = sa[x] ?? 0, b0 = sb[j] ?? 0, b1 = sb[y] ?? 0;
      // A word with a letter more is that word: what its two versions share at each end stays.
      while (a0 < a1 && b0 < b1 && was[a0] === now[b0]) { a0++; b0++; }
      while (a1 > a0 && b1 > b0 && was[a1 - 1] === now[b1 - 1]) { a1--; b1--; }
      out.push({ a0, a1, b0, b1 });
    }
    i = x + 1; j = y + 1;
  }
  return out;
}

/** The look new letters take at `at`: that of the letters they replace, or else of the letter before them, as typing goes on. */
function lookAt(text: string, chars: readonly Look[], at: number, end: number): Look {
  if (end > at) return chars[at] ?? "";
  return at > 0 && text[at - 1] !== "\n" ? chars[at - 1] ?? "" : chars[at] ?? chars[at - 1] ?? "";
}

/** The look of words put between others by something that knows nothing of looks: that of a word they are part of, or of both sides. */
function lookBetween(was: string, chars: readonly Look[], at: number, end: number, put: string): Look {
  if (end > at || !/^\s/.test(put)) return lookAt(was, chars, at, end);
  const before = chars[at - 1] ?? "";
  return before === (chars[at] ?? "") ? before : "";
}

/** The looks of `was` on the words `now`: each letter that is still there keeps its own. `typing`: the change is a person's, letter by letter, who goes on in the look they were in. */
export function carryLooks(was: string, now: string, chars: readonly Look[], typing = false): Look[] {
  if (was === now) return [...chars];
  // Words that all look alike go on alike.
  if (chars.length && chars.every((c) => c === chars[0])) return new Array<Look>(now.length).fill(chars[0] ?? "");
  const out: Look[] = [], list = changes(was, now), [all] = list;
  // Other words altogether are plain ones.
  if (all && !typing && all.a0 === 0 && all.a1 === was.length) return new Array<Look>(now.length).fill("");
  let at = 0;
  for (const c of list) {
    out.push(...chars.slice(at, c.a0), ...new Array<Look>(c.b1 - c.b0).fill(typing ? lookAt(was, chars, c.a0, c.a1) : lookBetween(was, chars, c.a0, c.a1, now.slice(c.b0, c.b1))));
    at = c.a1;
  }
  out.push(...chars.slice(at));
  return out;
}

// ------------------------------------------------------------------ reading and writing the field

const read = new WeakMap<object, { text: string; chars: readonly Look[] | null }>();

/** How each letter of the shape's words looks, or null when all are plain. */
export function looksOf(s: { text?: string | undefined; textMarks?: unknown }): readonly Look[] | null {
  const m = s.textMarks, text = s.text ?? "";
  if (!Array.isArray(m)) return null;
  const known = read.get(m);
  if (known?.text === text) return known.chars;
  const chars = readMarks(m, text);
  read.set(m, { text, chars });
  return chars;
}
function readMarks(m: readonly unknown[], text: string): readonly Look[] | null {
  if (m[0] === "all") { const key = cleanKey(m[1], m[2]); return key ? new Array<Look>(text.length).fill(key) : null; }
  const [is, of, ...runs] = m;
  if (is !== "words" || typeof of !== "string") return null;
  const chars = new Array<Look>(of.length).fill("");
  for (const r of runs) {
    if (!Array.isArray(r)) return null;
    const [from, to, marks, ink] = r as unknown[];
    if (!Number.isInteger(from) || !Number.isInteger(to) || (from as number) < 0 || (to as number) > of.length || (from as number) >= (to as number)) return null;
    chars.fill(cleanKey(marks, ink), from as number, to as number);
  }
  const now = carryLooks(of, text, chars);
  return now.some(Boolean) ? now : null;
}

/** The marks to keep for `text` whose letters look like `chars`; nothing at all when they are plain. */
export function marksFor(text: string, chars: readonly Look[] | null): TextMarks | undefined {
  if (!chars?.length) return undefined;
  const seen = new Set<Look>();
  for (let i = 0; i < text.length; i++) if (text[i] !== "\n") seen.add(chars[i] ?? "");
  const [only] = seen;
  if (seen.size === 0 || (seen.size === 1 && !only)) return undefined;
  const tuple = (key: Look): [string, string?] => { const [marks = "", ink] = key.split("|"); return ink ? [marks, ink] : [marks]; };
  if (seen.size === 1 && only) return ["all", ...tuple(only)];
  const runs: [number, number, string, string?][] = [];
  // The end of a line has no look of its own: it goes with the letter before it, so a range over two lines is one.
  let from = 0, key = "";
  const end = (at: number) => { if (key && at > from) runs.push([from, at, ...tuple(key)]); };
  for (let i = 0; i < text.length; i++) {
    const k = text[i] === "\n" ? key : chars[i] ?? "";
    if (k !== key) { end(i); from = i; key = k; }
  }
  end(text.length);
  return ["words", text, ...runs];
}

// ------------------------------------------------------------------ changing

/** One change to how letters look. */
export type LookChange = { mark: Mark; on: boolean } | { ink: Ink | null } | { clear: true };
export const changed = (key: Look, c: LookChange): Look => {
  if ("clear" in c) return "";
  const { ink, ...marks } = readLook(key);
  if ("mark" in c) return lookKey({ ...marks, [c.mark]: c.on, ...(ink ? { ink } : {}) });
  return lookKey({ ...marks, ...(c.ink ? { ink: c.ink } : {}) });
};

/** The letters `from` to `to` with the change made. */
export function restyled(text: string, chars: readonly Look[] | null, from: number, to: number, c: LookChange): Look[] {
  const out = Array.from({ length: text.length }, (_, i) => chars?.[i] ?? "");
  for (let i = Math.max(0, from); i < Math.min(text.length, to); i++) out[i] = changed(out[i] ?? "", c);
  return out;
}

/** The looks after `from` to `to` of `text` became `put`: the new letters look like `key`, or go on as the words there were. */
export function typedLooks(text: string, chars: readonly Look[] | null, from: number, to: number, put: number, key?: Look): Look[] {
  const all = Array.from({ length: text.length }, (_, i) => chars?.[i] ?? "");
  return [...all.slice(0, from), ...new Array<Look>(put).fill(key ?? lookAt(text, all, from, to)), ...all.slice(to)];
}

/** What these letters have in common: a mark is on when every one has it; `ink` is null for the board's own and absent when they differ. */
export interface LooksNow { marks: Record<Mark, boolean>; ink?: Ink | null }
export function looksIn(text: string, chars: readonly Look[] | null, from = 0, to = text.length): LooksNow {
  const marks: Record<Mark, boolean> = { b: true, i: true, u: true, s: true }, inks = new Set<Ink | null>();
  let any = false;
  for (let i = from; i < to; i++) {
    if (/\s/.test(text[i] ?? "") && text.slice(from, to).trim()) continue;
    const l = readLook(chars?.[i] ?? "");
    any = true;
    for (const m of MARKS) if (!l[m]) marks[m] = false;
    inks.add(l.ink ?? null);
  }
  if (!any) return { marks: { b: false, i: false, u: false, s: false }, ink: null };
  const [ink] = inks;
  return { marks, ...(inks.size === 1 && ink !== undefined ? { ink } : {}) };
}

// ------------------------------------------------------------------ where the words stand, and their face

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => ((list as readonly unknown[]).includes(v) ? (v as T) : undefined);
/** Where the words stand and their face as the shape keeps them; undefined where it keeps nothing, or nothing this build knows. */
export const alignOf = (s: { textAlign?: unknown }): Align | undefined => oneOf(ALIGNS, s.textAlign);
export const placeOf = (s: { textPlace?: unknown }): Place | undefined => oneOf(PLACES, s.textPlace);
export const fontOfWords = (s: { textFont?: unknown }): TextFont | undefined => oneOf(FONTS, s.textFont);
/** Where the words of a kind stand when nothing else was chosen: a text box starts at its top left corner, any other shape has them in its middle. */
export const usualAlign = (kind: string): Align => (kind === "text" ? "left" : "center");
export const usualPlace = (kind: string): Place => (kind === "text" ? "top" : "middle");

/** All of how a shape's words look, as laying them out needs it (wordLayout.ts). */
export interface WordLook { chars: readonly Look[] | null; align?: Align | undefined; place?: Place | undefined; font?: TextFont | undefined }
/** The look of a shape's words, or of `text` typed over them; null when it is the usual one. */
export function wordLook(s: Pick<BoxShape, "kind" | "text" | "textMarks" | "textAlign" | "textPlace" | "textFont">, text = s.text ?? ""): WordLook | null {
  if (s.textMarks === undefined && s.textAlign === undefined && s.textPlace === undefined && s.textFont === undefined) return null;
  const chars = looksOf(text === s.text ? s : { text, textMarks: s.textMarks }), align = alignOf(s), place = placeOf(s), font = fontOfWords(s);
  const away = (align && align !== usualAlign(s.kind)) || (place && place !== usualPlace(s.kind));
  return chars || away || font ? { chars, align, place, font } : null;
}

/** The shape's marks as they belong to the words it has now: what a copy that leaves this board carries, so that no words taken out since go along. */
export const settledMarks = (s: { text?: string | undefined; textMarks?: unknown }): TextMarks | undefined => marksFor(s.text ?? "", looksOf(s));
