import { describe, expect, it } from "vitest";
import { recognizeDocument, type OcrEngine } from "../src/ocr";
import type { PdfDocument } from "../src/pdf";
import { MODEL_VERSION } from "../src/reading/model";

const docOf = (numPages: number, labels: string[] | Error = []): PdfDocument =>
  ({ numPages, getPageLabels: async () => { if (labels instanceof Error) throw labels; return labels; } }) as unknown as PdfDocument;
const engineOf = (texts: (string | Error)[]): OcrEngine => ({
  recognizePage: async (_doc, page) => {
    const t = texts[page - 1];
    if (t instanceof Error) throw t;
    return t ?? "";
  },
});
const go = (doc: PdfDocument, engine: OcrEngine, signal = new AbortController().signal, progress: (d: number, t: number) => void = () => {}) =>
  recognizeDocument(doc, engine, signal, progress);

describe("recognizeDocument · the engine seam", () => {
  it("reads every page in order and joins the words with a blank line", async () => {
    const m = await go(docOf(3), engineOf(["one", " two \n", "three"]));
    expect(m.text).toBe("one\n\ntwo\n\nthree");
    expect(m.textLength).toBe(m.text.length);
    expect(m.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
  });

  it("gives the model the current version and no headings", async () => {
    const m = await go(docOf(1), engineOf(["x"]));
    expect(m.version).toBe(MODEL_VERSION);
    expect(m.headings).toEqual([]);
  });

  it("uses the document's page labels, and the page number when there is none", async () => {
    const m = await go(docOf(2, ["i"]), engineOf(["a", "b"]));
    expect(m.pages.map((p) => p.label)).toEqual(["i", "2"]);
    const none = await go(docOf(2, new Error("no labels")), engineOf(["a", "b"]));
    expect(none.pages.map((p) => p.label)).toEqual(["1", "2"]);
  });

  it("keeps a page the engine found nothing on as a page with no blocks", async () => {
    const m = await go(docOf(3), engineOf(["a", "  ", "c"]));
    expect(m.pages[1].blocks).toEqual([]);
    expect(m.pages[1].text).toBe("");
    expect(m.blocks.map((b) => b.page)).toEqual([1, 3]);
    expect(m.text).toBe("a\n\nc");
  });

  it("reports progress after each page", async () => {
    const seen: [number, number][] = [];
    await go(docOf(3), engineOf(["a", "b", "c"]), new AbortController().signal, (d, t) => seen.push([d, t]));
    expect(seen).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it("publishes nothing when the run is stopped between pages", async () => {
    const ctl = new AbortController();
    const seen: number[] = [];
    const engine: OcrEngine = { recognizePage: async (_d, page) => { if (page === 2) ctl.abort(); return "x"; } };
    await expect(go(docOf(3), engine, ctl.signal, (d) => seen.push(d))).rejects.toBeTruthy();
    expect(seen).toEqual([1]);
  });

  it("publishes nothing when the engine fails", async () => {
    await expect(go(docOf(2), engineOf(["a", new Error("engine down")]))).rejects.toThrow("engine down");
  });
});
