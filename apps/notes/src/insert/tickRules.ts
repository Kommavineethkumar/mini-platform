// To-dos where a note is written: a press on a line's box ticks it, and Mod+Enter ticks the line the caret is on, or makes a
// to-do of it when it is not one yet. With several lines chosen it does the same to all of them. No view: text and caret in,
// the new text and caret out, or null when there is nothing there to tick or to turn into a to-do.
import { TASK_LINE, scanLines } from "../core";
import { editTo } from "./listRules";
import type { Edit } from "./rules";

export interface Ticked { edit: Edit; said: string }

const ITEM = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)(\S.*)$/;
/** Not words of a list: a heading, a quote, a table's row, or a line across the page. */
const OTHER = /^\s*(?:#{1,6}\s|>|\||([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;

/** `line` as a to-do, or null for one that is blank, a to-do already, or no line of a list. */
function asTodo(line: string): string | null {
  if (!line.trim() || OTHER.test(line) || TASK_LINE.test(line)) return null;
  const item = ITEM.exec(line);
  if (item) return `${item[1]}[ ] ${item[2]}`;
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  return `${indent}- [ ] ${line.slice(indent.length)}`;
}

const setBox = (line: string, on: boolean): string => line.replace(TASK_LINE, (_all, before: string, _mark, after: string) => `${before}${on ? "x" : " "}${after}`);
const isTicked = (line: string): boolean => (TASK_LINE.exec(line)?.[2] ?? " ") !== " ";
const todos = (n: number): string => (n === 1 ? "1 to-do" : `${n} to-dos`);

/** The lines of a text with where each starts, without the "\r" some files end them with. */
function linesOf(text: string): { text: string; at: number; code: boolean }[] {
  let at = 0;
  const code = scanLines(text);
  return text.split("\n").map((line, i) => {
    const out = { text: line.replace(/\r$/, ""), at, code: code[i]?.code === true };
    at += line.length + 1;
    return out;
  });
}

/** The line `pos` is on, counted from 0. */
const lineAt = (text: string, pos: number): number => text.slice(0, pos).split("\n").length - 1;

/** The new text with some lines changed. `change` answers a line's new words, or null to leave it. */
function rewrite(text: string, change: (line: string, i: number) => string | null): string {
  return text.split("\n").map((raw, i) => {
    const cr = raw.endsWith("\r") ? "\r" : "", line = cr ? raw.slice(0, -1) : raw;
    const next = change(line, i);
    return next === null ? raw : next + cr;
  }).join("\n");
}

/** A press at `pos`: ticks or unticks when it was on a to-do's box. */
export function tickAt(text: string, pos: number): Ticked | null {
  const lines = linesOf(text), i = lineAt(text, pos), line = lines[i];
  const box = line && !line.code ? TASK_LINE.exec(line.text) : null;
  if (!line || !box) return null;
  const open = line.at + (box[1] ?? "").length - 1;
  if (pos < open || pos > open + 3) return null;
  const on = !isTicked(line.text);
  return { edit: editTo(text, rewrite(text, (l, n) => (n === i ? setBox(l, on) : null)), pos), said: on ? "Ticked." : "Not ticked." };
}

/** A box at the start of a line, with or without a list's mark, as people type one: "[]", "[ ]", "[x]", "-[]". */
const BOX = /^([ \t]*)(?:([-*+]|\d{1,9}[.)])([ \t]*))?\[([ xX]?)\]$/;

/** A space at `pos`, right after a box at the start of its line: the line becomes a to-do. Null for any other space. */
export function boxTyped(text: string, pos: number): Ticked | null {
  // Looked at on every space: the note as a whole only once there is a box.
  const typed = text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos), box = BOX.exec(typed);
  const line = box && linesOf(text)[lineAt(text, pos)];
  if (!line || line.code) return null;
  const [, indent = "", mark = "-", gap = "", tick = ""] = box;
  const start = `${indent}${mark}${gap || " "}[${tick.trim() ? "x" : " "}] `;
  // The space is all that was missing: it goes in as any other does.
  if (start === `${typed} `) return null;
  // "[] milk" where the words were there first keeps one space between.
  const words = line.at + line.text.length > pos && /[ \t]/.test(text[pos] ?? "") ? pos + 1 : pos, end = line.at + start.length;
  return { edit: { from: line.at, to: words, insert: start, selFrom: end, selTo: end }, said: "To-do added." };
}

/** Mod+Enter with the selection `from`..`to`. */
export function tickLines(text: string, from: number, to: number): Ticked | null {
  const lines = linesOf(text);
  const first = lineAt(text, from);
  // A selection that ends at the start of a line does not take that line in.
  const last = Math.max(first, lineAt(text, to > from ? to - 1 : to));
  const caret = lines[first];
  if (!caret) return null;
  if (from === to && !caret.text.trim() && !caret.code) {
    const start = `${caret.text}- [ ] `, end = caret.at + start.length;
    return { edit: editTo(text, rewrite(text, (_l, n) => (n === first ? start : null)), end), said: "To-do added." };
  }
  // The first line of a note is its title: with other lines chosen too, it stays one.
  const title = lines.findIndex((l) => l.text.trim() !== "");
  const picked = lines.flatMap((l, n) => (n < first || n > last || l.code || (n === title && last > first) ? [] : [{ n, line: l.text, todo: TASK_LINE.test(l.text), made: asTodo(l.text) }])).filter((l) => l.todo || l.made !== null);
  if (picked.length === 0) return null;
  const fresh = picked.filter((l) => l.made !== null);
  const on = picked.some((l) => l.todo && !isTicked(l.line));
  const next = new Map(fresh.length ? fresh.map((l) => [l.n, l.made]) : picked.map((l) => [l.n, setBox(l.line, on)]));
  const now = rewrite(text, (_l, n) => next.get(n) ?? null);
  const said = fresh.length ? `Made ${todos(fresh.length)}.` : picked.length === 1 ? (on ? "Ticked." : "Not ticked.") : `${on ? "Ticked" : "Unticked"} ${todos(picked.length)}.`;
  // The caret keeps its place in the words; several lines stay chosen, so the next press is for the same ones.
  const after = linesOf(now), endOf = (l: { text: string; at: number } | undefined) => (l ? l.at + l.text.length : 0);
  if (from === to) return { edit: editTo(text, now, endOf(after[first]) - (endOf(caret) - from)), said };
  return { edit: editTo(text, now, after[first]?.at ?? 0, endOf(after[last])), said };
}

/** Longer than this a line is prose, and a note of prose is no list. */
const LIST_LINE = 120;

/**
 * Every line under the title as a to-do ("Make a checklist"), and how many that made. Null for a note that is no plain list:
 * with to-dos of its own, fewer than two lines, or a line as long as prose.
 */
export function checklistOf(text: string): { text: string; made: number } | null {
  const lines = linesOf(text), title = lines.findIndex((l) => l.text.trim() !== "");
  if (lines.some((l) => !l.code && (TASK_LINE.test(l.text) || l.text.length > LIST_LINE))) return null;
  let made = 0;
  const next = rewrite(text, (line, n) => {
    const todo = n <= title || lines[n]?.code ? null : asTodo(line);
    if (todo !== null) made++;
    return todo;
  });
  return made > 1 ? { text: next, made } : null;
}
export const madeSaid = (n: number): string => `Made ${todos(n)}`;
