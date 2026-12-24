// "How your notes connect" (labs): looking at a linked note without leaving yours. Which note a link means, what of it the card
// draws, and where the card stands. The note is the one pressing the link opens (core.ts `findNoteByTitle`). Pure; no view.
import { extractTags, findNoteByTitle, plainLine, scanLines, titleSpan, type Note } from "../core";
import { keyOf, linksIn } from "./model";

/** What a link leads to. `line`: the 0-based line of the heading it names, when the note has that heading. */
export interface Target<T extends Note> { note: T; line?: number }

/** `[[Title]]`, or `[[Title#Heading]]` where no note has all of it as its title. */
export function targetOf<T extends Note>(notes: readonly T[], link: string): Target<T> | null {
  const whole = findNoteByTitle(notes as T[], link);
  if (whole) return { note: whole };
  const cut = link.indexOf("#");
  const note = cut > 0 ? findNoteByTitle(notes as T[], link.slice(0, cut)) : undefined;
  if (!note) return null;
  const line = headingLine(note.text, link.slice(cut + 1));
  return line < 0 ? { note } : { note, line };
}

/** The line of the first heading with these words, whatever their capitals; -1 when there is none. */
export function headingLine(text: string, heading: string): number {
  const key = keyOf(heading.replace(/^#+/, ""));
  return key ? scanLines(text).findIndex((l) => !l.code && /^\s{0,3}#{1,6}\s/.test(l.text) && keyOf(plainLine(l.text.replace(/\s#+\s*$/, ""))) === key) : -1;
}

/** The link the caret is in, or the one that is chosen, by its brackets; not one in code. */
export const linkAt = (text: string, from: number, to: number): { title: string; start: number; end: number } | undefined =>
  linksIn(text).find((l) => l.start <= from && to <= l.end);

/** A card is for a look: of a longer note this many letters are drawn, from its start or from the heading that was asked for. */
export const MOST = 20_000;

/**
 * The text the card draws under the title. Lines that are left out stay as empty ones, so every line keeps the number it has in
 * the note and a box ticked here is the box of that line. `cut`: the note goes on after it.
 */
export function bodyOf(text: string, line?: number): { text: string; cut: boolean; empty: boolean } {
  const lines = text.split("\n"), at = titleSpan(text);
  // The card says the title. A first line that is longer than a title is words of the note too and stays, as does a picture.
  const named = at ? text.slice(0, at.start).split("\n").length - 1 : -1;
  if (at && at.end - at.start <= 80 && !lines[named]?.trimStart().startsWith("!")) lines[named] = "";
  let from = 0;
  const reach = (first: number) => {
    let room = MOST, i = first;
    for (; i < lines.length; i++) { room -= (lines[i]?.length ?? 0) + 1; if (room < 0) break; }
    return Math.max(i, first + 1);
  };
  let upTo = reach(0);
  if (line !== undefined && line >= upTo) { from = line; upTo = reach(line); }
  const shown = lines.slice(from, upTo);
  return { text: "\n".repeat(from) + shown.join("\n").slice(0, MOST), cut: upTo < lines.length || shown.join("\n").length > MOST, empty: !from && !shown.some((l) => l.trim()) };
}

/** The tags said beside the title: the first few, and how many more there are. */
export function tagsOf(text: string, most = 3): { tags: string[]; more: number } {
  const all = extractTags(text);
  return { tags: all.slice(0, most), more: Math.max(0, all.length - most) };
}

export interface Box { left: number; top: number; right: number; bottom: number }
/** Where the card goes. `above`: it stands on the link, so it grows upwards. */
export interface Spot { left: number; above: boolean; /** From the top of the window, or from its foot when `above`. */ edge: number; tall: number }

const GAP = 6, EDGE = 8, TALLEST = 380;
/** Less room than this is no card. */
export const LEAST = 96;

/**
 * Under the link, or over it where there is more room; never on it, and never past the window. `side` keeps a card that is open
 * already on the side it is on. Null: the window is too low for one.
 */
export function placeOf(link: Box, size: { w: number; h: number }, view: { w: number; h: number }, side?: "above" | "below"): Spot | null {
  const under = view.h - link.bottom - GAP - EDGE, over = link.top - GAP - EDGE, want = Math.min(size.h, TALLEST);
  const above = side ? side === "above" : under < want && over > under;
  const tall = Math.min(TALLEST, above ? over : under);
  if (tall < LEAST) return null;
  return { left: Math.max(EDGE, Math.min(link.left - EDGE, view.w - size.w - EDGE)), above, edge: above ? view.h - link.top + GAP : link.bottom + GAP, tall };
}
