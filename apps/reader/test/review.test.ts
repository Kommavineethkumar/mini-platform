// Reviewing a versioned PDF together (Prompt 32), Reader's side: what leaves the device, anchors cut from the real page text
// (real pdf.js on generated PDFs, one of them with no text layer), opening a link at the passage, and the hash check.
import { describe, expect, it, vi } from "vitest";
import type { Block, ReadingModel } from "../src/reading/model";
import { bytesModel } from "./pdf-node";
import { synthPages } from "./synth-pdf";
import { anchorFor, collapse, explainReview, fetchRevision, fromBase64, locate, noteStatus, pageTexts, ReviewClient, reviewOpen, reviewTarget, sha256Hex, sharePlan, toBase64, uploadBody, type PortalApi } from "../src/review";

const V1 = synthPages([["Release plan", "This document proposes the 1.4 release."], ["Results", "The error rate fell to two percent after the fix."], ["Appendix A lists the raw measurements."]]);
const V2 = synthPages([["Results", "The error rate fell to two percent after the fix."], ["Release plan", "This document proposes the 1.4 release."]]);
const SCAN = synthPages([null, null]);

function fakeApi(answers: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const api: PortalApi = { request: vi.fn(async (_account: string, method: string, path: string, body?: unknown) => { calls.push({ method, path, body }); const a = answers[`${method} ${path}`]; if (a instanceof Error) throw a; return a as never; }) };
  return { api, calls };
}

describe("sharing a PDF for review", () => {
  it("sends this one file under its name alone, with its page text", async () => {
    const { model, doc } = await bytesModel(V1);
    const texts = pageTexts(model, doc.numPages);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain("error rate fell to two percent");
    const plan = sharePlan("reviews/drafts/release-plan.pdf", V1.length, texts);
    expect(plan).toMatchObject({ fileName: "release-plan.pdf", pages: 3, textPages: 3, tooBig: false });
    const body = uploadBody(plan, V1, texts);
    expect(Object.keys(body).sort()).toEqual(["fileName", "pages", "pdf"]);
    expect(fromBase64(body.pdf)).toEqual(V1);
    expect(JSON.stringify(body)).not.toContain("drafts");
    expect(sharePlan("C:\\Users\\me\\a.pdf", 10, []).fileName).toBe("a.pdf");
    expect(() => uploadBody(sharePlan("big.pdf", 300 * 1024, ["x"]), new Uint8Array(1), ["x"])).toThrow(/larger than 256 KB/);
  });

  it("a PDF without a text layer shares empty page text, takes page notes only, and opens at the page", async () => {
    const { model, doc } = await bytesModel(SCAN);
    const textless = !model || model.textLength < 20; // what the session decides
    expect(textless).toBe(true);
    const texts = pageTexts(null, doc.numPages);
    expect(texts).toEqual(["", ""]);
    expect(sharePlan("scan.pdf", SCAN.length, texts).textPages).toBe(0);
    expect(anchorFor(texts[0], "signature")).toBeNull();
    expect(locate(null, { reviewId: "drv_1", revision: 1, page: 2, quote: "signature" })).toEqual({ page: 2, exact: false, reason: "no_text" });
    expect(locate(null, { reviewId: "drv_1", revision: 1, page: 2 })).toEqual({ page: 2, exact: true });
  });
});

