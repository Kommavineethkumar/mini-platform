// A checklist that is used again and again (shopping, packing): untick everything for the next time, or take out what is done.
// Pure: text in, text out. Code blocks are never read as to-dos, and every line that is not concerned stays as it was.
import { TASK_LINE, scanLines } from "../core";

const boxOf = (line: string): string | undefined => TASK_LINE.exec(line)?.[2];
const ticked = (l: { text: string; code: boolean } | undefined): boolean => !!l && !l.code && /[xX]/.test(boxOf(l.text) ?? "");
const open = (l: { text: string; code: boolean } | undefined): boolean => !!l && !l.code && boxOf(l.text) === " ";
const indent = (text: string): number => (/^[ \t]*/.exec(text)?.[0] ?? "").replace(/\t/g, "    ").length;

/** How many to-dos of the note are ticked. */
export const tickedCount = (markdown: string): number => (/\[[xX]\]/.test(markdown) ? scanLines(markdown).filter(ticked).length : 0);

/** How many are still open. */
export const openCount = (markdown: string): number => scanLines(markdown).filter(open).length;

/** The note with every to-do open again. */
export function untickAll(markdown: string): string {
  const lines = scanLines(markdown);
  return markdown.split("\n").map((raw, i) => (ticked(lines[i]) ? raw.replace(/\[[xX]\]/, "[ ]") : raw)).join("\n");
}

/**
 * The note without its ticked to-dos, each with what is written under it (the lines set in further). One with a to-do still
 * open under it stays, so nothing left to do loses its place; the ticked ones under it go.
 */
export function withoutTicked(markdown: string): string {
  const lines = scanLines(markdown), raw = markdown.split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (ticked(lines[i])) {
      const own = indent(lines[i]?.text ?? "");
      let end = i + 1;
      // Blank lines belong to it only when more of it follows them.
      for (let at = end; at < lines.length; at++) {
        const text = lines[at]?.text ?? "";
        if (!text.trim()) continue;
        if (indent(text) <= own) break;
        end = at + 1;
      }
      if (!lines.slice(i + 1, end).some(open)) { i = end - 1; continue; }
    }
    kept.push(raw[i] ?? "");
  }
  return kept.join("\n");
}
