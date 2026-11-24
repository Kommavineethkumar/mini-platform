// Font names must not depend on whether a page was drawn first: bold/italic/mono detection reads them, and a draw is what
// used to load the fonts. These run the real pdf.js in Node, which never draws.
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractPage, FONT_WAIT_MS } from "../src/reading/extract";
import { styleFromFontName } from "../src/reading/model";
import type { PdfDocument, PdfPage, PdfTextContent } from "../src/pdf";
import { fixtureModel, openFixture } from "./pdf-node";

const fontNames = async (doc: PdfDocument, n: number) => (await extractPage(doc, n, null)).items.map((i) => `${i.str}=${i.fontName}`);

describe("font names without drawing", () => {
  it("reads the bold table header of the structured fixture as bold", async () => {
    const { doc, model } = await fixtureModel("structured-fixture.pdf");
    const table = model!.blocks.find((b) => b.type === "table");
    expect(table?.type === "table" && table.rows[0]!.every((c) => c.header)).toBe(true);
    const fresh = await openFixture("structured-fixture.pdf");
    const items = (await extractPage(fresh, 1, null)).items;
    for (const word of ["Feature", "Status"]) {
      const it = items.find((i) => i.str === word);
      expect(styleFromFontName(it?.fontName).bold, `${word} (${it?.fontName})`).toBe(true);
    }
    await doc.destroy(); await fresh.destroy();
  });

  it("gives the same font names on a second extraction of the same document", async () => {
    const doc = await openFixture("structured-fixture.pdf");
    const first = await fontNames(doc, 1);
    expect(await fontNames(doc, 1)).toEqual(first);
    await doc.destroy();
  });
});

/** A fake page whose text uses font `f1`, which pdf.js never resolves. */
function fakeDoc(opts: { opList?: () => Promise<unknown>; items?: PdfTextContent["items"] } = {}) {
  const opList = vi.fn(opts.opList ?? (async () => []));
  const page = (n: number): PdfPage => ({
    pageNumber: n, rotate: 0,
    getViewport: () => ({ width: 612, height: 792, scale: 1, rotation: 0, convertToViewportRectangle: (r) => r }),
    getTextContent: async () => ({ items: opts.items ?? [{ str: "Hello", transform: [12, 0, 0, 12, 72, 700], width: 30, fontName: "f1" }], styles: { f1: { fontFamily: "sans-serif" } } }),
    streamTextContent: () => new ReadableStream(),
    getAnnotations: async () => [],
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
    getOperatorList: opList,
    commonObjs: { has: () => false, get: ((_id: string, cb?: unknown) => (cb ? null : {})) as PdfPage["commonObjs"]["get"] },
    cleanup() {},
  });
  const doc = { numPages: 3, getPage: async (n: number) => page(n) } as unknown as PdfDocument;
  return { doc, opList };
}

describe("a font that never resolves", () => {
  afterEach(() => vi.useRealTimers());

  it("falls back to the CSS family after a bounded wait, once per document", async () => {
    vi.useFakeTimers();
    const { doc, opList } = fakeDoc();
    const first = extractPage(doc, 1, null);
    await vi.advanceTimersByTimeAsync(FONT_WAIT_MS + 1);
    expect((await first).items[0]!.fontName).toBe("Sans");
    expect((await extractPage(doc, 2, null)).items[0]!.fontName).toBe("Sans"); // no second wait: it is remembered
    expect(opList).toHaveBeenCalledTimes(1);
    expect(fakeDoc().opList).not.toHaveBeenCalled(); // memory is per document
  });

  it("treats a failed operator list as missing fonts, not as a failed page", async () => {
    const { doc, opList } = fakeDoc({ opList: async () => { throw new Error("worker gone"); } });
    expect((await extractPage(doc, 1, null)).items[0]!.fontName).toBe("Sans");
    expect((await extractPage(doc, 2, null)).items[0]!.fontName).toBe("Sans");
    expect(opList).toHaveBeenCalledTimes(2); // a failed load is not remembered: the next page tries again
  });

  it("loads nothing for a page without text", async () => {
    const { doc, opList } = fakeDoc({ items: [] });
    expect((await extractPage(doc, 1, null)).items).toEqual([]);
    expect(opList).not.toHaveBeenCalled();
  });
});