describe("anchors and links", () => {
  it("cuts the passage from the page's own text, so the Portal finds it exactly", async () => {
    const { model, doc } = await bytesModel(V1);
    const page2 = pageTexts(model, doc.numPages)[1];
    const a = anchorFor(page2, "  error rate\nfell to two   percent ")!;
    expect(a.quote).toBe("error rate fell to two percent");
    expect(page2).toContain(`${a.prefix}${a.quote}${a.suffix}`);
    expect(anchorFor(page2, "not on this page")).toBeNull();
  });

  it("uses a page note rather than pinning an ambiguous selection to the first matching passage", () => {
    const text = "Kickoff checklist: confirm the date. Release checklist: confirm the date.";
    expect(anchorFor(text, "confirm the date")).toBeNull();
    expect(anchorFor(text, "Release checklist: confirm the date")).toMatchObject({ quote: "Release checklist: confirm the date" });
  });

  it("knows the words of a line that ended inside one of them, and cites them as the page's own text has them", () => {
    const text = "The international committee met twice. 本合同自五月一日起生效，有效期为一年。";
    expect(anchorFor(text, "The inter-\nnational committee")).toMatchObject({ quote: "The international committee", prefix: "" });
    expect(anchorFor(text, "五月一日起生\n效，有效期")).toMatchObject({ quote: "五月一日起生效，有效期" });
    // A copy that was shared before has a space there.
    expect(anchorFor("本合同自五月一日起生 效，有效期", "日起生效")).toMatchObject({ quote: "日起生 效" });
    expect(anchorFor("co-operate and cooperate", "coo-\nperate")).toBeNull();
  });

  it("ends a long passage at whole letters and with no space, so it can be sent and is found again as it was kept", () => {
    const words = `${"abcd ".repeat(79)}wxyz tail end of the page`; // the 400th character is the space after "wxyz"
    const long = anchorFor(words, words.slice(0, 410))!;
    expect(long.quote.endsWith(" wxyz")).toBe(true);
    expect(words).toContain(`${long.prefix}${long.quote}${long.suffix}`);
    expect(anchorFor(words, long.quote)).toEqual(long);
    // Mathematical letters take two units each: a cut never leaves half of one, which the host refuses whole.
    const x = "\u{1d465}", math = `${x.repeat(20)}a proof of it ${x.repeat(20)}`;
    const odd = anchorFor(`${math}b`, "a proof of it")!, cut = anchorFor(`a${x.repeat(300)}`, `a${x.repeat(300)}`)!;
    for (const s of [odd.prefix, odd.suffix, cut.quote, cut.suffix, anchorFor(`${math}.`, " proof of it")!.prefix]) expect(s).toBe(s.replace(/\p{Surrogate}/gu, ""));
    expect(reviewTarget({ review: { reviewId: "drv_1", revision: 1, page: 1, quote: `a${x.repeat(300)}` } })?.quote).toBe(`a${x.repeat(199)}`);
  });

  it("opens a link at the block holding the passage, and says when it cannot mark it exactly", async () => {
    const v1 = await bytesModel(V1);
    const ref = { reviewId: "drv_1", revision: 1, page: 2, quote: "error rate fell to two percent" };
    const at = locate(v1.model, ref);
    expect(at.exact).toBe(true);
    expect(at.page).toBe(2);
    expect(v1.model!.pages[1].blocks.find((b) => b.id === at.blockId)?.text).toContain("two percent");
    // A comment made on the drawn page can hold the hyphen of a line's end.
    expect(locate(v1.model, { ...ref, quote: "error rate fell to two per- cent" })).toEqual(at);
    // The same reference against the revised copy: page 2 no longer has it, so the view falls back to the page text.
    const v2 = await bytesModel(V2);
    expect(locate(v2.model, ref)).toMatchObject({ page: 2, exact: false, reason: "passage_not_found" });
    expect(collapse(v2.model!.pages[0].text)).toContain("two percent");
  });

  it.each([
    { blocks: ["Kickoff: confirm the date.", "Release: confirm the date."], quote: "confirm the date" },
    { blocks: ["Confirm the", "release date."], quote: "confirm the release date" },
  ])("falls back to page text when the quote has no uniquely markable block: $quote", ({ blocks: lines, quote }) => {
    const blocks: Block[] = lines.map((text, ordinal) => ({
      type: "paragraph", id: `fixture-${ordinal}`, page: 1, ordinal, text, spans: [{ t: text }],
    }));
    const text = lines.join("\n");
    const model: ReadingModel = {
      version: 1, bodyHeight: 12, blocks, headings: [], text, textLength: text.length,
      pages: [{ pageNumber: 1, label: "1", hasImages: false, blocks, text }],
    };
    expect(locate(model, { reviewId: "drv_1", revision: 2, page: 1, quote }))
      .toEqual({ page: 1, exact: false, reason: "passage_not_found" });
  });

  it("reads a review reference from params or the open.review intent, and nothing that names a file", () => {
    const ref = { reviewId: "drv_1", revision: 2, page: 3, quote: "two percent", commentId: "drc_9" };
    expect(reviewTarget(reviewOpen(ref).params)).toEqual(ref);
    expect(reviewTarget({ intent: "open.review", data: { review: ref } })).toEqual(ref);
    expect(reviewTarget({ path: "papers/a.pdf" })).toBeNull();
    expect(reviewTarget({ review: { reviewId: "../etc", revision: 1, page: 1 } })).toBeNull();
    expect(reviewTarget({ review: { reviewId: "drv_1", revision: 0, page: 1 } })).toBeNull();
    expect(JSON.stringify(reviewOpen(ref))).not.toContain("path");
  });
});

