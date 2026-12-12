// The real pdf.js, fed only through a range transport over a RangeSource with tiny slices: proves the byte-range plumbing end to end.
import { describe, expect, it, vi } from "vitest";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import type { PdfDocument } from "../src/pdf";
import { explain } from "../src/api";
import { SourceTransport } from "../src/pdf-engine";
import { makeRangeSource } from "../src/ranged";
import { extractModel, extractionOrder, previewModel, PREVIEW_PAGES } from "../src/reading/extract";
import { synthPdf } from "./synth-pdf";

const pdfjs = pdfjsModule as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;

describe("PDFDataRangeTransport over chunked reads", () => {
  it("opens a 60-page PDF and extracts its text while reading it only in slices", async () => {
    const bytes = synthPdf(60);
    const slice = 2048;
    const read = vi.fn(async (o: number, l: number) => bytes.slice(o, o + l));
    const source = makeRangeSource(bytes.length, bytes.slice(0, slice), read, slice, 4);
    const fail = vi.fn();
    const doc = await pdfjs.getDocument({ range: new SourceTransport(source, fail), rangeChunkSize: 1024, disableAutoFetch: true, disableStream: true, isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
    expect(doc.numPages).toBe(60);
    const model = await extractModel(doc, { startPage: 40, onPreview: () => {} });
    expect(model!.pages).toHaveLength(60);
    expect(model!.pages[39]!.text).toMatch(/Page 40 of 60/);
    expect(model!.text).toMatch(/Synthetic body text for page 60/);
    expect(fail).not.toHaveBeenCalled();
    expect(read.mock.calls.length).toBeGreaterThan(2); // really ranged, not one whole read
    expect(read.mock.calls.every(([o, l]) => o % slice === 0 && l <= slice)).toBe(true);
    void doc.destroy();
  }, 30_000);
});

describe("viewport-first extraction", () => {
  it("reads from the start page forward, with the page just before it interleaved, then outward", () => {
    expect(extractionOrder(10, 5)).toEqual([5, 4, 6, 7, 3, 8, 9, 2, 10, 1]);
    expect(extractionOrder(3, 1)).toEqual([1, 2, 3]);
    expect(extractionOrder(3, 99)).toEqual([3, 2, 1]); // clamped to the last page
    expect(extractionOrder(0, 1)).toEqual([]);
  });

  it("offers a preview after the first pages: the near pages are real, the rest are pending placeholders at the right index", async () => {
    const doc = await pdfjs.getDocument({ data: synthPdf(80), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
    const seen: { pending: number; page50: string; partial?: true }[] = [];
    let done = 0;
    const model = await extractModel(doc, {
      startPage: 50, onProgress: (n) => { done = n; },
      onPreview: (m) => { seen.push({ pending: m.pages.filter((p) => p.pending).length, page50: m.pages[49]!.text, partial: m.partial }); expect(done).toBe(PREVIEW_PAGES); },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ pending: 80 - PREVIEW_PAGES, partial: true });
    expect(seen[0]!.page50).toMatch(/Page 50 of 80/);
    expect(model!.partial).toBeUndefined();
    expect(model!.pages.some((p) => p.pending)).toBe(false);
    void doc.destroy();
  }, 30_000);

  it("a short book gets no preview (it would only flash)", async () => {
    const doc = await pdfjs.getDocument({ data: synthPdf(5), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
    const onPreview = vi.fn();
    await extractModel(doc, { onPreview });
    expect(onPreview).not.toHaveBeenCalled();
    void doc.destroy();
  });

  it("previewModel keeps page labels for placeholders", () => {
    const m = previewModel(new Map(), 3, ["i", "ii", "iii"]);
    expect(m.pages.map((p) => [p.pageNumber, p.label, p.pending])).toEqual([[1, "i", true], [2, "ii", true], [3, "iii", true]]);
  });
});

describe("opening a PDF without a workspace folder", () => {
  const message = "no folder is available for this app (the workspace has no folder, or the granted folders do not exist)";
  const guidance = "No folder is available for this workspace. Open a folder first, or choose a PDF from your computer.";

  it("offers recovery when the host sends its actual forbidden/no-folder reason", () => {
    expect(explain({ code: "forbidden", message, detail: { reason: "no_workspace_folder" } })).toBe(guidance);
    expect(explain({ code: "forbidden", message, detail: { detail: { reason: "no_workspace_folder" }, action: "reader.open.v1" } })).toBe(guidance);
    expect(explain({ code: "forbidden", message })).toBe(guidance);
  });

  it("keeps an unrelated refusal distinct from having no folder", () => {
    expect(explain({ code: "forbidden", message: "This file is protected.", detail: { reason: "protected_path" } })).toBe("This file is protected.");
    expect(explain({ code: "not_found", message: "No such file" })).toContain("That PDF is not in the workspace");
  });
});
