// What the Reader hands Notes (notesHandoff.ts): the capture sheet's fields for a selection, a page and the document, and
// the "Kept about this" panel's subject. A workspace PDF is named by its path and page; a picked file has no path.
import { describe, expect, it } from "vitest";
import { paragraphsOf } from "../src/notebook/useReadingNote";
import { MAX_SHARED_TEXT, documentCapture, keptAboutView, shareText, upTo } from "../src/notesHandoff";
import { citation } from "../src/reading/queries";
import type { ReadingModel } from "../src/reading/model";
import { passageRequest } from "../src/sendTo";

const DOC = { title: "Attention", path: "papers/attention.pdf", page: 3 };
const PICKED = { title: "Scan", path: "", page: 2 };

describe("shareText", () => {
  it("a selection in a workspace PDF: the selection, the title, and where it is", () => {
    expect(shareText(DOC, "  the passage  ", "whole page", "[Attention, p. 3] “the passage”")).toEqual({ intent: "share.text", to: "dev.mini.notes", data: { text: "the passage", title: "Attention", sourceTitle: "Attention", app: "Reader", path: "papers/attention.pdf", page: 3 } });
  });
  it("no selection: the page's text; a page with no text layer: the citation, so the intent is never empty", () => {
    expect(shareText(DOC, "", "page text", "[Attention, p. 3]").data.text).toBe("page text");
    expect(shareText(DOC, "", "   ", "[Attention, p. 3]").data.text).toBe("[Attention, p. 3]");
  });
  it("a picked PDF has no path: the citation is in the text, as before", () => {
    expect(shareText(PICKED, "", "page text", "[Scan, p. 2]")).toEqual({ intent: "share.text", to: "dev.mini.notes", data: { text: "[Scan, p. 2]\n\npage text", title: "Scan", sourceTitle: "Scan", app: "Reader" } });
    expect(shareText(PICKED, "quote", "page text", "[Scan, p. 2] “quote”").data.text).toBe("[Scan, p. 2] “quote”");
  });
  it("a long passage of a picked PDF goes whole: its citation quotes only the start", () => {
    const model = { pages: [{ blocks: [] }, { blocks: [] }] } as unknown as ReadingModel, long = "The soil is warm in the evening. ".repeat(40).trim();
    const cited = citation("Scan", model, 2, long), { text } = shareText(PICKED, long, "", cited.text, citation("Scan", model, 2).text).data;
    expect(cited.text.endsWith("…”")).toBe(true);
    expect(text).toBe(`[Scan, p. 2]\n\n${long}`);
  });
  it("says where words were too long to go along, in whole words, and never cuts what fits", () => {
    const long = "word ".repeat(6000).trim(), out = shareText(DOC, long, "", "").data.text;
    expect(out.length).toBeLessThanOrEqual(MAX_SHARED_TEXT);
    expect(out.endsWith("word\n\n(The rest was too long to send.)")).toBe(true);
    expect(paragraphsOf(long)).toBe(out);
    expect(paragraphsOf(`${"a ".repeat(100)}\n \nb`)).toBe(`${"a ".repeat(100).trim()}\n\nb`);
    expect(passageRequest(DOC, { text: long, from: 3 }, "Attention, p. 3")?.data.text).toBe(`> ${long}\n\n[Attention, p. 3]`);
    expect(upTo(`${"x".repeat(60)}😀😀`, 95)).toBe(`${"x".repeat(60)}😀😀`);
  });
  it("cuts long text and titles", () => {
    const out = shareText({ ...DOC, title: "t".repeat(400) }, "x".repeat(30_000), "", "");
    expect(out.data.text.length).toBe(MAX_SHARED_TEXT);
    expect(out.data.title).toHaveLength(300);
  });
});

describe("documentCapture and keptAboutView", () => {
  it("name the workspace PDF and the page on screen, in Notes' own views", () => {
    expect(documentCapture(DOC)).toEqual({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title: "Attention", path: "papers/attention.pdf", page: 3, app: "Reader", prefer: "bookmark" } } });
    expect(keptAboutView(DOC)).toEqual({ app: "dev.mini.notes", view: "about", slot: "sidebar-panel", params: { path: "papers/attention.pdf", page: 3, title: "Attention" } });
  });
  it("offer nothing for a PDF with no workspace path", () => {
    expect(documentCapture(PICKED)).toBeNull();
    expect(keptAboutView(PICKED)).toBeNull();
  });
});

describe("a PDF that came from the web", () => {
  const web = "https://example.org/attention.pdf";
  it("hands its address over beside its path, and cites it on a line of its own", () => {
    expect(shareText({ ...DOC, web }, "words", "", "c").data).toMatchObject({ path: "papers/attention.pdf", page: 3, web });
    expect(documentCapture({ ...DOC, web })?.params.capture.web).toBe(web);
    expect(shareText({ ...PICKED, web }, "words", "", "c").data).not.toHaveProperty("web");
  });
});
