// The changes a person makes to how words look (wordStyle.ts), for whole shapes: from the bar over the selection, the keys, the
// right-click menu and the command menu, all as one list of ops. Words chosen inside a shape are changed in the field they are
// typed in (WordsField.tsx), by the same rules. Pure.
import { isLocked } from "./layerFlags";
import { letterKey } from "./letterKey";
import { isBox, type BoxShape, type Doc, type DocOp, type ShapeId } from "./model";
import { grows, heightFor, type Measure } from "./textFit";
import { textPx } from "./textLayout";
import { LEAST, sizable, sizeWords, type SizeChoice } from "./textSize";
import { listEdits, listNow, spliced, type ListKind } from "./wordLayout";
import {
  alignOf, fontOfWords, looksIn, looksOf, marksFor, placeOf, restyled, typedLooks, usualAlign, usualPlace, wordLook,
  type Align, type Ink, type Look, type LookChange, type Mark, type Place, type TextFont,
} from "./wordStyle";

/** One choice, as a button or a command makes it. A mark or a list that every shape has already is taken off. */
export type WordChange =
  | { mark: Mark } | { ink: Ink | null } | { align: Align } | { place: Place } | { font: TextFont | null } | { list: ListKind } | { size: SizeChoice } | { clear: true };

/** Whether this shape's words can have a look: they are its own (textSize.ts `sizable`), and it is no line. */
export const wordy = (s: Parameters<typeof sizable>[0]): s is BoxShape => sizable(s) && isBox(s) && s.kind !== "table";
export const wordyIn = (doc: Doc, ids: readonly ShapeId[]): ShapeId[] => ids.filter((id) => wordy(doc.get(id)) && !isLocked(doc.get(id)));

/** How the words of these shapes look now, for the buttons: undefined where they differ. */
export interface WordsNow { marks: Record<Mark, boolean>; ink?: Ink | null | undefined; align?: Align | undefined; place?: Place | undefined; font?: TextFont | null | undefined; list?: ListKind | null | undefined; plain: boolean }
export function wordsNow(doc: Doc, ids: readonly ShapeId[]): WordsNow | null {
  const all = ids.map((id) => doc.get(id)).filter(wordy);
  if (!all.length) return null;
  const same = <T,>(of: (s: BoxShape) => T): T | undefined => { const seen = new Set(all.map(of)), [only] = seen; return seen.size === 1 ? only : undefined; };
  const looks = all.map((s) => looksIn(s.text ?? "", looksOf(s)));
  const marks = { b: true, i: true, u: true, s: true };
  for (const l of looks) for (const m of ["b", "i", "u", "s"] as const) marks[m] &&= l.marks[m];
  const inks = new Set(looks.map((l) => ("ink" in l ? l.ink : undefined))), [ink] = inks;
  return {
    marks, ink: inks.size === 1 ? ink : undefined, align: same((s) => alignOf(s) ?? usualAlign(s.kind)), place: same((s) => placeOf(s) ?? usualPlace(s.kind)),
    font: same((s) => fontOfWords(s) ?? null), list: same((s) => listNow(s.kind, s.text ?? "")), plain: all.every((s) => !wordLook(s)),
  };
}

/** What `text` and its looks become when the lines from `from` to `to` are made a list, or plain lines again. */
export function listed(kind: string, text: string, chars: readonly Look[] | null, list: ListKind | null, from = 0, to = text.length): { text: string; chars: Look[] | null; at: (i: number) => number } {
  const edits = listEdits(kind, text, list, from, to);
  let now = chars, words = text;
  for (const e of edits) { if (now) now = typedLooks(words, now, e.from, e.to, e.put.length, now[e.to] ?? ""); words = spliced(words, [e]); }
  // Where a place in the words is afterwards: after what was put in front of it.
  const at = (i: number) => edits.reduce((n, e) => (i >= e.to ? n + e.put.length - (e.to - e.from) : i > e.from ? n + e.put.length - (i - e.from) : n), i);
  return { text: words, chars: now as Look[] | null, at };
}

/** What one shape's fields become, or null when it looks like that already. `on`: the mark or the list goes on, or off. */
function patchOf(s: BoxShape, c: WordChange, on: boolean): Partial<BoxShape> | null {
  const text = s.text ?? "";
  // Only what differs is written, and a field that goes back to the usual is taken off the shape.
  const put = (key: "textAlign" | "textPlace" | "textFont" | "textSize", v: string | undefined) => (s[key] === v ? null : ({ [key]: v } as Partial<BoxShape>));
  if ("align" in c) return put("textAlign", c.align === usualAlign(s.kind) ? undefined : c.align);
  if ("place" in c) return put("textPlace", c.place === usualPlace(s.kind) ? undefined : c.place);
  if ("size" in c) return put("textSize", c.size === "normal" ? undefined : c.size);
  if ("font" in c) return put("textFont", c.font ?? undefined);
  if ("list" in c) {
    const made = listed(s.kind, text, looksOf(s), on ? c.list : null);
    return made.text === text ? null : { text: made.text, ...(s.textMarks === undefined ? {} : { textMarks: marksFor(made.text, made.chars) }) } as Partial<BoxShape>;
  }
  if ("clear" in c) {
    const out = Object.fromEntries((["textMarks", "textAlign", "textPlace", "textFont"] as const).flatMap((k) => (s[k] === undefined ? [] : [[k, undefined]])));
    return Object.keys(out).length ? out as Partial<BoxShape> : null;
  }
  const change: LookChange = "mark" in c ? { mark: c.mark, on } : c, marks = marksFor(text, restyled(text, looksOf(s), 0, text.length, change));
  return JSON.stringify(marks) === JSON.stringify(s.textMarks) ? null : { textMarks: marks } as Partial<BoxShape>;
}

