// What the Reader hands Notes (notesHandoff.ts): the capture sheet's fields for a selection, a page and the document, and
// the "Kept about this" panel's subject. A workspace PDF is named by its path and page; a picked file has no path.
import { describe, expect, it } from "vitest";
import { MAX_SHARED_TEXT, citeWithWeb, documentCapture, keptAboutView, shareText } from "../src/notesHandoff";

const DOC = { title: "Attention", path: "papers/attention.pdf", page: 3 };
const PICKED = { title: "Scan", path: "", page: 2 };

describe("shareText", () => {
  it("a selection in a workspace PDF: the selection, the title, and where it is", () => {
    expect(shareText(DOC, "  the passage  ", "whole page", "[Attention, p. 3] “the passage”")).toEqual({ intent: "share.text", data: { text: "the passage", title: "Attention", sourceTitle: "Attention", app: "Reader", path: "papers/attention.pdf", page: 3 } });
  });
  it("no selection: the page's text; a page with no text layer: the citation, so the intent is never empty", () => {
    expect(shareText(DOC, "", "page text", "[Attention, p. 3]").data.text).toBe("page text");
    expect(shareText(DOC, "", "   ", "[Attention, p. 3]").data.text).toBe("[Attention, p. 3]");
  });
  it("a picked PDF has no path: the citation is in the text, as before", () => {
    expect(shareText(PICKED, "", "page text", "[Scan, p. 2]")).toEqual({ intent: "share.text", data: { text: "[Scan, p. 2]\n\npage text", title: "Scan", sourceTitle: "Scan", app: "Reader" } });
    expect(shareText(PICKED, "quote", "page text", "[Scan, p. 2] “quote”").data.text).toBe("[Scan, p. 2] “quote”");
  });
  it("cuts long text and titles", () => {
    const out = shareText({ ...DOC, title: "t".repeat(400) }, "x".repeat(30_000), "", "");
    expect(out.data.text).toHaveLength(MAX_SHARED_TEXT);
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
    expect(citeWithWeb("[Attention, p. 3]", web)).toBe(`[Attention, p. 3]\n${web}`);
    expect(citeWithWeb("[Attention, p. 3]", undefined)).toBe("[Attention, p. 3]");
  });
});
