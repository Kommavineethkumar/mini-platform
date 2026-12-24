// "Send to…" in the Reader (src/sendTo.ts): exactly what leaves for a passage and for the kept excerpts.
import { describe, expect, it } from "vitest";
import { openTarget } from "../src/policy";
import { excerptsRequest, passageRequest, plainPassage } from "../src/sendTo";
import type { Excerpt } from "../src/study/model";
import { excerptsMarkdown, shareDoc } from "../src/study/share";

const doc = { title: "Deep-sea vents", path: "papers/vents.pdf" };

it("the words alone, for a note that quotes and cites them itself: one line a paragraph", () => {
  expect(plainPassage("Vents were\nfound in 1977.\n \nLife was\nthere.")).toBe("Vents were found in 1977.\n\nLife was there.");
});

describe("passageRequest", () => {
  it("quotes the passage with its page, and opens the PDF there again", () => {
    const r = passageRequest(doc, { text: "Vents were\nfound in 1977.\n \nLife was\nthere.", from: 14 }, "Deep-sea vents, p. 12 (pdf 14)");
    expect(r).toEqual({ intent: "share.text", choose: true, data: {
      text: "> Vents were found in 1977.\n>\n> Life was there.\n\n[Deep-sea vents, p. 12 (pdf 14)]", title: "Deep-sea vents, p. 12 (pdf 14)",
      back: { view: "main", params: { path: "papers/vents.pdf", page: 14 } },
    } });
    expect(openTarget(r?.data.back?.params)).toEqual({ path: "papers/vents.pdf", page: 14 });
  });
  it("has no way back for a PDF from the computer, and is nothing without words", () => {
    expect(passageRequest({ title: "Long", path: "" }, { text: "a", from: 1 }, "Long, p. 1")?.data).toEqual({ text: "> a\n\n[Long, p. 1]", title: "Long, p. 1" });
    expect(passageRequest(doc, { text: " \n ", from: 1 }, "x")).toBeNull();
  });
});

describe("excerptsRequest", () => {
  const e = (id: string, page: number, quote: string, note = ""): Excerpt => ({ id, page, quote, note, rects: [{ x: 1, y: 2, w: 3, h: 4 }], rot: 0, parent: null, chapter: "Heat", hue: "amber", at: 5 });
  it("sends the excerpts as Copy excerpts writes them, with the way back to a PDF that is the only one", () => {
    const one = shareDoc(doc, [e("x1", 4, "It is hot", "Check this"), e("x2", 5, "Very")]);
    const r = excerptsRequest([one]);
    expect(r?.data).toEqual({ text: excerptsMarkdown([one]), title: "2 excerpts from Deep-sea vents", back: { view: "main", params: { path: "papers/vents.pdf" } } });
    expect(r?.data.text).toContain("— Deep-sea vents, p. 4");
    expect(r?.data.text).not.toContain("papers/vents.pdf");
    expect(excerptsRequest([one, shareDoc({ title: "Other", path: "o.pdf" }, [e("x3", 1, "More")])])?.data).toMatchObject({ title: "3 excerpts from 2 PDFs" });
    expect(excerptsRequest([one, one])?.data).not.toHaveProperty("back");
    expect(excerptsRequest([])).toBeNull();
  });
});
