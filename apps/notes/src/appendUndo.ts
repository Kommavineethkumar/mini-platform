// The way back of "Add to a note" (`notes.append.undo.v1`): it takes out the lines one append put in, and nothing else. A note
// that several runs add to changes with each of them, so going back to the note as it was would fail for all but the last.
//
//   found     by the lines themselves, wherever they are now: whole and unchanged, one after another.
//   left      when a line of them was edited or taken out, or when the same lines are there twice: whose they are can't be told.
//             Only while the note is still exactly as the append left it does their place say which ones they are.
//   carried   how many lines and characters, and a mark made from them. Never the words: the way back is kept by whoever ran it.
//
// Pure: bundled into worker.js, which reads the note, checks that it may be changed and saves it with `notes.update.v1`.
import type { AppendPut } from "./append";
import { titleOf, type UndoHint } from "./core";

export const APPEND_UNDO = "notes.append.undo.v1";
export const LINES_CHANGED = "The lines it added were edited or taken out since, so the note was left as it is.";
export const LINES_TWICE = "The same lines are in the note more than once, so it was left as it is.";
export const NOTE_GONE = "That note is no longer here.";
export const ONLY_READ = "You marked this note so that only you change it. Open it to take the lines out yourself.";

/** The lines one append added, without their words. */
export interface AddedLines {
  /** How many, and their characters in all. */
  lines: number; chars: number;
  /** Made from their words (`markOf`). */
  mark: string;
  /** The first one's place, counted from 0, as the append left the note. */
  line: number;
  /** The blank lines straight above and below them, as the append left the note, and how many were there before in their place. */
  above: number; below: number; gap: number;
  /** Nothing came after them. */
  last?: true;
  /** The first of them is a heading made for the others. */
  head?: true;
  /** The same lines were in the note already. */
  twice?: true;
}
export interface AppendUndoInput extends AddedLines { id: string; /** When the append saved the note. */ updatedAt: number; expectedWorkspace?: string }

const bare = (l: string): string => (l.endsWith("\r") ? l.slice(0, -1) : l);
const blank = (l: string | undefined): boolean => !l?.trim();

/** A short mark of a text (two 32-bit FNV-1a sums): the same words give the same one, and the words can't be read from it. */
export function markOf(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c ^ (a >>> 13), 0x01000193); }
  return `m${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** Where the lines stand in `lines`, first to last. */
function places(lines: readonly string[], a: Pick<AddedLines, "lines" | "chars" | "mark">): number[] {
  const found: number[] = [];
  let chars = 0;
  for (let i = 0; i < lines.length; i++) {
    chars += (lines[i] ?? "").length;
    const from = i - a.lines + 1;
    if (from < 0) continue;
    if (chars === a.chars && markOf(lines.slice(from, i + 1).join("\n")) === a.mark) found.push(from);
    chars -= (lines[from] ?? "").length;
  }
  return found;
}

/** Blank lines straight above `from` and straight from `to` on. */
const gapsAt = (lines: readonly string[], from: number, to: number): [number, number] => {
  let up = 0, down = 0;
  while (from - up > 0 && blank(lines[from - up - 1])) up++;
  while (to + down < lines.length && blank(lines[to + down])) down++;
  return [up, down];
};

/** What an append's way back carries, or undefined when it took the place of other lines. */
export function linesHint(before: string, put: AppendPut): AddedLines | undefined {
  const p = put.added;
  if (!p?.lines.length) return undefined;
  const own = p.lines.map(bare), all = put.text.split("\n").map(bare), was = before.split("\n");
  const a = { lines: own.length, chars: own.reduce((n, l) => n + l.length, 0), mark: markOf(own.join("\n")) };
  const [up, down] = gapsAt(all, p.line, p.line + own.length);
  // All that an append changes besides its lines are the blank ones around them.
  const gap = was.length - (all.length - own.length - up - down);
  return { ...a, line: p.line, above: up, below: down, gap: Math.max(0, gap), ...(p.line + own.length + down === all.length ? { last: true as const } : {}), ...(p.head && own.length > 1 ? { head: true as const } : {}), ...(places(all, a).length > 1 ? { twice: true as const } : {}) };
}

const HEADING = /^\s{0,3}#{1,6}\s/;

/** `text` without the lines. `asLeft`: nothing was saved since the append, so they are where it put them. */
export function takeOut(text: string, a: AddedLines, asLeft: boolean): { text: string } | { why: string } {
  const lines = text.split("\n"), all = lines.map(bare), found = places(all, a);
  let from = asLeft ? found.find((n) => n === a.line) : undefined;
  if (from === undefined) {
    if (!found.length) return { why: LINES_CHANGED };
    if (a.twice || found.length > 1) return { why: LINES_TWICE };
    from = found[0] as number;
  }
  const to = from + a.lines;
  const [up, down] = gapsAt(all, from, to);
  // A heading it made stays while something else is under it now.
  const next = all[to + down];
  if (a.head && next !== undefined && !HEADING.test(next)) {
    from++;
    while (from < to && blank(all[from])) from++;
    return { text: ending([...lines.slice(0, from), ...lines.slice(to + down)]) };
  }
  // As the append left it around the lines: the blank ones go back to what they were. Else what is above and below stays as far apart as it is.
  const end = to + down === lines.length, start = from - up === 0;
  const as = end === (a.last === true) && up === a.above && down === a.below;
  const above = lines.slice(from - up, from), below = lines.slice(to, to + down);
  const nl = lines[0]?.endsWith("\r") ? "\r" : "";
  const gap = as ? new Array<string>(a.gap).fill(nl) : end ? below : start ? above : up > down ? above : below;
  const left = [...lines.slice(0, from - up), ...gap, ...lines.slice(to + down)];
  return { text: ending(left) };
}
/** The last line of a note has no line end, so also not half a Windows one. */
const ending = (lines: readonly string[]): string => lines.map((l, i) => (i === lines.length - 1 ? bare(l) : l)).join("\n");

export const undoAppend = (id: string, updatedAt: number, text: string, a: AddedLines): UndoHint =>
  ({ action: APPEND_UNDO, input: { id, updatedAt, ...a }, title: `Take ${a.lines === 1 ? "1 line" : `${a.lines} lines`} back out of “${titleOf(text)}”` });

/** The input of the undo, checked: it is made by an append, never by hand. */
export function addedLines(input: unknown): AddedLines & { updatedAt: number } {
  const i = (input ?? {}) as Record<string, unknown>;
  const n = (v: unknown, least: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= least;
  if (!n(i.lines, 1) || !n(i.chars, 1) || !n(i.line, 0) || !n(i.above, 0) || !n(i.below, 0) || !n(i.gap, 0) || !n(i.updatedAt, 0) || typeof i.mark !== "string" || i.mark.length > 40) throw new Error("This takes the undo that adding to a note answered with, as it was given.");
  return { lines: i.lines, chars: i.chars, line: i.line, above: i.above, below: i.below, gap: Math.min(i.gap, 1000), updatedAt: i.updatedAt, mark: i.mark, ...(i.last === true ? { last: true } : {}), ...(i.head === true ? { head: true } : {}), ...(i.twice === true ? { twice: true } : {}) };
}
