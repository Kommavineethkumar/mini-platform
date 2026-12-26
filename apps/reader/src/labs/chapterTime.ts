// "Time left in this chapter" (Labs, `labsChapterTime`): how long each chapter of the open PDF takes to read, and how much of the
// one being read is left, at the pace and in the words the Reader uses for the whole PDF (readingProgress.ts). Chapters are the
// PDF's own bookmarks, or else the headings found in its text: both come as one outline (reading/queries.ts). Pure: no DOM.
import type { ModelPage } from "../reading/model";
import { fold, type OutlineItem } from "../reading/queries";
import { readingTime, timeLeft, WORDS_PER_MINUTE } from "../readingProgress";

/** Words from the start of the PDF: a chapter goes from `start` to `end`. */
interface Chapter { index: number; page: number; start: number; end: number }

const CHAPTER = /^(?:chapter|chap\.|ch\.|kapitel|chapitre|cap[ií]tulo|capitolo)\s*(?:\d|[ivxlc]+\b|one|two|three)/i;
const PART = /^(?:part|teil|partie|parte|volume|book)\s+(?:\d|[ivxlc]+\b|one|two|three)/i;
/** An outline this long was cut (reading/queries.ts `buildOutline`), so where its last chapter ends is not known. */
const CUT_AT = 400;
/** A chapter that takes more than this share of the PDF is worth splitting, where the outline can. */
const TOO_MUCH = 0.6;

const count = (text: string) => (text.match(/\S+/g) ?? []).length;
const plain = (s: string) => fold(s).replace(/[^\p{L}\p{N}]/gu, "");
/** "3.1 Methods" and "Methods" are one heading. */
const bare = (s: string) => plain(s.replace(/^\s*(?:(?:chapter|part|section|appendix)\s+)?(?:\d+(?:\.\d+)*|[ivxlc]+(?=[.:\s]))[.:)\s-]*(?=\S)/i, ""));

/** How many words of its page stand before a heading, or null when it is not found there. */
function wordsBefore(page: ModelPage | undefined, title: string): number | null {
  const want = plain(title), short = bare(title);
  if (!page || !want) return null;
  let before = 0;
  for (const b of page.blocks) {
    if (b.text.length <= title.length + 60) {
      const here = plain(b.text), own = bare(b.text);
      // The heading may be set as two: "Chapter 3" over "Methods".
      if (here === want || (short !== "" && own === short) || (b.type === "heading" && here.startsWith(want)) || (here.length >= 4 && /\d$/.test(here) && want.startsWith(here) && !/^\d/.test(want.slice(here.length)))) return before;
    }
    before += count(b.text);
  }
  return null;
}

type Mark = Chapter & { level: number };

/** The level whose items are the chapters, or 0: the one that says so; else the first that splits the PDF into fair parts. */
function levelOf(items: readonly OutlineItem[], marks: readonly Mark[], first: number, total: number): number {
  const levels = [...new Set(marks.map((m) => m.level))].sort((a, b) => a - b);
  const titles = (l: number) => marks.filter((m) => m.level === l).map((m) => (items[m.index] as OutlineItem).title);
  const named = levels.find((l) => titles(l).filter((t) => CHAPTER.test(t)).length >= 2);
  if (named) return named;
  let fallback = 0;
  for (const l of levels) {
    const starts = [...new Set(marks.filter((m) => m.level <= l).map((m) => m.start))].sort((a, b) => a - b);
    if (starts.length < 2) continue;
    fallback ||= l;
    const own = titles(l), parts = own.filter((t) => PART.test(t)).length * 2 > own.length;
    const longest = Math.max(...starts.map((s, i) => (starts[i + 1] ?? total) - s));
    if (!(parts && l !== levels.at(-1)) && longest <= (total - first) * TOO_MUCH) return l;
  }
  return fallback;
}

/** The chapters of the PDF in reading order. `left[i]`: the words from page i + 1 to the end (`wordsLeftByPage`). */
export function chaptersOf(outline: readonly OutlineItem[], pages: readonly ModelPage[], left: readonly number[]): Chapter[] {
  const total = left[0] ?? 0;
  if (!(total > 0) || outline.length < 2) return [];
  const marks: Mark[] = [];
  for (const [index, o] of outline.entries()) {
    if (!Number.isInteger(o.page) || o.page < 1 || o.page > left.length) continue;
    const top = total - (left[o.page - 1] ?? 0), here = (left[o.page - 1] ?? 0) - (left[o.page] ?? 0), found = wordsBefore(pages[o.page - 1], o.title), last = marks.at(-1);
    // Not found on its page: it starts with the page, but not before the item listed just ahead of it there.
    marks.push({ index, level: o.level, page: o.page, start: found === null ? Math.max(top, last?.page === o.page ? last.start : 0) : top + Math.min(found, here), end: total });
  }
  // The outline's own order can differ from the pages'.
  const first = Math.min(...marks.map((m) => m.start)), level = marks.length ? levelOf(outline, marks, first, total) : 0;
  if (!level) return [];
  const bounds = marks.filter((m) => m.level <= level).sort((a, b) => a.start - b.start || a.index - b.index);
  for (const [i, m] of bounds.entries()) m.end = bounds[i + 1]?.start ?? total;
  /** A part that holds chapters is not one itself; what it says before the first of them belongs to none. */
  const holds = (m: Mark) => { for (let i = m.index + 1; i < outline.length; i++) { const l = (outline[i] as OutlineItem).level; if (l <= m.level) return false; if (l <= level) return true; } return false; };
  const chapters = bounds.filter((m) => m.level === level || !holds(m));
  if (outline.length >= CUT_AT) { const i = chapters.findIndex((m) => m.end === total); if (i >= 0) chapters.splice(i, 1); }
  if (chapters.length < 2) return [];
  // Headings found on slides or a form are not chapters.
  if (outline[0]?.source === "inferred" && chapters.reduce((n, c) => n + c.end - c.start, 0) < chapters.length * WORDS_PER_MINUTE) return [];
  return chapters.map(({ index, page, start, end }) => ({ index, page, start, end }));
}

export interface ChapterTimes {
  /** For each item of the outline, how long it takes to read ("6 min"), or "" when it is not a chapter. */
  times: readonly string[];
  /** "6 min left in this chapter" from `page` on, or "" outside any chapter and in the last, where it is what is left of the PDF. */
  leftAt(page: number): string;
}

/** `slower`: the usual pace over the person's own, where that is known (sitting/pace.ts), as for the time left in the whole PDF. */
export function chapterTimes(outline: readonly OutlineItem[], pages: readonly ModelPage[], left: readonly number[], slower = 1): ChapterTimes | null {
  const chapters = chaptersOf(outline, pages, left);
  if (!chapters.length) return null;
  const times = outline.map(() => ""), total = left[0] ?? 0;
  for (const c of chapters) times[c.index] = readingTime((c.end - c.start) * slower);
  return {
    times,
    leftAt(page) {
      const from = total - (left[page - 1] ?? total);
      // The one that starts last on this page or before it, as Contents marks it.
      const c = chapters.filter((x) => x.page <= page && x.end > x.start).at(-1);
      if (!c || c.end <= from || c.end >= total) return "";
      const words = timeLeft((c.end - Math.max(from, c.start)) * slower);
      return words && `${words} in this chapter`;
    },
  };
}
