// Turn words into a task, event or card (Labs: `labsPassOn`): from the person's selection to a passage that can be found again,
// and from a passage to its boxes on a drawn page or in the reading view. Reads the DOM as it is; writes nothing to it.
import { joinLines, locatePassage, squashedText, type UnitBox } from "../labs/passage";
import type { ReadingModel } from "../reading/model";
import { blockWith } from "../passageSeek";
import { rangeText, selectedPages } from "../selectionPages";
import { selectedParagraphs } from "../view/copySelection";
import { rectsFor } from "../view/MarksLayer";
import { meets, type Rect } from "../view/onPage";
import type { SelectionEnd } from "../study/ExcerptChip";
import { LIMITS } from "./model";
import { passageOf } from "./words";

/** The words selected: all of them, and the part to mark, which is on the page they start on. */
export interface Taken { passage: string; page: number; quote: string; nth: number }

/** How many times `q` begins in `text` before `end`. */
function timesBefore(text: string, q: string, end: number): number {
  let times = 0;
  for (let at = text.indexOf(q); at >= 0 && at < end; at = text.indexOf(q, at + 1)) times++;
  return times;
}

export function takeSelection(stage: HTMLElement | null, model: ReadingModel | null | undefined): Taken | null {
  const at = selectedPages(stage), sel = stage?.ownerDocument.getSelection();
  if (!stage || !at || !sel) return null;
  const page = stage.querySelector<HTMLElement>(`.page[data-page="${at.from}"], .rpage[data-page="${at.from}"]`), all = sel.getRangeAt(0);
  if (!page) return null;
  const here = all.cloneRange(), before = all.cloneRange();
  if (!page.contains(here.startContainer)) here.setStart(page, 0);
  if (!page.contains(here.endContainer)) here.setEnd(page, page.childNodes.length);
  before.setStart(page, 0);
  before.setEnd(here.startContainer, here.startOffset);
  const quote = passageOf(rangeText(here)).slice(0, LIMITS.quote), passage = passageOf(selectedParagraphs(stage, model) ?? at.text);
  const q = squashedText(quote);
  if (!q || !passage) return null;
  const ahead = squashedText(rangeText(before));
  return { passage, page: at.from, quote, nth: timesBefore(ahead + q, q, ahead.length) };
}

/** Where on screen the selection in the document ends, and where it begins. For both views; null with none there. */
export const selectionEnd = (stage: { current: HTMLElement | null }): SelectionEnd => () => {
  const sel = stage.current?.ownerDocument.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const rects = [...sel.getRangeAt(0).getClientRects()].filter((b) => b.width > 0 && b.height > 0), first = rects[0], last = rects.at(-1);
  return first && last ? { x: last.right, y: last.bottom, top: first.top } : null;
};

/** A passage to look for on one page: its words there, and which one it is. `mark`: the part of them to draw round, for a date in its sentence. */
export interface Look { text: string; nth: number; mark?: readonly [number, number] }

/** The passage's lines, in px of the page box as it is drawn now. Empty when it is not there. */
export function linesOnPage(text: { items: Parameters<typeof locatePassage>[0]; divs: readonly HTMLElement[] }, look: Look, page: HTMLElement): UnitBox[] {
  const box = page.getBoundingClientRect(), to = (b: UnitBox) => ({ x: b.x * box.width, y: b.y * box.height, w: b.w * box.width, h: b.h * box.height });
  const at = locatePassage(text.items, { text: look.text, nth: look.nth, ...(look.mark ? { marks: [look.mark] } : {}) });
  return joinLines(rectsFor(text.divs, look.mark ? at.marks : at.text, page)).map(to);
}

/** What stands in a page of the reading view and is not the PDF's words. */
const NOT_WORDS = ".pagemark, .note-side, .pass-side, .pass-pens, .sit-stop, .tbl-under";
/** The words of a page of the reading view, as `linesOnPage` takes them. */
export function readingText(section: HTMLElement): Parameters<typeof linesOnPage>[0] {
  const walk = section.ownerDocument.createTreeWalker(section, 4 /* text */), divs: HTMLElement[] = [], strs: string[] = [];
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (t.parentElement?.closest(NOT_WORDS)) continue;
    // `rectsFor` measures the text node a text layer's span holds; here the node is the paragraph's own.
    divs.push({ isConnected: true, firstChild: t, ownerDocument: section.ownerDocument } as unknown as HTMLElement);
    strs.push((t as Text).data);
  }
  return { items: { strs, eol: [] }, divs };
}

/** The paragraph of the reading view a passage stands in. */
export function blockFor(blocks: readonly { id: string; text: string }[], look: Look): string | null {
  const q = squashedText(look.text);
  let left = look.nth;
  if (q && left > 0) for (const b of blocks) {
    const s = squashedText(b.text), here = timesBefore(s, q, s.length);
    if (here > left) return b.id;
    left -= here;
  }
  return blockWith(blocks, look.text);
}

export interface NotePlace { side: "left" | "right"; top: number; room: number }
/** Under this much room a note is only its icon. */
export const WORDS_ROOM = 56;
/** About how wide a letter of a note is and how high its line, in px: only for keeping two notes off each other. */
const LETTER = 5.8, LINE = 14, EDGE = 4, BARE = 20;

/**
 * Where each note stands beside its passage: in the margin nearer to the words, beside their first line, and under the note
 * above it where they would lie on each other. `text`: the page's words, as fractions of it, to know how wide the margin is.
 * One without lines stands at the top of the page. `taken`: what stands in the margins already, in px, which a note goes under too.
 */
export function notesBeside(notes: readonly { lines: readonly UnitBox[]; words: string }[], text: readonly UnitBox[], page: { w: number; h: number }, taken: readonly Rect[] = []): NotePlace[] {
  const free = { left: EDGE, right: EDGE };
  const out = notes.map(({ lines: [first], words }) => {
    const side = first && first.x + first.w < page.w * 0.55 ? "left" as const : "right" as const, top = first ? first.y : 0;
    const near = text.filter((b) => (b.y + b.h) * page.h > top - LINE && b.y * page.h < top + 3 * LINE);
    const edge = side === "left" ? Math.min(page.w / 2, ...near.map((b) => b.x * page.w)) : page.w - Math.max(page.w / 2, ...near.map((b) => (b.x + b.w) * page.w));
    // With nothing beside it the margin is as wide as half the page; a note needs far less.
    const room = Math.max(0, Math.min(edge - 2 * EDGE, 170));
    const wide = room < WORDS_ROOM ? BARE : Math.min(room, words.length * LETTER + BARE);
    return { side, top, room, wide, high: LINE * (room < WORDS_ROOM ? 1 : Math.ceil((words.length * LETTER) / room)) + 6 };
  });
  for (const o of [...out].sort((a, b) => a.top - b.top)) {
    const from = Math.max(o.top, free[o.side]), x = o.side === "left" ? EDGE : page.w - EDGE - o.wide;
    // From the top down, so one pass finds the first place that is free of all of them.
    const under = [...taken].sort((a, b) => a.y - b.y).reduce((y, t) => (meets({ x, y, w: o.wide, h: o.high }, t) ? t.y + t.h : y), from);
    o.top = Math.max(Math.min(under, page.h - o.high), 0);
    free[o.side] = o.top + o.high;
  }
  return out.map(({ side, top, room }) => ({ side, top, room }));
}
