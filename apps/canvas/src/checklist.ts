// A checklist in a sticky note: a line that starts with "[] ", "[ ] " or "- [ ] " is drawn with a box, and a ticked one ("[x] ")
// with a tick. The note keeps the plain words as they were typed, so copying, lists and other apps read them as before; only
// the drawing and the exports show boxes. A press on a box writes that one mark. Pure.
import type { Box, Pt } from "./transform";
import { isBox, type Doc, type Shape, type ShapeId } from "./model";
import { isHidden } from "./layerFlags";
import { labelPad, LINE, textPx, wrapLines } from "./textLayout";
import { laidHere, layWords, type Measure } from "./wordLayout";
import { wordLook } from "./wordStyle";

const MARK = /^(\s*)(?:[-*] )?\[([ xX]?)\] (?=\S)/;
export const OPEN = "☐", DONE = "☑";
/** How wide a note is that a pasted checklist makes: an item of a few words stays on one line. */
export const LIST_WIDE = 240;
/** How small the words may be on screen for a box to be pressed, in pixels: under this it cannot be aimed at. */
const LEAST = 8;

/** The words of a note with a box in place of each mark, or null when it has no checklist. */
export function checkText(s: { kind: string; text?: string }): string | null {
  if (s.kind !== "sticky" || !s.text?.includes("[")) return null;
  let any = false;
  const out = s.text.split("\n").map((line) => line.replace(MARK, (_all, indent: string, mark: string) => { any = true; return `${indent}${mark.trim() ? DONE : OPEN} `; }));
  return any ? out.join("\n") : null;
}

/** The same words with the mark on line `n` ticked, or cleared when it was; null when that line has none. */
export function toggled(text: string, n: number): { text: string; done: boolean; item: string } | null {
  const lines = text.split("\n"), line = lines[n], m = line === undefined ? null : MARK.exec(line);
  if (line === undefined || !m) return null;
  const done = !m[2]?.trim(), head = m[0].replace(/\[[ xX]?\]/, done ? "[x]" : "[ ]");
  lines[n] = head + line.slice(m[0].length);
  return { text: lines.join("\n"), done, item: line.slice(m[0].length).trim() };
}

/** What a key typed in a note changes of its words: `from` to `to` become `put`, and the caret goes to `caret`. */
export interface CheckEdit { from: number; to: number; put: string; caret: number; /** A line that was ticked or cleared. */ ticked?: { item: string; done: boolean } }
/** A line with a mark, whether or not anything is written after it. */
const ITEM = /^(\s*(?:[-*] )?)\[([ xX]?)\] /;

/** Enter at `caret` in a checklist: the next line starts with its box, and on an item with nothing in it the list ends. Null for any other line. */
export function nextItem(text: string, start: number, end = start): CheckEdit | null {
  const at = text.lastIndexOf("\n", start - 1) + 1, stop = text.indexOf("\n", start), line = text.slice(at, stop < 0 ? undefined : stop), m = ITEM.exec(line);
  if (!m || start - at < m[0].length) return null;
  if (start === end && !line.slice(m[0].length).trim()) return { from: at, to: at + line.length, put: "", caret: at };
  // The new line is written the way this one is.
  const put = `\n${m[1] ?? ""}${m[2] ? "[ ]" : "[]"} `;
  return { from: start, to: end, put, caret: start + put.length };
}

/** The words as they are kept once the typing is over: an empty box waiting at the end of a list is let go. */
export function finishedList(text: string): string {
  const lines = text.split("\n");
  while (lines.length > 1 && /^\s*(?:[-*] )?\[[ xX]?\]\s*$/.test(lines[lines.length - 1] ?? "") && lines.slice(0, -1).some((l) => MARK.test(l))) lines.pop();
  return lines.length === text.split("\n").length ? text : lines.join("\n");
}

/** The same for a list with dots or numbers, in any shape: a dot or a number with nothing after it, waiting at the end, is let go. */
export function finishedWords(text: string): string {
  const lines = text.split("\n");
  while (lines.length > 1 && /^\s*(?:[-*•]|\d{1,3}[.)])\s+$/.test(lines[lines.length - 1] ?? "") && /^\s*(?:[-*•]|\d{1,3}[.)])\s+\S/.test(lines[lines.length - 2] ?? "")) lines.pop();
  return lines.length === text.split("\n").length ? text : lines.join("\n");
}

/** The line that holds `caret`, ticked or cleared; null when it is no item. The caret stays by the same letter. */
export function tickAt(text: string, caret: number): CheckEdit | null {
  const n = text.slice(0, caret).split("\n").length - 1, next = toggled(text, n);
  if (!next) return null;
  const from = text.lastIndexOf("\n", caret - 1) + 1, stop = text.indexOf("\n", caret), to = stop < 0 ? text.length : stop, put = next.text.split("\n")[n] ?? "";
  return { from, to, put, caret: Math.max(from, caret + put.length - (to - from)), ticked: { item: next.item, done: next.done } };
}

