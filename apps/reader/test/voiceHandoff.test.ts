// What the Reader hands Voice: a chapter, or everything from a page on, in reading order and without page numbers.
import { describe, expect, it } from "vitest";
import { buildOutline, type OutlineItem } from "../src/reading/queries";
import { wordsLeftByPage } from "../src/readingProgress";
import { aloudFrom, chapterHere } from "../src/voiceHandoff";
import { modelOf, must } from "./labs-kit";

const long = (w: string) => Array.from({ length: 60 }, () => `${w} words here.`).join(" ");
const book = modelOf([long("Front")], [`${long("Heat")}`, "The vents are hot and they"], ["stay hot for years. Nothing else is."], [long("Cold")]);
const outline: OutlineItem[] = buildOutline(book, [{ title: "Heat", page: 2 }, { title: "Cold", page: 4 }]);
const left = wordsLeftByPage(book.pages, 4), doc = { title: "Deep-sea vents", path: "papers/vents.pdf" };
const sent = (v: ReturnType<typeof aloudFrom>) => must(v).params.data as { text: string; title: string; back?: unknown };

describe("the chapter", () => {
  it("is read from its start to the next one, with a sentence cut by the page put together again", () => {
    const c = must(chapterHere(book, outline, left, 3)), v = aloudFrom({ model: book, doc, page: 3, chapter: c }, 5);
    expect(v).toMatchObject({ app: "dev.mini.voice", view: "main", params: { intent: "share.text", from: "dev.mini.reader", data: { title: "Heat", play: 5, back: { view: "main", params: { path: "papers/vents.pdf", page: 2 } } } } });
    expect(sent(v).text).toContain("The vents are hot and they stay hot for years.");
    expect(sent(v).text).not.toMatch(/Front|Cold/);
  });
  it("is not offered before the first one, in a PDF without chapters, or while the text is still being read", () => {
    expect(chapterHere(book, outline, left, 1)).toBeNull();
    expect(chapterHere(book, [], left, 3)).toBeNull();
    expect(chapterHere({ ...book, partial: true }, outline, left, 3)).toBeNull();
    expect(chapterHere(null, outline, left, 3)).toBeNull();
  });
});

describe("from here on", () => {
  it("goes to the end of the PDF and says which page it began on; a PDF from the computer has no way back", () => {
    const v = sent(aloudFrom({ model: book, doc: { title: "Deep-sea vents", path: "" }, page: 3 }));
    expect(v.title).toBe("Deep-sea vents, from page 3");
    expect(v.text.startsWith("stay hot for years.")).toBe(true);
    expect(v.text).toContain("Cold words here.");
    expect(v).not.toHaveProperty("back");
  });
  it("starts with the paragraph that is selected, and at the page when those words are not found", () => {
    expect(sent(aloudFrom({ model: book, doc, page: 2, selected: "vents are\nhot and" })).text.startsWith("The vents are hot")).toBe(true);
    expect(sent(aloudFrom({ model: book, doc, page: 2, selected: "not there at all" })).text.startsWith("Heat words here.")).toBe(true);
  });
  it("says where to go on when it is too long for one go, and is nothing without words", () => {
    const huge = modelOf(...Array.from({ length: 5 }, (_, i) => [Array.from({ length: 4200 }, () => `Page${i + 1} words here.`).join(" ")])), v = sent(aloudFrom({ model: huge, doc, page: 1 }));
    expect(v.text.length).toBeLessThan(200_000);
    expect(v.text).toMatch(/Open page [2-5] in Reader to go on\.$/);
    expect(aloudFrom({ model: modelOf([]), doc, page: 1 })).toBeNull();
  });
});
