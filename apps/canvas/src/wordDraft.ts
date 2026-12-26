// The words being typed on a shape and how each letter looks, while they are typed: the field (WordsField.tsx, or the plain text
// field in BoardView.tsx) holds the words, and this holds the looks beside them, the letters picked, and the steps back. Styles
// chosen here are kept when the typing ends, in the same write as the words (usePointerInput.ts `writeWords`), so both are one undo step.
import { useEffect, useRef, useState } from "preact/hooks";
import type { BoxShape, ShapeId } from "./model";
import { listIn, listNow, type ListKind } from "./wordLayout";
import { listed } from "./wordOps";
import { carryLooks, changed, looksIn, looksOf, marksFor, restyled, typedLooks, type Look, type LookChange, type LooksNow, type Mark, type TextMarks } from "./wordStyle";

/** The looks of the words in the field, for whoever writes them: the last ones told, for one shape. */
let held: { id: ShapeId; text: string; chars: readonly Look[] | null } | null = null;
/**
 * The marks to write with `typed` on shape `id`, of which `kept` is what stays (an empty item at the end is let go). Null when the
 * field told of none for these words, or they are the ones the shape has.
 */
export function typedMarks(id: ShapeId, typed: string, kept: string, s: BoxShape): { textMarks: TextMarks | undefined } | null {
  if (held?.id !== id || held.text !== typed) return null;
  const textMarks = marksFor(kept, held.chars?.slice(0, kept.length) ?? null);
  if (!textMarks && s.textMarks === undefined) return null;
  return JSON.stringify(textMarks) === JSON.stringify(s.textMarks) ? null : { textMarks };
}

/** The words being typed on shape `id` as last told, before the field may show them. */
export const wordsOf = (id: string | undefined): string | undefined => (held && held.id === id ? held.text : undefined);

interface Step { text: string; chars: readonly Look[] | null; from: number; to: number }
/** Letters typed one after another within this long are one step back. */
const ONE_STEP_MS = 800;
const MOST_STEPS = 200;

export interface WordDraft {
  /** The field that shows each letter in its own look takes over from the plain one: for marks on some words, for a list, and once a look was chosen here. */
  rich: boolean;
  chars: readonly Look[] | null;
  /** The words of now, also between a change and the field showing it. */
  text(): string;
  /** The look all letters share, and the next will have, for the plain field. */
  whole: Look;
  /** How the picked letters look, or the ones typed next. */
  now: LooksNow & { list: ListKind | null };
  /** Where the caret goes once the field shows the words of now; asked for once. */
  aim(): { from: number; to: number } | null;
  /** The picked letters moved. */
  picked(from: number, to: number): void;
  /** The same, told while the words change: nothing is shown anew for it. */
  at(from: number, to: number): void;
  /** `from` to `to` becomes `put`, with the caret after it, or at `caret`. */
  edit(from: number, to: number, put: string, caret?: number): void;
  /** The words as the browser left them, where it edited them itself (an input method). */
  took(text: string, caret: number): void;
  change(c: { mark: Mark } | LookChange | { list: ListKind }): void;
  back(): void;
  again(): void;
}