/** Writes the edit into the field being typed in, as typing would, so the field's own undo takes it back. */
export function typeInto(field: HTMLTextAreaElement, e: CheckEdit): void {
  field.setSelectionRange(e.from, e.to);
  const want = field.value.slice(0, e.from) + e.put + field.value.slice(e.to), doc = field.ownerDocument;
  try { doc.execCommand(e.put ? "insertText" : "delete", false, e.put); } catch { /* an engine without it */ }
  if (field.value !== want) { field.value = want; field.dispatchEvent(new Event("input", { bubbles: true })); }
  field.setSelectionRange(e.caret, e.caret);
}

/** True for a pasted text that is a checklist: every line with words has a box, but for a title in the first. */
export function isChecklist(text: string): boolean {
  const lines = text.split(/\r\n?|\n/).filter((l) => l.trim()), items = lines.filter((l) => MARK.test(l)).length;
  return items > 1 && items >= lines.length - 1 && lines.slice(1).every((l) => MARK.test(l));
}

/** What is told when an item is ticked or cleared. */
export const tickWords = (t: { item: string; done: boolean }): string => `${t.item}: ${t.done ? "done" : "not done"}.`;

/** Where a checklist's lines start: they are one block in the middle of the note, so its boxes stand under each other. */
export const checkLeft = (lines: readonly string[], middle: number, measure: (t: string) => number): number => middle - Math.max(0, ...lines.map(measure)) / 2;

/** The line of the note whose box is under `at` (from the note's top-left corner), or null. Lines are placed as render.ts `label` places them. */
export function checkAt(s: Shape | undefined, at: Pt, zoom: number, measure: (px: number) => Measure): number | null {
  const text = isBox(s) ? checkText(s) : null;
  if (!isBox(s) || text === null) return null;
  const box: Pick<Box, "w" | "h"> = s, px = textPx(s), step = px * LINE, width = measure(px), inner = Math.max(1, box.w - labelPad(box.w) * 2);
  if (px * zoom < LEAST || at.x < 0 || at.y < 0 || at.x > box.w || at.y > box.h) return null;
  const rows = text.split("\n").flatMap((para, n) => wrapLines(para, inner, width, box.w).map((line, i) => ({ line, n: i === 0 ? n : -1 })));
  // Its words have a look or a list of their own: the boxes are where those are laid out.
  const look = wordLook(s);
  if (s.text && laidHere(s.kind, s.text, look)) {
    const words = layWords(s.kind, s.text, s.w, s.h, look, width, px), hit = words.lines[Math.floor((at.y - words.top) / words.step)], sign = hit?.sign;
    return hit && sign?.check && at.y >= words.top && at.x >= sign.x - px / 4 && at.x <= sign.x + sign.w + px / 4 ? hit.para : null;
  }
  // More lines than fit are cut off at the end, and those shown are in the middle.
  const shown = rows.slice(0, Math.max(1, Math.floor(box.h / step + 0.1)));
  const row = shown[Math.floor((at.y - (box.h - shown.length * step) / 2) / step)];
  if (!row || row.n < 0) return null;
  const start = row.line.length - row.line.trimStart().length, mark = row.line[start];
  if (mark !== OPEN && mark !== DONE) return null;
  const x = checkLeft(shown.map((r) => r.line), box.w / 2, width) + width(row.line.slice(0, start));
  return at.x >= x - px / 4 && at.x <= x + width(mark) + px / 4 ? row.n : null;
}

/** How far the checklists in a frame are: its items, and those ticked. */
export interface Checked { done: number; total: number }

/** The checklists of each frame, those in a frame within it too. A frame without one is left out, and so is what is hidden. */
export function checkedIn(doc: Doc): Map<ShapeId, Checked> {
  const out = new Map<ShapeId, Checked>();
  for (const s of doc.values()) {
    const text = isBox(s) && !isHidden(s) ? checkText(s) : null;
    if (!isBox(s) || text === null) continue;
    const marks = text.split("\n").flatMap((l) => { const m = l.trimStart()[0]; return m === OPEN || m === DONE ? [m] : []; }), done = marks.filter((m) => m === DONE).length;
    const passed = new Set<string>();
    for (let up = s.parent.id; up !== "root" && !passed.has(up);) {
      passed.add(up);
      const p = doc.get(up);
      if (!isBox(p)) break;
      if (p.kind === "frame") { const was = out.get(up); out.set(up, { done: (was?.done ?? 0) + done, total: (was?.total ?? 0) + marks.length }); }
      up = p.parent.id;
    }
  }
  return out;
}

export const checkedWords = (c: Checked): string => `${c.done} of ${c.total} done`;
/** The size of those words after a frame's name, and the space before them, in screen pixels. */
export const CHECKED_SIZE = 11;
const CHECKED_GAP = 8, NAME_ROOM = 120;
/** What they take after the name of a frame `wide` pixels wide on screen; 0 when they would leave its name too little. `beside`: what else stands there. */
export const checkedWidth = (wide: number, words: number, beside: number): number => (wide >= NAME_ROOM + beside + CHECKED_GAP + words ? CHECKED_GAP + words : 0);
