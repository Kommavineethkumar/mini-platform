import { describe, expect, it } from "vitest";
import type { Download } from "./downloads";
import { DEFAULT_PDF_LINKS, finishedPdf, pdfLinkAction, pdfLinkNote, readPdfLinks } from "./pdfLinks";

const row = (over: Partial<Download> = {}): Download => ({ id: "d1", name: "annual-report-2026.pdf", url: "https://fernhill.example/r.pdf", path: "/Users/s/Downloads/annual-report-2026.pdf", state: "completed", startedAt: 1, endedAt: 2, tabId: "t1", ...over });

describe("PDF links (BRW-33)", () => {
  it("reads the setting, defaulting to Reader", () => {
    expect(DEFAULT_PDF_LINKS).toBe("reader");
    expect(readPdfLinks("ask")).toBe("ask");
    expect(readPdfLinks("keep")).toBe("keep");
    expect(readPdfLinks("open")).toBe("reader");
    expect(readPdfLinks(undefined)).toBe("reader");
  });

  it("finds a PDF that just finished, and only once", () => {
    const started = row({ state: "started", endedAt: undefined });
    expect(finishedPdf([started], [row()])?.id).toBe("d1");
    expect(finishedPdf([], [row()])?.id).toBe("d1");
    expect(finishedPdf([row()], [row()])).toBeNull();
    expect(finishedPdf([started], [started])).toBeNull();
    expect(finishedPdf([], [row({ name: "photo.png", path: "/d/photo.png" })])).toBeNull();
    expect(finishedPdf([], [row({ path: undefined })])).toBeNull();
    expect(finishedPdf([], [row({ blocked: true })])).toBeNull();
  });

  it("opens in Reader, offers, or does nothing, by the setting and the tab", () => {
    const tab = { private: false, agent: false };
    expect(pdfLinkAction(row(), { setting: "reader", tab })).toBe("open");
    expect(pdfLinkAction(row(), { setting: "ask", tab })).toBe("offer");
    expect(pdfLinkAction(row(), { setting: "keep", tab })).toBe("none");
    expect(pdfLinkAction(row({ private: true }), { setting: "reader", tab })).toBe("none");
    expect(pdfLinkAction(row(), { setting: "reader", tab: { private: true, agent: false } })).toBe("none");
    expect(pdfLinkAction(row(), { setting: "reader", tab: { private: false, agent: true } })).toBe("none");
    expect(pdfLinkAction(row(), { setting: "reader", tab: null })).toBe("offer");
    expect(pdfLinkAction(row({ state: "failed" }), { setting: "reader", tab })).toBe("none");
  });

  it("says what happened", () => {
    expect(pdfLinkNote("open", "a.pdf")).toBe("Opening a.pdf in Reader");
    expect(pdfLinkNote("offer", "a.pdf")).toBe("a.pdf downloaded");
  });
});
