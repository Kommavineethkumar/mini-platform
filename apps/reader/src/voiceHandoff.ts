// "Read this chapter aloud" and "Read aloud from this page on": the words of the PDF, in reading order and without running heads and
// page numbers, go to Voice, which reads them beside the pages and keeps the place. The way back opens the PDF at the page. Nothing
// goes before the press, and a PDF picked from the computer has no way back, as with "Send to…" (sendTo.ts). Pure.
import { readAloudView } from "@mini/sdk/readAloud";
import { SEND_TEXT_MAX, sendBlock } from "@mini/sdk/sendTo";
import { chaptersOf } from "./labs/chapterTime";
import { squashedText } from "./labs/passage";
import { isPageNumber } from "./labs/units";
import type { Block, ReadingModel } from "./reading/model";
import type { OutlineItem } from "./reading/queries";
import type { SendDoc } from "./sendTo";

const words = (t: string) => (t.match(/\S+/g) ?? []).length;
const flat = (t: string) => t.replace(/\s+/g, " ").trim();
/** Room for the line that says where the rest is. */
const MAX = SEND_TEXT_MAX - 1000;

const written = (b: Block): string => {
  switch (b.type) {
    case "heading": return `## ${flat(b.text)}`;
    case "code": return sendBlock(b.code);
    case "list": return b.text.trim();
    case "table": return b.text.split("\n").map((r) => `| ${r.trim()} |`).join("\n");
    default: return flat(b.text);
  }
};
/** A sentence that a page cut in two goes on in the first words of the next one. */
const goesOn = (last: Block | undefined, b: Block, text: string) => last?.type === "paragraph" && b.type === "paragraph" && last.page !== b.page && !/[.!?:。！？।]["'”’)\]]*$/.test(text) && /^\p{Ll}/u.test(b.text);

export interface AloudChapter { title: string; page: number; start: number; end: number }
/** The chapter the page is in, or null where the PDF has none or its text is still being read. */
export function chapterHere(model: ReadingModel | null, outline: readonly OutlineItem[], left: readonly number[] | null, page: number): AloudChapter | null {
  if (!model || model.partial || !left) return null;
  const from = (left[0] ?? 0) - (left[page - 1] ?? 0);
  // The one that starts last on this page or before it, as Contents marks it.
  const c = chaptersOf(outline, model.pages, left).filter((x) => x.page <= page && x.end > x.start).at(-1);
  return c && c.end > from ? { title: flat(outline[c.index]?.title ?? ""), page: c.page, start: c.start, end: c.end } : null;
}

/** What Voice is opened with: the chapter, or everything from `page` on (from the words selected there, when there are any). Null when there are no words. */
export function aloudFrom(from: { model: ReadingModel; doc: SendDoc; page: number; chapter?: AloudChapter | null; selected?: string }, now = Date.now()) {
  const { model, doc, chapter } = from, first = chapter ? chapter.page : from.page;
  let at = model.pages.slice(0, first - 1).reduce((n, p) => n + words(p.text), 0), text = "", last: Block | undefined, rest = 0;
  const probe = squashedText(from.selected ?? "").slice(0, 40);
  let waiting = !!probe && !chapter && !!model.pages[first - 1]?.blocks.some((b) => squashedText(b.text).includes(probe));
  read: for (const p of model.pages.slice(first - 1)) for (const [i, b] of p.blocks.entries()) {
    const mine = at;
    at += words(b.text);
    if (chapter && mine < chapter.start) continue;
    if (chapter && mine >= chapter.end) break read;
    if (waiting && !squashedText(b.text).includes(probe)) continue;
    waiting = false;
    if (!b.text.trim() || ((i === 0 || i === p.blocks.length - 1) && isPageNumber(b.text))) continue;
    const put = written(b);
    if (text && text.length + put.length > MAX) { rest = b.page; break read; }
    text += goesOn(last, b, text) ? `${/\p{L}-$/u.test(text) ? "" : " "}${put}` : `${text ? "\n\n" : ""}${put.slice(0, MAX)}`;
    last = b;
  }
  if (rest) text += `\n\nThat was as much as goes in one go. Open page ${model.pages[rest - 1]?.label ?? rest} in Reader to go on.`;
  const label = model.pages[first - 1]?.label ?? String(first), name = doc.title || "PDF";
  return readAloudView("dev.mini.reader", {
    text, title: chapter?.title || (first > 1 ? `${name}, from page ${label}` : name),
    back: doc.path ? { view: "main", params: { path: doc.path, page: first } } : null,
  }, now);
}
