import { describe, expect, it, vi } from "vitest";
import { viewOfSnapshot } from "./collab";
import { fallbackFor, handOffReview, noteWhere, REVIEW_INTENT, type RevisionText } from "./docReview";

const ref = { reviewId: "drv_1", revision: 1, page: 2, quote: "two percent", commentId: "drc_1" };
const rev: RevisionText = {
  review: { id: "drv_1", projectId: "p1" },
  revision: { revision: 1, fileName: "release-plan.pdf" },
  textLayer: true,
  pages: [{ page: 1, text: "Release plan", hasText: true }, { page: 2, text: "The error rate fell to\ntwo percent after the fix.", hasText: true }],
};

describe("opening a review note", () => {
  it("hands the note to whichever app opens reviews, with no file path", async () => {
    const send = vi.fn(async () => ({ ok: true }));
    expect(await handOffReview(send, ref)).toBe("opened");
    expect(send).toHaveBeenCalledWith({ intent: REVIEW_INTENT, data: { review: ref } });
    expect(JSON.stringify(send.mock.calls)).not.toContain("path");
  });

  it("with no Reader installed, falls back to the page text and marks the passage", async () => {
    expect(await handOffReview(async () => ({ ok: false, status: "no_handler" }), ref)).toBe("unavailable");
    expect(await handOffReview(async () => { throw new Error("intent failed"); }, ref)).toBe("failed");
    expect(await handOffReview(async () => ({ ok: false, status: "pending" }), ref)).toBe("pending");
    expect(await handOffReview(async () => ({ ok: false, status: "cancelled" }), ref)).toBe("cancelled");
    const f = fallbackFor(rev, ref);
    expect(f).toMatchObject({ page: 2, hasText: true, quote: "two percent", before: "The error rate fell to\n", after: " after the fix." });
  });

  it("keeps line breaks while matching the literal quoted words across them", () => {
    const text = "Launch plan\n\nBudget (Q3):\n+$2.\n\nNext steps";
    const page: RevisionText = { ...rev, pages: [{ page: 2, text, hasText: true }] };
    const fallback = fallbackFor(page, { ...ref, quote: "Budget (Q3): +$2." });
    expect(fallback).toMatchObject({ text, before: "Launch plan\n\n", quote: "Budget (Q3):\n+$2.", after: "\n\nNext steps" });
  });

  it("a page without a text layer says so instead of showing nothing", () => {
    const scan: RevisionText = { ...rev, textLayer: false, pages: [{ page: 1, text: "", hasText: false }] };
    expect(fallbackFor(scan, { ...ref, page: 1 })).toMatchObject({ hasText: false, text: "" });
  });

  it("says where a note on an older revision stands, without moving it", () => {
    const anchor = { kind: "passage" as const, page: 2, quote: "two percent" };
    expect(noteWhere({ revision: 1, anchor, onLatest: { revision: 2, state: "moved", pages: [1] } })).toBe("Page 2 of revision 1, now on page 1");
    expect(noteWhere({ revision: 2, anchor, onLatest: { revision: 2, state: "current", pages: [2] } })).toBe("Page 2");
    expect(noteWhere({ revision: 1, anchor, onLatest: { revision: 2, state: "unknown", pages: [], reason: "no_text_layer" } })).toBe("Page 2 of revision 1. Mini cannot tell where it is in revision 2, as that page has no text");
  });

  it("the Shared view shows a review revision as its page text, never the PDF bytes", () => {
    const v = viewOfSnapshot({ type: "pdf-revision", version: 1, revision: 2, fileName: "plan.pdf", pages: [{ page: 1, text: "Hello" }, { page: 2, text: "" }], pdf: "JVBERi0xLjQK" });
    expect(v.kind).toBe("text");
    const text = (v as { text: string }).text;
    expect(text).toContain("Revision 2 of plan.pdf");
    expect(text).toContain("Page 2: (no text layer)");
    expect(text).not.toContain("JVBER");
    // The Portal sends snapshot content as a JSON string.
    const raw = JSON.stringify({ bytes: 9, fileName: "plan.pdf", pages: [{ page: 1, text: "Hello" }], pdf: "JVBERi0xLjQK", revision: 1, type: "pdf-revision" });
    expect((viewOfSnapshot(raw) as { text: string }).text).toMatch(/^Revision 1 of plan.pdf/);
  });
});
