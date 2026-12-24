// "Send to…" in the Reader (src/sendTo.ts): exactly what leaves for a passage and for the kept excerpts.
import { describe, expect, it } from "vitest";
import { openTarget } from "../src/policy";
import { passageRequest, studyRequest } from "../src/sendTo";
import type { Excerpt, MapBranch } from "../src/study/model";

const doc = { title: "Deep-sea vents", path: "papers/vents.pdf" };

describe("passageRequest", () => {
  it("quotes the passage with its page, and opens the PDF there again", () => {
    const r = passageRequest(doc, { text: "Vents were\nfound in 1977.\n \nLife was\nthere.", page: 14 }, "Deep-sea vents, p. 12 (pdf 14)");
    expect(r).toEqual({ intent: "share.text", choose: true, data: {
      text: "> Vents were found in 1977.\n>\n> Life was there.\n\n[Deep-sea vents, p. 12 (pdf 14)]", title: "Deep-sea vents, p. 12 (pdf 14)",
      back: { view: "main", params: { path: "papers/vents.pdf", page: 14 } },
    } });
    expect(openTarget(r?.data.back?.params)).toEqual({ path: "papers/vents.pdf", page: 14 });
  });
  it("has no way back for a PDF from the computer, and is nothing without words", () => {
    expect(passageRequest({ title: "Long", path: "" }, { text: "a", page: 1 }, "Long, p. 1")?.data).toEqual({ text: "> a\n\n[Long, p. 1]", title: "Long, p. 1" });
    expect(passageRequest(doc, { text: " \n ", page: 1 }, "x")).toBeNull();
  });
});

describe("studyRequest", () => {
  const e = (id: string, page: number, quote: string, note = ""): Excerpt => ({ id, page, quote, note, rects: [{ x: 1, y: 2, w: 3, h: 4 }], rot: 0, parent: null, chapter: "PRIVATE-chapter", hue: "amber", at: 5 });
  const map: MapBranch[] = [
    { title: "", page: 0, cards: [{ excerpt: e("x1", 1, "First"), children: [] }] },
    { title: "Heat", page: 3, cards: [{ excerpt: e("x2", 4, "It is hot", "Check\nthis"), children: [{ excerpt: e("x3", 5, "Very"), children: [] }] }] },
  ];
  it("lists the excerpts under their chapters with the person's words, and nothing of how they are kept", () => {
    const r = studyRequest(doc, map, (p) => (p === 1 ? "i" : String(p)));
    expect(r?.data).toEqual({
      text: "- “First” (p. i)\n\n## Heat\n\n- “It is hot” (p. 4)\n  Check this\n  - “Very” (p. 5)",
      title: "Excerpts from Deep-sea vents", back: { view: "main", params: { path: "papers/vents.pdf" } },
    });
    expect(studyRequest(doc, [], String)).toBeNull();
  });
});