/** `editing`: the shape typed in, when its words can have a look. `draft`, `setDraft`: its words so far. */
export function useWordDraft(id: ShapeId | null, shape: BoxShape | undefined, draft: string, setDraft: (text: string) => void): WordDraft {
  const [, paint] = useState(0);
  const own = useRef<{ id: ShapeId | null; text: string; chars: readonly Look[] | null; next: Look | null; base: Look; from: number; to: number; aim: { from: number; to: number } | null; rich: boolean; past: Step[]; ahead: Step[]; at: number; /** The words the app last showed: an older showing of them is not a change. */ shown: string }>();
  if (!own.current || own.current.id !== id) {
    const text = shape?.text ?? "", chars = shape ? looksOf(shape) : null;
    own.current = { id, text, chars, next: null, base: "", from: text.length, to: text.length, aim: null, rich: false, past: [], ahead: [], at: 0, shown: text };
  }
  const o = own.current, kind = shape?.kind ?? "rect";
  if (id && draft !== o.shown) {
    o.shown = draft;
    if (draft !== o.text) {
      // Typed in the plain field, or put there by the app: the letters that stay keep their look.
      o.chars = o.chars ? carryLooks(o.text, draft, o.chars, true) : o.base || o.next ? new Array<Look>(draft.length).fill(o.next ?? o.base) : null;
      o.text = draft;
    }
  }
  if (o.chars?.length) o.base = o.chars[o.chars.length - 1] ?? "";
  else if (o.chars && !o.text) o.chars = null;
  const mixed = !!o.chars && new Set(o.chars.filter((_, i) => o.text[i] !== "\n")).size > 1;
  if (id && shape && !o.rich && (mixed || listIn(kind, o.text))) { o.rich = true; o.aim ??= o.past.length || o.text !== (shape.text ?? "") ? { from: o.from, to: o.to } : null; }
  held = id && shape ? { id, text: o.text, chars: o.chars } : null;
  useEffect(() => () => { held = null; }, []);

  const step = (typing: boolean) => {
    const t = Date.now(), join = typing && o.past.length > 0 && t - o.at < ONE_STEP_MS;
    if (!join) o.past = [...o.past, { text: o.text, chars: o.chars, from: o.from, to: o.to }].slice(-MOST_STEPS);
    o.at = typing ? t : 0;
    o.ahead = [];
  };
  const put = (text: string, chars: readonly Look[] | null, from: number, to = from) => {
    Object.assign(o, { text, chars, from, to, aim: { from, to } });
    held = id ? { id, text, chars } : null;
    setDraft(text);
    paint((n) => n + 1);
  };
  const lookHere = (): LooksNow => {
    if (o.to > o.from) return looksIn(o.text, o.chars, o.from, o.to);
    const key = o.next ?? typedLooks(o.text, o.chars, o.from, o.from, 1, o.text ? undefined : o.base)[o.from] ?? "";
    return looksIn("x", [key]);
  };
  const go = (list: "past" | "ahead", other: "past" | "ahead") => {
    const s = o[list][o[list].length - 1];
    if (!s) return;
    o[list] = o[list].slice(0, -1);
    o[other] = [...o[other], { text: o.text, chars: o.chars, from: o.from, to: o.to }];
    o.at = 0; o.next = null;
    put(s.text, s.chars, s.from, s.to);
  };
  const edit = (from: number, to: number, text: string, caret = from + text.length) => {
    if (from === to && !text) return;
    step(text.length === 1 && text !== "\n");
    const key = o.next ?? (o.text ? undefined : o.base), chars = o.chars || key ? typedLooks(o.text, o.chars, from, to, text.length, key) : null;
    o.next = null;
    put(o.text.slice(0, from) + text + o.text.slice(to), chars, caret);
  };
  return {
    rich: o.rich, chars: o.chars, text: () => o.text, whole: mixed ? "" : (o.chars?.[0] ?? (o.text ? "" : o.next ?? o.base)),
    now: { ...lookHere(), list: listNow(kind, o.text, o.from, o.to) },
    aim: () => { const a = o.aim; o.aim = null; return a; },
    picked: (from, to) => {
      if (from === o.from && to === o.to) return;
      o.from = from; o.to = to; o.next = null; o.at = 0;
      paint((n) => n + 1);
    },
    at: (from, to) => { o.from = from; o.to = to; o.next = null; },
    edit,
    took: (text, caret) => {
      if (text === o.text) return;
      step(true);
      const chars = o.chars ? carryLooks(o.text, text, o.chars, true) : null;
      o.next = null;
      put(text, chars, caret);
    },
    change: (c) => {
      o.rich = true;
      if ("list" in c) {
        step(false);
        const made = listed(kind, o.text, o.chars, listNow(kind, o.text, o.from, o.to) === c.list ? null : c.list, o.from, o.to);
        put(made.text, made.chars, made.at(o.from), made.at(o.to));
        return;
      }
      const look: LookChange = "mark" in c ? { mark: c.mark, on: !lookHere().marks[c.mark] } : c;
      if (o.to > o.from) { step(false); put(o.text, restyled(o.text, o.chars, o.from, o.to, look), o.from, o.to); return; }
      // Nothing picked: it is for the letters typed next.
      const here = o.next ?? typedLooks(o.text, o.chars, o.from, o.from, 1, o.text ? undefined : o.base)[o.from] ?? "";
      o.next = changed(here, look);
      o.aim = { from: o.from, to: o.to };
      paint((n) => n + 1);
    },
    back: () => go("past", "ahead"), again: () => go("ahead", "past"),
  };
}
