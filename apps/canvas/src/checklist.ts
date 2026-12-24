// A checklist in a sticky note: a line that starts with "[] ", "[ ] " or "- [ ] " is drawn with a box, and a ticked one ("[x] ")
// with a tick. The note keeps the plain words as they were typed, so copying, lists and other apps read them as before; only
// the drawing and the exports show boxes. A press on a box writes that one mark. Pure.
import type { Box, Pt } from "./transform";
import { isBox, type Shape } from "./model";
import { labelPad, LINE, textPx, wrapLines } from "./textLayout";

const MARK = /^(\s*)(?:[-*] )?\[([ xX]?)\] (?=\S)/;
export const OPEN = "☐", DONE = "☑";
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

/** Where a checklist's lines start: they are one block in the middle of the note, so its boxes stand under each other. */
export const checkLeft = (lines: readonly string[], middle: number, measure: (t: string) => number): number => middle - Math.max(0, ...lines.map(measure)) / 2;

/** The line of the note whose box is under `at` (from the note's top-left corner), or null. Lines are placed as render.ts `label` places them. */
export function checkAt(s: Shape | undefined, at: Pt, zoom: number, measure: (px: number) => (t: string) => number): number | null {
  const text = isBox(s) ? checkText(s) : null;
  if (!isBox(s) || text === null) return null;
  const box: Pick<Box, "w" | "h"> = s, px = textPx(s), step = px * LINE, width = measure(px), inner = Math.max(1, box.w - labelPad(box.w) * 2);
  if (px * zoom < LEAST || at.x < 0 || at.y < 0 || at.x > box.w || at.y > box.h) return null;
  const rows = text.split("\n").flatMap((para, n) => wrapLines(para, inner, width, box.w).map((line, i) => ({ line, n: i === 0 ? n : -1 })));
  // More lines than fit are cut off at the end, and those shown are in the middle.
  const shown = rows.slice(0, Math.max(1, Math.floor(box.h / step + 0.1)));
  const row = shown[Math.floor((at.y - (box.h - shown.length * step) / 2) / step)];
  if (!row || row.n < 0) return null;
  const start = row.line.length - row.line.trimStart().length, mark = row.line[start];
  if (mark !== OPEN && mark !== DONE) return null;
  const x = checkLeft(shown.map((r) => r.line), box.w / 2, width) + width(row.line.slice(0, start));
  return at.x >= x - px / 4 && at.x <= x + width(mark) + px / 4 ? row.n : null;
}