/** The change for each of these shapes, by whether all of them have the mark or the list already. */
export function wordPatch(doc: Doc, ids: readonly ShapeId[], c: WordChange): { patch: (s: BoxShape) => Partial<BoxShape> | null; on: boolean } {
  const now = wordsNow(doc, ids), on = "mark" in c ? !now?.marks[c.mark] : "list" in c ? now?.list !== c.list : true;
  return { patch: (s) => patchOf(s, c, on), on };
}

/** The updates that make `c` so for these shapes. A note and a text box make room for wider words, and one that only just held its words follows them back. */
export function wordOps(doc: Doc, ids: readonly ShapeId[], c: WordChange, measure: (px: number) => Measure, { patch: change, typing = false }: { patch: (s: BoxShape) => Partial<BoxShape> | null; typing?: boolean } = wordPatch(doc, wordyIn(doc, ids), c)): DocOp[] {
  const ops: DocOp[] = [];
  // While a shape is typed in, it may have no words yet.
  for (const id of new Set(typing ? ids : wordyIn(doc, ids))) {
    const s = doc.get(id), patch = isBox(s) ? change(s) : null;
    if (!isBox(s) || !patch) continue;
    if (grows(s.kind)) {
      const next = { ...s, ...patch } as BoxShape, tall = (of: BoxShape, least: number) => heightFor(of.kind, of.text ?? "", of.w, least, measure(textPx(of)), textPx(of), wordLook(of));
      const least = tall(s, 0) === s.h ? Math.min(s.h, LEAST[s.kind as "sticky" | "text"](s)) : s.h, h = tall(next, least);
      if (h !== s.h) patch.h = h;
    }
    ops.push({ op: "update", id, patch });
  }
  return ops;
}

export const MARK_NAME: Record<Mark, string> = { b: "Bold", i: "Italic", u: "Underline", s: "Strikethrough" };
export const INK_NAME: Record<Ink, string> = { muted: "Grey", danger: "Red", warn: "Yellow", ok: "Green", progress: "Blue", private: "Purple" };
export const ALIGN_NAME: Record<Align, string> = { left: "Left", center: "Centre", right: "Right" };
export const PLACE_NAME: Record<Place, string> = { top: "Top", middle: "Middle", bottom: "Bottom" };
export const FONT_NAME: Record<TextFont, string> = { serif: "Serif", hand: "Handwritten", mono: "Typewriter" };
export const LIST_NAME: Record<ListKind, string> = { bullet: "Bulleted list", number: "Numbered list" };
/** The keys, as Notes has them. */
export const MARK_KEYS: Record<Mark, string> = { b: "Mod+B", i: "Mod+I", u: "Mod+U", s: "Mod+Shift+X" };
export const LIST_KEYS: Record<ListKind, string> = { bullet: "Mod+Shift+8", number: "Mod+Shift+7" };

/** The change a key press asks for, if any. Digits by the key's place, as Shift makes them another sign on most keyboards. */
export function wordKeyOf(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): { mark: Mark } | { list: ListKind } | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const k = letterKey(e);
  if (!e.shiftKey) return k === "b" || k === "i" || k === "u" ? { mark: k } : null;
  if (k === "x") return { mark: "s" };
  if (e.code === "Digit8" || k === "8") return { list: "bullet" };
  return e.code === "Digit7" || k === "7" ? { list: "number" } : null;
}

/** "Sticky note is bold now." and "3 shapes: bold off." Said to screen readers. */
export function wordsSaid(names: readonly string[], c: WordChange, on: boolean): string {
  const what = names.length === 1 ? `Text in ${names[0]}` : `Text in ${names.length} shapes`;
  if ("mark" in c) return `${what}: ${MARK_NAME[c.mark].toLowerCase()} ${on ? "on" : "off"}.`;
  if ("list" in c) return `${what}: ${LIST_NAME[c.list].toLowerCase()} ${on ? "on" : "off"}.`;
  if ("ink" in c) return `${what}: ${c.ink ? INK_NAME[c.ink].toLowerCase() : "usual colour"}.`;
  if ("align" in c) return `${what}: ${ALIGN_NAME[c.align].toLowerCase()}.`;
  if ("place" in c) return `${what}: ${PLACE_NAME[c.place].toLowerCase()}.`;
  if ("font" in c) return `${what}: ${c.font ? FONT_NAME[c.font].toLowerCase() : "usual font"}.`;
  return "size" in c ? sizeWords(names, c.size) : `${what} is plain now.`;
}