describe("talking to the Portal", () => {
  it("opens only bytes that match the revision's recorded hash", async () => {
    const sha = await sha256Hex(V1);
    const meta = { revision: 1, fileName: "release-plan.pdf", sha256: sha, bytes: V1.length, pages: 3, textPages: 3, readable: true, createdAt: 1, createdBy: { id: "u", name: "Rahul" } };
    const good = fakeApi({ "GET /document-reviews/drv_1/revisions/1?pdf=1": { revision: meta, textLayer: true, pages: [], pdf: toBase64(V1) } });
    const r = await fetchRevision(new ReviewClient(good.api, "acct"), { reviewId: "drv_1", revision: 1, page: 2 });
    expect(r.bytes).toEqual(V1);
    const swapped = fakeApi({ "GET /document-reviews/drv_1/revisions/1?pdf=1": { revision: meta, textLayer: true, pages: [], pdf: toBase64(V2) } });
    await expect(fetchRevision(new ReviewClient(swapped.api, "acct"), { reviewId: "drv_1", revision: 1, page: 2 })).rejects.toThrow(/does not match/);
  });

  it("a comment quotes the revision and hash it was written on; a reply carries only its text", async () => {
    const { api, calls } = fakeApi({ "POST /document-reviews/drv_1/comments": { comment: {} }, "POST /document-reviews/drv_1/comments/drc_1/replies": { reply: {} } });
    const c = new ReviewClient(api, "acct");
    await c.comment("drv_1", { revision: 1, sha256: "abc" }, 2, "Which build?", { quote: "two percent", prefix: "to ", suffix: " after" });
    await c.comment("drv_1", { revision: 1, sha256: "abc" }, 3, "Drop this page?", null);
    await c.reply("drv_1", "drc_1", "The nightly.");
    expect(calls.map((x) => x.body)).toEqual([
      { revision: 1, contentHash: "abc", page: 2, body: "Which build?", quote: "two percent", prefix: "to ", suffix: " after" },
      { revision: 1, contentHash: "abc", page: 3, body: "Drop this page?" },
      { body: "The nightly." },
    ]);
  });

  it("says plainly what went wrong, including a viewer without access and a Reader without the grant", () => {
    expect(explainReview({ code: "not_found", status: 404 })).toMatch(/do not have access/);
    expect(explainReview({ code: "capability_not_granted" })).toMatch(/reading PDFs works without it/);
    expect(explainReview({ code: "conflict", detail: { code: "revision_unavailable" } })).toMatch(/no longer shared/);
  });

  it("describes a note on an older revision without moving it", () => {
    const anchor = { kind: "passage" as const, page: 2, quote: "two percent", prefix: null, suffix: null };
    expect(noteStatus({ revision: 1, anchor, onLatest: { revision: 2, state: "moved", pages: [1] } })).toBe("Written on revision 1, page 2. In revision 2 it is on page 1.");
    const page3 = { ...anchor, kind: "page" as const, quote: null, page: 3 };
    // A page that is gone, a page that is still there with other text, and a passage the new copy no longer holds are three different things.
    expect(noteStatus({ revision: 1, anchor: page3, onLatest: { revision: 2, state: "not_found", pages: [] } }, 2)).toBe("Written on revision 1, page 3. Revision 2 has no page 3: it has 2 pages.");
    expect(noteStatus({ revision: 1, anchor: { ...page3, page: 2 }, onLatest: { revision: 2, state: "not_found", pages: [] } }, 1)).toBe("Written on revision 1, page 2. Revision 2 has only 1 page, so this page is gone.");
    expect(noteStatus({ revision: 1, anchor: { ...page3, page: 1 }, onLatest: { revision: 2, state: "not_found", pages: [] } }, 2)).toBe("Written on revision 1, page 1. Revision 2 still has a page 1, but its text is different, so the note is not matched to it.");
    expect(noteStatus({ revision: 1, anchor, onLatest: { revision: 2, state: "not_found", pages: [] } }, 5)).toBe("Written on revision 1, page 2. Revision 2 no longer has this passage.");
    expect(noteStatus({ revision: 1, anchor: page3, onLatest: { revision: 2, state: "not_found", pages: [] } })).not.toMatch(/no longer has this page|is gone/); // the page count is not known: no claim about it
    expect(noteStatus({ revision: 1, anchor, onLatest: { revision: 2, state: "unknown", pages: [], reason: "no_text_layer" } })).toMatch(/no text layer/);
  });
});
