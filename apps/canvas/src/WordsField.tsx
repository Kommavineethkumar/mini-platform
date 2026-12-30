// The field that words with looks of their own are typed in: each letter as the board draws it, in the place the board draws it
// (wordLayout.ts), with a list's dots and numbers standing for the characters that make them. The browser moves the caret and picks
// letters; every edit it asks for is made on the plain words here, and the field is drawn from them again. While an input method
// is composing, the browser edits by itself and the words are read back from the field.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import { letterKey } from "./letterKey";
import { INK_TOKENS } from "./render";
import type { ShapeId } from "./model";
import { wholeLetters } from "./textLayout";
import { type WordDraft, wordsOf } from "./wordDraft";
import { familyOf, listIn, type Words } from "./wordLayout";
import { readLook, type Look, type TextFont } from "./wordStyle";

/** The look of a letter as the field shows it. */
export function lookStyle(key: Look, font?: TextFont): Record<string, string> {
  const l = readLook(key), line = [l.u ? "underline" : "", l.s ? "line-through" : ""].filter(Boolean).join(" ");
  return { ...(l.b ? { fontWeight: "700" } : {}), ...(l.i ? { fontStyle: "italic" } : {}), ...(line ? { textDecoration: line } : {}), ...(l.ink ? { color: `var(${INK_TOKENS[l.ink]})` } : {}), ...(font ? { fontFamily: familyOf(font, "") } : {}) };
}

