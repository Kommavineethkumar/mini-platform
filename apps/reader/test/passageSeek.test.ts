// Open at the passage: where quoted words are looked for (passageSeek.ts) and how the hand-off names them (useArrival.ts).
import { describe, expect, it } from "vitest";
import type { PageItems } from "../src/pdf";
import { blockWith, placeOn, seekPassage, type SeekPages } from "../src/passageSeek";
import { arrivalQuote } from "../src/useArrival";

const QUOTE = "Durable queues keep every audit write until the batch is flushed.";
const itemsOf = (text: string): PageItems => { const strs = text.split("|"); return { strs, eol: strs.map(() => true) }; };
/** A PDF whose text is all read. Pages are 1-based. */
const book = (...pages: string[]): SeekPages => {
  const read = pages.map(itemsOf);
  return { pages: () => pages.length, items: (p) => read[p - 1], done: () => true, changed: async () => {}, live: () => true };
};
const filler = (n: number) => `Nothing to see on this page, number ${n}.`;

describe("placeOn", () => {
  it("finds words over lines and hyphens as the page set them", () => {
    const b = book("Durable que-|ues keep every au|dit write until the batch is flushed.");
    expect(placeOn(QUOTE, 1, b.items)).toEqual({ page: 1, text: QUOTE });
  });
  it("splits a passage that runs over a page break, with the running foot between", () => {
    const b = book("Before. Durable queues keep every|3", "audit write until the batch is flushed. After.");
    expect(placeOn(QUOTE, 1, b.items)).toEqual({ page: 1, text: "Durable queues keep every", tail: { page: 2, text: "audit write until the batch is flushed." } });
    expect(placeOn(QUOTE, 2, b.items)).toBeNull();
  });
  it("does not call a few shared letters the passage", () => {
    expect(placeOn(QUOTE, 1, book("Durable goods are taxed.", "It is flushed.").items)).toBeNull();
    expect(placeOn("…", 1, book("anything").items)).toBeNull();
  });
});

describe("seekPassage", () => {
  it("finds it on the page named, beside it, and anywhere else, the nearest first", async () => {
    expect(await seekPassage(book(filler(1), QUOTE, filler(3)), QUOTE, 2)).toEqual({ page: 2, text: QUOTE });
    expect(await seekPassage(book(filler(1), filler(2), QUOTE), QUOTE, 2)).toEqual({ page: 3, text: QUOTE });
    expect(await seekPassage(book(QUOTE, filler(2), filler(3), filler(4), filler(5), filler(6), QUOTE), QUOTE, 5)).toEqual({ page: 7, text: QUOTE });
  });
  it("starts on the page before when the words begin there", async () => {
    expect(await seekPassage(book("Durable queues keep every", "audit write until the batch is flushed."), QUOTE, 2)).toMatchObject({ page: 1, tail: { page: 2 } });
  });
  it("still lights the page named when some of its words changed", async () => {
    expect(await seekPassage(book(filler(1), "Durable queues keep every audit write until all of the work is stored."), QUOTE, 2)).toEqual({ page: 2, text: QUOTE });
  });
  it("says when the words are gone, and when there is no text at all", async () => {
    expect(await seekPassage(book(filler(1), filler(2)), QUOTE, 1)).toBe("none");
    expect(await seekPassage(book("", ""), QUOTE, 1)).toBe("textless");
    // Too little to look for anywhere but where it was said to be.
    expect(await seekPassage(book(filler(1), filler(2), filler(3), "fee"), "fee", 1)).toBe("none");
  });
  it("waits for a page that has not been read, and stops when nobody waits", async () => {
    const read: (PageItems | undefined)[] = [undefined, undefined];
    let wake = () => {}, live = true;
    const src: SeekPages = { pages: () => 2, items: (p) => read[p - 1], done: () => read.every(Boolean), changed: () => new Promise((r) => { wake = r; }), live: () => live };
    const found = seekPassage(src, QUOTE, 2);
    read[1] = itemsOf(QUOTE); wake();
    expect(await found).toEqual({ page: 2, text: QUOTE });
    read[1] = itemsOf(filler(2));
    const stopped = seekPassage(src, QUOTE, 2);
    await new Promise((r) => setTimeout(r, 5));
    live = false; wake();
    expect(await stopped).toBe("stopped");
  });
});

describe("blockWith", () => {
  const blocks = [{ id: "a", text: "An opening line." }, { id: "b", text: QUOTE }, { id: "c", text: "The next paragraph of it." }];
  it("names the paragraph with the words, or the one they start in", () => {
    expect(blockWith(blocks, "every audit write")).toBe("b");
    expect(blockWith(blocks, `until the batch is flushed. The next paragraph`)).toBe("b");
    expect(blockWith(blocks, "Not here at all, not one word")).toBeNull();
  });
});

describe("arrivalQuote", () => {
  it("reads the quote by the shared rules, from view params or an intent's data", () => {
    expect(arrivalQuote({ path: "a.pdf", quote: "  two\n words " })).toBe("two words");
    expect(arrivalQuote({ intent: "open.file", data: { path: "a.pdf", quote: "words" } })).toBe("words");
    expect(arrivalQuote({ path: "a.pdf", quote: "x ".repeat(2000) })?.length).toBeLessThanOrEqual(600);
  });
  it("takes nothing that is not a quote from a PDF of the workspace", () => {
    for (const bad of [null, "a", {}, { path: "a.pdf" }, { path: "a.pdf", quote: 4 }, { path: "a.pdf", quote: " \u0000 " }, { quote: "words" }, { path: "../a.pdf", quote: "words" }, { path: "a.pdf", data: { quote: "words" } }]) expect(arrivalQuote(bad)).toBeUndefined();
  });
});
