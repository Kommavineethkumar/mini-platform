// A destination comes from the PDF, so it is untrusted: anything not shaped like a destination, or naming a page the
// document does not have, resolves to nothing.
import { describe, expect, it, vi } from "vitest";
import { pageOfDest } from "../src/dest";
import type { PdfDocument } from "../src/pdf";

const REF = { num: 12, gen: 0 };

interface Fake {
  numPages?: number;
  names?: Record<string, unknown>;
  pageIndex?: (ref: unknown) => Promise<number>;
  getDestination?: (id: string) => Promise<unknown[] | null>;
}

/** A document with only what a destination lookup asks of it: REF is page 3 (index 2). */
function fakeDoc(f: Fake = {}) {
  const getDestination = vi.fn(f.getDestination ?? (async (id: string) => (f.names?.[id] as unknown[] | undefined) ?? null));
  const getPageIndex = vi.fn(f.pageIndex ?? (async (ref: unknown) => (ref === REF ? 2 : Promise.reject(new Error("bad ref")))));
  const doc = { numPages: f.numPages ?? 4, getDestination, getPageIndex } as unknown as PdfDocument;
  return { doc, getDestination, getPageIndex };
}

const name = (n: string) => ({ name: n });

describe("pageOfDest", () => {
  it("resolves a named destination through the document", async () => {
    const { doc, getDestination } = fakeDoc({ names: { chap2: [REF, name("XYZ"), 100, 700, null] } });
    expect(await pageOfDest(doc, "chap2")).toBe(3);
    expect(getDestination).toHaveBeenCalledWith("chap2");
  });

  it("resolves an explicit destination with a ref and with a 0-based page number", async () => {
    const { doc } = fakeDoc();
    expect(await pageOfDest(doc, [REF, name("Fit")])).toBe(3);
    expect(await pageOfDest(doc, [0, name("Fit")])).toBe(1);
    expect(await pageOfDest(doc, [3, name("Fit")])).toBe(4);
  });

  it("refuses anything not shaped like a destination", async () => {
    const { doc, getPageIndex } = fakeDoc();
    for (const bad of [5, {}, null, undefined, true, [], [null], [-1], [1.5], [NaN], [Infinity], ["0"], [[REF]]]) {
      expect(await pageOfDest(doc, bad), JSON.stringify(bad)).toBeNull();
    }
    expect(getPageIndex).not.toHaveBeenCalledWith(null);
  });

  it("refuses a name longer than 2048 characters without asking the engine", async () => {
    const { doc, getDestination } = fakeDoc({ names: { ["n".repeat(2049)]: [0, name("Fit")], ["n".repeat(2048)]: [0, name("Fit")] } });
    expect(await pageOfDest(doc, "n".repeat(2049))).toBeNull();
    expect(getDestination).not.toHaveBeenCalled();
    expect(await pageOfDest(doc, "n".repeat(2048))).toBe(1);
  });

  it("refuses a lookup that rejects or gives nothing usable", async () => {
    expect(await pageOfDest(fakeDoc({ getDestination: () => Promise.reject(new Error("no")) }).doc, "x")).toBeNull();
    expect(await pageOfDest(fakeDoc({ names: {} }).doc, "missing")).toBeNull();
    expect(await pageOfDest(fakeDoc({ names: { odd: "not an array" as unknown as unknown[] } }).doc, "odd")).toBeNull();
    expect(await pageOfDest(fakeDoc({ names: { neg: [-1, name("Fit")] } }).doc, "neg")).toBeNull();
    expect(await pageOfDest(fakeDoc({ pageIndex: () => Promise.reject(new Error("no")) }).doc, [REF])).toBeNull();
    expect(await pageOfDest(fakeDoc({ pageIndex: async () => 1.5 }).doc, [REF])).toBeNull();
  });

  it("refuses a page outside 1..numPages", async () => {
    const { doc } = fakeDoc({ numPages: 4 });
    expect(await pageOfDest(doc, [4, name("Fit")])).toBeNull();
    expect(await pageOfDest(doc, [99])).toBeNull();
    expect(await pageOfDest(fakeDoc({ numPages: 2 }).doc, [REF])).toBeNull(); // the ref is page 3
    expect(await pageOfDest(fakeDoc({ pageIndex: async () => -1 }).doc, [REF])).toBeNull();
  });

  it("refuses a destination whose first entry cannot be read", async () => {
    const hostile = [REF, name("Fit")];
    Object.defineProperty(hostile, 0, { get() { throw new Error("hostile getter"); } });
    const { doc, getPageIndex } = fakeDoc({ names: { trap: hostile } });
    await expect(pageOfDest(doc, hostile)).resolves.toBeNull();
    await expect(pageOfDest(doc, "trap")).resolves.toBeNull();
    expect(getPageIndex).not.toHaveBeenCalled();
  });
});