/** How many letters of the words stand before a place in the field. */
export function lettersBefore(el: HTMLElement, node: Node, offset: number): number {
  const lines = [...el.childNodes];
  if (node === el) return lines.slice(0, offset).reduce((n, l) => n + (l.textContent?.length ?? 0) + 1, 0) - (offset >= lines.length && lines.length ? 1 : 0);
  let n = 0;
  for (const line of lines) {
    if (line !== node && !line.contains(node)) { n += (line.textContent?.length ?? 0) + 1; continue; }
    const r = el.ownerDocument.createRange();
    r.setStart(line, 0);
    r.setEnd(node, offset);
    return n + r.toString().length;
  }
  return Math.max(0, n - 1);
}
/** The place in the field after `at` letters. */
function placeAt(el: HTMLElement, at: number): [Node, number] {
  let left = at;
  for (const line of el.childNodes) {
    const long = line.textContent?.length ?? 0;
    if (left > long) { left -= long + 1; continue; }
    const walk = el.ownerDocument.createTreeWalker(line, 4 /* text */);
    let last: Node | null = null;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) { const n = t.textContent?.length ?? 0; if (left <= n) return [t, left]; left -= n; last = t; }
    return last ? [last, last.textContent?.length ?? 0] : [line, 0];
  }
  return [el, el.childNodes.length];
}
export function pickedIn(el: HTMLElement): { from: number; to: number } | null {
  const s = el.ownerDocument.getSelection();
  if (!s?.anchorNode || !s.focusNode || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return null;
  const a = lettersBefore(el, s.anchorNode, s.anchorOffset), b = lettersBefore(el, s.focusNode, s.focusOffset);
  return { from: Math.min(a, b), to: Math.max(a, b) };
}
export function pickIn(el: HTMLElement, from: number, to: number): void {
  const s = el.ownerDocument.getSelection();
  if (!s) return;
  const [a, i] = placeAt(el, from), [b, j] = to === from ? [a, i] : placeAt(el, to);
  s.setBaseAndExtent(a, i, b, j);
}
export const wordsIn = (el: HTMLElement): string => [...el.childNodes].map((l) => l.textContent ?? "").join("\n");

/** The words in the field a shape is typed in, the plain one or this one, and which of them are picked. */
export const typedIn = (el: HTMLElement): string => (el instanceof HTMLTextAreaElement ? el.value : wordsOf(el.dataset.shape) ?? wordsIn(el));
export const pickedOf = (el: HTMLElement): { from: number; to: number } | null => (el instanceof HTMLTextAreaElement ? { from: el.selectionStart, to: el.selectionEnd } : pickedIn(el));

/** Where the list mark of the line that holds `at` ends, when `at` is before that: a caret does not stand among the characters a dot is drawn for. */
export function pastSign(kind: string, text: string, at: number): { line: number; start: number; end: number } | null {
  const list = listIn(kind, text, true);
  if (!list) return null;
  const line = text.slice(0, at).split("\n").length - 1, start = text.lastIndexOf("\n", at - 1) + 1, it = list[line];
  return it ? { line, start: start + it.indent, end: start + it.cut } : null;
}

export interface WordsFieldProps {
  id: ShapeId;
  kind: string; text: string; words: WordDraft; laid: Words; zoom: number; font?: TextFont | undefined;
  style: JSX.CSSProperties; placeholder?: string | undefined;
  /** The field, for whoever sizes and focuses it. */
  hold(el: HTMLElement | null): void;
  /** Where the caret goes when the field opens on words that were there, or null for after them. */
  first(text: string): number | null;
  onDone(text: string): void;
  onKey(e: KeyboardEvent, field: HTMLElement): void;
  onPasted?(text: string): void;
}

export function WordsField(p: WordsFieldProps) {
  const ref = useRef<HTMLDivElement>(null), composing = useRef(false), live = useRef(p);
  live.current = p;
  const drawn = useRef("");
  /** The field from the words: a block a line, a span a look. Left alone while it already shows them. */
  const draw = (el: HTMLDivElement) => {
    const { text, words: { chars }, laid, zoom, kind, font } = live.current, list = listIn(kind, text, true), doc = el.ownerDocument;
    const key = JSON.stringify([text, chars && [...chars], font, laid.lines.map((l) => [l.para, l.x, l.sign?.x, l.sign?.text]), laid.left, laid.side, laid.wrap, zoom]);
    if (key === drawn.current && wordsIn(el) === text) return false;
    drawn.current = key;
    let at = 0;
    const lines = text.split("\n").map((para, n) => {
      const line = doc.createElement("div"), first = laid.lines.find((l) => l.para === n), it = list?.[n];
      if (list) {
        // Lines of a list stand under each other, as wide as the board lets them be before they wrap.
        const inset = (first?.x ?? laid.left) - laid.side;
        Object.assign(line.style, { textAlign: "left", marginLeft: `${inset * zoom}px`, width: `${Math.max(1, laid.wrap - (first ? first.x - laid.left : 0)) * zoom}px` });
      }
      const add = (to: HTMLElement, a: number, b: number) => {
        for (let i = a; i < b;) {
          const look = chars?.[i] ?? "";
          let j = i + 1;
          while (j < b && (chars?.[j] ?? "") === look) j++;
          const span = doc.createElement("span");
          Object.assign(span.style, lookStyle(look));
          span.textContent = text.slice(i, j);
          to.append(span);
          i = j;
        }
      };
      const cut = it && first?.sign ? at + it.cut : at;
      if (cut > at && first?.sign) {
        const sign = doc.createElement("span"), wide = (first.x - first.sign.x) * zoom;
        sign.className = "word-sign";
        sign.setAttribute("data-sign", first.sign.text);
        Object.assign(sign.style, { ...lookStyle(first.sign.look), width: `${wide}px`, marginLeft: `${-wide}px` });
        sign.textContent = text.slice(at, cut);
        line.append(sign);
      }
      add(line, cut, at + para.length);
      if (!para || para.length === (it?.cut ?? -1)) line.append(doc.createElement("br"));
      at += para.length + 1;
      return line;
    });
    el.replaceChildren(...lines);
    return true;
  };
  // Before the field is focused below, so that not one key goes to the browser alone.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const before = (e: InputEvent) => {
      const { words, text, kind } = live.current, how = e.inputType;
      if (composing.current || e.isComposing || how === "insertCompositionText" || !e.cancelable) return;
      e.preventDefault();
      if (how === "historyUndo") { words.back(); return; }
      if (how === "historyRedo") { words.again(); return; }
      if (how === "formatBold" || how === "formatItalic" || how === "formatUnderline") { words.change({ mark: how === "formatBold" ? "b" : how === "formatItalic" ? "i" : "u" }); return; }
      if (how.startsWith("format")) return;
      const [r] = e.getTargetRanges?.() ?? [], sel = pickedIn(el) ?? { from: text.length, to: text.length };
      let { from, to } = r ? { from: lettersBefore(el, r.startContainer, r.startOffset), to: lettersBefore(el, r.endContainer, r.endOffset) } : sel;
      if (how.startsWith("delete")) {
        if (from === to && !r) { if (how.endsWith("Forward")) { to = Math.min(text.length, to + 1); while (to < text.length && wholeLetters(text, to) < to) to++; } else from = wholeLetters(text, from - 1); }
        // Back over a dot or a number takes the whole of it, and the line is a plain one.
        const sign = pastSign(kind, text, sel.from);
        if (sel.from === sel.to && sign && !how.endsWith("Forward") && sel.from === sign.end && from >= sign.start - 1 && from < sign.end) from = sign.start;
        words.edit(from, to, "");
        return;
      }
      const put = how === "insertParagraph" || how === "insertLineBreak" ? "\n" : e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
      if (put || to > from) words.edit(from, to, put.replace(/\r\n?/g, "\n"));
    };
    const took = () => { const at = pickedIn(el)?.to ?? 0; drawn.current = ""; live.current.words.took(wordsIn(el), at); };
    const input = () => took();
    const start = () => { composing.current = true; };
    const end = () => {
      const at = pickedIn(el)?.to ?? 0;
      composing.current = false;
      took();
      // The words were read while they were composed: only the looks are still to be drawn.
      if (live.current.text === wordsIn(el)) { draw(el); pickIn(el, at, at); }
    };
    const moved = () => {
      if (composing.current || doc.activeElement !== el) return;
      const at = pickedIn(el);
      if (!at) return;
      const { kind, text } = live.current, sign = at.from === at.to && wordsIn(el) === text ? pastSign(kind, text, at.from) : null;
      if (sign && at.from >= sign.start - 1 && at.from < sign.end && at.from >= text.lastIndexOf("\n", at.from - 1) + 1) { pickIn(el, sign.end, sign.end); live.current.words.picked(sign.end, sign.end); return; }
      live.current.words.picked(at.from, at.to);
    };
    el.addEventListener("beforeinput", before);
    el.addEventListener("input", input);
    el.addEventListener("compositionstart", start);
    el.addEventListener("compositionend", end);
    doc.addEventListener("selectionchange", moved);
    return () => {
      el.removeEventListener("beforeinput", before);
      el.removeEventListener("input", input);
      el.removeEventListener("compositionstart", start);
      el.removeEventListener("compositionend", end);
      doc.removeEventListener("selectionchange", moved);
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || composing.current) return;
    const doc = el.ownerDocument, opening = doc.activeElement !== el, was = opening ? null : pickedIn(el), again = draw(el), aim = p.words.aim();
    if (opening) {
      el.focus({ preventScroll: true });
      // Asked for once: where the press fell is told a single time.
      const first = aim ? 0 : p.first(p.text) ?? p.text.length, at = aim ?? { from: first, to: first };
      pickIn(el, at.from, at.to);
    } else if (aim) pickIn(el, aim.from, aim.to);
    else if (again && was) pickIn(el, was.from, was.to);
  });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a textarea shows all its words in one look
    <div class="text-edit words-field" role="textbox" dir={p.laid.leftward ? "rtl" : undefined} tabIndex={0} aria-multiline="true" aria-label="Text" contentEditable spellcheck data-shape={p.id} data-empty={p.text ? undefined : p.placeholder}
      style={{ ...p.style, ...(p.font ? { fontFamily: familyOf(p.font, "") } : {}) }} ref={(el) => { ref.current = el; p.hold(el); }}
      onBlur={() => p.onDone(live.current.words.text())}
      onPaste={(e) => {
        const text = e.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n");
        e.preventDefault();
        if (!text) return;
        const at = pickedIn(e.currentTarget) ?? { from: p.text.length, to: p.text.length };
        p.words.edit(at.from, at.to, text);
        p.onPasted?.(text);
      }}
      onKeyDown={(e) => {
        if (composing.current || e.isComposing || e.keyCode === 229) return;
        const mod = e.metaKey || e.ctrlKey, k = letterKey(e);
        if (mod && !e.altKey && (k === "z" || k === "y")) { e.preventDefault(); if (k === "y" || e.shiftKey) p.words.again(); else p.words.back(); return; }
        const el = e.currentTarget, at = pickedIn(el), sign = e.key === "ArrowLeft" && !mod && !e.shiftKey && at && at.from === at.to ? pastSign(p.kind, p.text, at.from) : null;
        // Left of the first letter of an item is the end of the line above, not the dot.
        if (sign && at?.from === sign.end) { e.preventDefault(); const up = p.text.lastIndexOf("\n", sign.end - 1); if (up >= 0) pickIn(el, up, up); return; }
        p.onKey(e, el);
      }} />
  );
}
