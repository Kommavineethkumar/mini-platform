// Present from your phone (Labs, `labsPhonePresent`), the words on the pad: which page this is, its chapter, the person's own notes
// for it, and how long they have talked. It goes to their own paired phone (`mini.phone`, CONTRACT § 5 "A pad on the phone") and is
// never drawn on the computer, where the audience is looking. The SDK cleans and cuts every field again. Pure: no DOM, no host.
import { PAD_LINE_MAX, type PhonePad } from "@mini/types/phonePad";
import type { ReadingModel } from "../reading/model";
import { chapterAt, type OutlineItem } from "../reading/queries";
import { byReading, cut, oneLine, type Excerpt } from "../study/model";

/** The most of one excerpt's words the pad quotes: a reminder, not the passage, so that the person's own words have the room. */
export const QUOTE_MAX = 240;
const HEADING_MAX = 160;

export interface Shown {
  title: string;
  page: number;
  pages: number;
  outline: OutlineItem[];
  model: ReadingModel | null;
  /** This PDF's excerpts while Study is on, else null. */
  excerpts: readonly Excerpt[] | null;
  /** Whole minutes since the presentation began, as it was when this page came up. */
  minutes: number;
  black: boolean;
}

/** The person's notes on this page's excerpts, those with words of their own first; "" when it has none. A teammate's are not theirs. */
export function ownNotes(excerpts: readonly Excerpt[], page: number): string {
  const here = excerpts.filter((e) => e.page === page && !e.from).sort((a, b) => (a.note ? 0 : 1) - (b.note ? 0 : 1) || byReading(a, b));
  return here.map((e) => `${e.note ? `${e.note}\n` : ""}“${cut(e.quote, QUOTE_MAX)}”`).join("\n\n");
}

/** What the next page opens with: the PDF's own bookmark there, else the first heading found on it. */
export function nextHeading({ page, pages, outline, model }: Pick<Shown, "page" | "pages" | "outline" | "model">): string {
  if (page >= pages) return "";
  const title = outline.find((o) => o.page === page + 1)?.title ?? model?.headings.find((h) => h.page === page + 1)?.text ?? "";
  return cut(oneLine(title), HEADING_MAX);
}

export function padOf(s: Shown): PhonePad {
  const clock = s.minutes > 0 ? ` · ${s.minutes} min` : "";
  const chapter = oneLine(chapterAt(s.outline, s.page)?.title ?? "");
  const next = nextHeading(s);
  const words = (s.excerpts && ownNotes(s.excerpts, s.page)) || (next && `Next: ${next}`);
  return {
    title: oneLine(s.title) || "PDF",
    // The chapter gives way so that the clock always fits.
    ...(chapter ? { line: `${cut(chapter, PAD_LINE_MAX - clock.length)}${clock}` } : {}),
    step: { at: s.page, of: s.pages },
    back: s.page > 1, next: s.page < s.pages,
    // The pace comes first: long notes are cut at their end, and scroll on the phone.
    notes: [`Page ${s.page} of ${s.pages}${clock}`, words].filter(Boolean).join("\n\n"),
    buttons: [{ id: "black", label: "Black screen", on: s.black }, { id: "first", label: "First page" }, { id: "end", label: "End" }],
  };
}
