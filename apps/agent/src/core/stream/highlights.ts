// Labs · Stream: Gathered highlights landing in the stream. The Browser's highlights rail sends a page's highlights (or what
// "All reading" found) to Notes as one note: an optional title line, each passage as a `>` quote with its colour's mark at the
// start, the reader's thought under it, `## Title` and the address before each page's passages when several pages go
// together, and `#highlights` on the last line; Notes cites the page (`> — Source: [Title](url) · via Browser`). This reads
// that note back as passages, so Stream can quote them in their colours with the page and its address. Read only, from the
// note's own text: nothing is fetched. A note that does not read as one (edited, or written by hand) stays a plain entry.
// Pure; no I/O.
import { safeHttpUrl } from "./links";
import type { Citation } from "./entries";

export const HIGHLIGHT_COLORS = ["yellow", "blue", "pink", "green"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/**
 * The mark a passage's colour gets at the start of its quote. A copy of `NOTE_MARKS` in apps/browser/src/core/highlights.ts:
 * apps cannot import each other, so test/stream-highlights.test.ts holds the same marks.
 */
export const NOTE_MARKS: Record<HighlightColor, string> = { yellow: "\u{1F7E1}", blue: "\u{1F535}", pink: "\u{1FA77}", green: "\u{1F7E2}" };

/** The tag a note of highlights carries (the Browser's `NOTES_TAG`, without its #). */
export const HIGHLIGHTS_TAG = "highlights";
/** The app the Browser names when it sends to Notes. */
export const HIGHLIGHTS_APP = "Browser";
/** The most passages one entry draws; the rest are counted. */
export const MAX_PASSAGES = 24;

/** One marked passage: its text (paragraphs split by a blank line), its colour when the note says, and the thought under it. */
export interface Passage {
  text: string;
  color?: HighlightColor;
  thought?: string;
}

/** A page's passages, with its title and address when the note gives them. */
export interface HighlightPage {
  title: string;
  url?: string;
  passages: Passage[];
}

export interface HighlightNote {
  /** The note's own first line ("Highlights: Walden", "Highlights from my reading"), when it has one. */
  heading?: string;
  pages: HighlightPage[];
  /** Passages past `MAX_PASSAGES`, not drawn. */
  more: number;
}

const QUOTE = /^\s{0,3}>\s?(.*)$/;
// Browser writes the page title verbatim after ##; trailing # belongs to that title (C#, F#).
const PAGE_HEAD = /^\s{0,3}##\s+(.+?)\s*$/;
const MARK = new RegExp(`^(${Object.values(NOTE_MARKS).join("|")})\\uFE0F?(?:\\s+|$)`, "u");
const colorOfMark = (m: string): HighlightColor | undefined => HIGHLIGHT_COLORS.find((c) => NOTE_MARKS[c] === m);

/** A quote's lines as passage text, with its colour mark taken off the start. */
function passageOf(lines: string[]): Passage | null {
  const raw = lines.map((l) => (l.match(QUOTE)?.[1] ?? "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const m = raw.match(MARK);
  const text = (m ? raw.slice(m[0].length) : raw).trim();
  if (!text) return null;
  const color = m ? colorOfMark((m[1] ?? "")) : undefined;
  return { text, ...(color ? { color } : {}) };
}

/**
 * A highlights note read back, or null when the entry is not one: it must carry `#highlights`, be cited as sent from the
 * Browser, end with the tag on its own line, and hold at least one quoted passage. Everything else in it must fit the shape
 * the rail writes (a title line, page headings with their address, quotes, thoughts), so an edited note reads as plain text.
 */
export function highlightNote(e: { body: string; tags: readonly string[]; citation?: Citation }): HighlightNote | null {
  if (!e.tags.includes(HIGHLIGHTS_TAG) || e.citation?.app !== HIGHLIGHTS_APP) return null;
  const lines = e.body.replace(/\s+$/, "").split(/\r?\n/);
  if ((lines[lines.length - 1] ?? "").trim().toLowerCase() !== `#${HIGHLIGHTS_TAG}`) return null;
  lines.pop();

  let i = 0;
  const skipBlank = () => { while (i < lines.length && !(lines[i] ?? "").trim()) i++; };
  skipBlank();
  let heading: string | undefined;
  const first = lines[i] ?? "";
  if (first.trim() && !QUOTE.test(first) && !PAGE_HEAD.test(first)) {
    heading = first.trim();
    i++;
  }

  const pages: HighlightPage[] = [];
  // Passages before any `## page` heading belong to the page the note cites.
  const cited = (): HighlightPage => ({ title: e.citation?.title ?? "", ...(e.citation?.url ? { url: e.citation.url } : {}), passages: [] });
  let page: HighlightPage | null = null;
  let last: Passage | null = null;
  let thought: string[] = [];
  const endThought = () => {
    if (last && thought.length) {
      const t = thought.join("\n").trim();
      if (t) last.thought = last.thought ? `${last.thought}\n\n${t}` : t;
    }
    thought = [];
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const head = line.match(PAGE_HEAD);
    if (head) {
      endThought();
      last = null;
      i++;
      const url = safeHttpUrl((lines[i] ?? "").trim());
      if (url) i++;
      page = { title: (head[1] ?? "").trim(), ...(url ? { url } : {}), passages: [] };
      pages.push(page);
      continue;
    }
    if (QUOTE.test(line)) {
      endThought();
      const block: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? "")) block.push(lines[i++] ?? "");
      const p = passageOf(block);
      if (!p) return null;
      if (!page) {
        page = cited();
        pages.push(page);
      }
      page.passages.push(p);
      last = p;
      continue;
    }
    if (line.trim()) {
      // A thought belongs under a passage; text anywhere else is not what the rail writes.
      if (!last) return null;
      thought.push(line);
    } else if (thought.length) thought.push("");
    i++;
  }
  endThought();

  const kept = pages.filter((p) => p.passages.length);
  const total = kept.reduce((n, p) => n + p.passages.length, 0);
  if (!total) return null;
  let room = MAX_PASSAGES;
  const shown: HighlightPage[] = [];
  for (const p of kept) {
    if (room <= 0) break;
    shown.push({ ...p, passages: p.passages.slice(0, room) });
    room -= p.passages.length;
  }
  return { ...(heading ? { heading } : {}), pages: shown, more: Math.max(0, total - MAX_PASSAGES) };
}

/** How a colour is named to a screen reader and in a passage's label. */
export const colorWords = (c: HighlightColor | undefined): string => (c ? `${c.charAt(0).toUpperCase()}${c.slice(1)} highlight` : "Highlight");
