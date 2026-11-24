// Background extraction must not wake the view once per page: on a long book that is one App render (and one pass over every
// PageSlot) per page. Counts are deterministic: a fake document, no clock, no pdf.js.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_PAGES } from "../src/reading/extract";

const h = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { cap: vi.fn(), fs: { stat: async () => ({ kind: "file", size: 1, mtime: 1 }), read: async () => "" }, typed: () => ({ call: async () => ({ documents: [], saved: {} }) }) } }));
vi.mock("../src/pdf", async (importOriginal) => {
  const { pageItemsOf } = await importOriginal<typeof import("../src/pdf")>();
  class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super("password"); } }
  return { openPdf: h.openPdf, PdfPasswordError, decodeBase64: (b: string) => Uint8Array.from(Buffer.from(b, "base64")), pageItemsOf };
});
import { ReaderSession } from "../src/session";

/** A document of `numPages` text pages. `failAt` makes that page's text extraction throw. */
function fakeDoc(numPages: number, failAt = 0) {
  const page = (n: number) => ({
    commonObjs: { has: () => false, get: () => ({}) },
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => {
      if (n === failAt) throw new Error("bad page");
      return { items: [{ str: `Page ${n} has enough readable words to count as text.`, transform: [1, 0, 0, 1, 72, 700], width: 300, fontName: "f" }], styles: {} };
    },
    cleanup: () => {},
  });
  return { numPages, getPage: async (n: number) => page(n), getPageLabels: async () => null, getOutline: async () => null, getMetadata: async () => ({ info: {} }), destroy: async () => {} };
}

const open = async (numPages: number, failAt = 0) => {
  h.openPdf.mockImplementation(async () => fakeDoc(numPages, failAt));
  const s = new ReaderSession();
  await s.openFile({ name: "long.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
  return s;
};
/** Every state the view could have seen, in order, while the session extracts. */
const watch = (s: ReaderSession) => {
  const seen: { extracted: number; model: boolean; preview: boolean }[] = [];
  s.subscribe(() => seen.push({ extracted: s.state.extracted, model: !!s.state.model, preview: !!s.state.preview }));
  return seen;
};
const settled = async (s: ReaderSession) => { await s.ensureModel(); await new Promise((r) => setTimeout(r, 0)); };

beforeEach(() => h.openPdf.mockReset());

describe("extraction progress reaches the view in coalesced steps", () => {
  it("a 300-page book notifies a bounded number of times, not once per page", async () => {
    const s = await open(300);
    const seen = watch(s);
    await settled(s);
    const progress = seen.filter((x) => !x.model).map((x) => x.extracted);
    expect(seen.length).toBeLessThanOrEqual(70);
    expect(progress[0]).toBe(1); // the first page is reported at once
    expect(progress).toEqual([...progress].sort((a, b) => a - b)); // never goes backwards
    expect(seen.at(-1)).toMatchObject({ extracted: 300, model: true });
    expect(s.state).toMatchObject({ extracted: 300, textless: false });
    expect(s.state.model?.pages).toHaveLength(300);
  });

  it("a short book is unchanged: every page is still reported", async () => {
    const s = await open(12);
    const seen = watch(s);
    await settled(s);
    expect(seen.filter((x) => !x.model).map((x) => x.extracted)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it("the preview still lands on page PREVIEW_PAGES, whatever the progress steps are", async () => {
    const s = await open(300);
    const seen = watch(s);
    await settled(s);
    const at = seen.findIndex((x) => x.preview);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(seen[at]!.extracted).toBeLessThanOrEqual(PREVIEW_PAGES); // progress shown at that moment never ran ahead of the pages read
    expect(seen.filter((x) => x.preview && !x.model).length).toBeGreaterThan(0);
  });

  it("a page that fails still ends with the full count and no model", async () => {
    const s = await open(300, 150);
    const seen = watch(s);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await settled(s);
    warn.mockRestore();
    expect(s.state).toMatchObject({ extracted: 300, textless: true, model: null });
    expect(seen.at(-1)).toMatchObject({ extracted: 300 });
    expect(seen.length).toBeLessThanOrEqual(70);
  });

  it("opening another document mid-extraction stops the first one's progress", async () => {
    const s = await open(300);
    const seen = watch(s);
    h.openPdf.mockImplementation(async () => fakeDoc(2));
    await s.openFile({ name: "next.pdf", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File);
    await settled(s);
    expect(s.state).toMatchObject({ name: "next.pdf", pages: 2, extracted: 2 });
    expect(s.state.model?.pages).toHaveLength(2);
    expect(seen.at(-1)).toMatchObject({ extracted: 2, model: true });
  });
});
