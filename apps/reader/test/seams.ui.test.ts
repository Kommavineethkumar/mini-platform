// @vitest-environment happy-dom
// Living seams in the Reader (src/seams.ts): a copy or drag names the PDF by a session id and the page (and paragraph)
// it starts on, never words or a path, and "Go to where it came from" reads that place back only in the same frame and
// workspace.
import { describe, expect, it, vi } from "vitest";
import { parseSeamPlace } from "@mini/types/seam";
import { sameWorkspace } from "../src/api";
import { blockIdAt, blockOrdinal, DOC_REFS_MAX, DocRefs, placeSeams, readerPlace, seamTarget, selectionSpot } from "../src/seams";

vi.mock("@mini/sdk", () => ({ mini: { typed: () => ({ call: async () => ({}) }) } }));

const WS_A = { workspace: "ws-a" };
const WS_B = { workspace: "ws-b" };
let n = 0;
const counter = () => `${(++n).toString(16).padStart(8, "0")}`;

describe("DocRefs", () => {
  it("gives one id per PDF and workspace, and reads it back", () => {
    const refs = new DocRefs(counter);
    const a = refs.refOf("papers/paper.pdf", WS_A);
    expect(a).toMatch(/^d-[a-z0-9]{8,32}$/);
    expect(refs.refOf("papers/paper.pdf", WS_A)).toBe(a);
    expect(refs.refOf("papers/paper.pdf", WS_B)).not.toBe(a);
    expect(refs.keptOf(a)).toEqual({ path: "papers/paper.pdf", context: WS_A });
    expect(refs.keptOf("d-unknown0")).toBeNull();
    expect(refs.keptOf(42)).toBeNull();
  });

  it("forgets the oldest past its cap, and everything on clear", () => {
    const refs = new DocRefs(counter);
    const first = refs.refOf("0.pdf", WS_A);
    for (let i = 1; i <= DOC_REFS_MAX; i++) refs.refOf(`${i}.pdf`, WS_A);
    expect(refs.size).toBe(DOC_REFS_MAX);
    expect(refs.keptOf(first)).toBeNull();
    refs.clear();
    expect(refs.size).toBe(0);
  });
});

describe("readerPlace", () => {
  it("is an id and numbers only, which the shell's check keeps as they are", () => {
    const refs = new DocRefs(counter);
    const place = readerPlace({ path: "papers/a paper (draft).pdf", page: 3, block: 2 }, refs, WS_A);
    expect(place).toEqual({ docRef: refs.refOf("papers/a paper (draft).pdf", WS_A), page: 3, block: 2 });
    expect(parseSeamPlace(place)).toEqual(place);
    expect(JSON.stringify(place)).not.toContain("paper");
  });

  it("leaves out a paragraph it cannot name, and names nothing without a workspace PDF or a page", () => {
    const refs = new DocRefs(counter);
    expect(readerPlace({ path: "a.pdf", page: 1 }, refs, WS_A)).not.toHaveProperty("block");
    expect(readerPlace({ path: "a.pdf", page: 1, block: -1 }, refs, WS_A)).not.toHaveProperty("block");
    expect(readerPlace({ path: "", page: 1 }, refs, WS_A)).toBeNull(); // a PDF picked from the computer, or a review
    expect(readerPlace({ path: "a.pdf", page: 0 }, refs, WS_A)).toBeNull();
    expect(readerPlace(null, refs, WS_A)).toBeNull();
  });
});

describe("seamTarget", () => {
  it("opens the PDF and page an id names, in the workspace it was made in", () => {
    const refs = new DocRefs(counter);
    const docRef = refs.refOf("papers/paper.pdf", WS_A);
    expect(seamTarget({ docRef, page: 4, block: 1 }, refs, WS_A, sameWorkspace)).toEqual({ path: "papers/paper.pdf", page: 4, block: 1 });
    expect(seamTarget({ docRef, page: "4" }, refs, WS_A, sameWorkspace)).toEqual({ path: "papers/paper.pdf", page: 1 });
  });

  it("says gone for an id it never made, or one made in another workspace", () => {
    const refs = new DocRefs(counter);
    const docRef = refs.refOf("papers/paper.pdf", WS_A);
    expect(seamTarget({ docRef: "d-0123456789", page: 1 }, refs, WS_A, sameWorkspace)).toBe("gone");
    expect(seamTarget({ docRef, page: 1 }, refs, WS_B, sameWorkspace)).toBe("gone");
  });

  it("leaves every other kind of params to the Reader", () => {
    const refs = new DocRefs(counter);
    expect(seamTarget({ path: "papers/paper.pdf", page: 2 }, refs, WS_A, sameWorkspace)).toBeNull();
    expect(seamTarget({ review: { reviewId: "r1", revision: 1, page: 1 } }, refs, WS_A, sameWorkspace)).toBeNull();
    expect(seamTarget(null, refs, WS_A, sameWorkspace)).toBeNull();
    expect(seamTarget([1], refs, WS_A, sameWorkspace)).toBeNull();
  });
});

describe("selectionSpot", () => {
  const select = (node: Node, from: number, to: number) => {
    const sel = window.getSelection();
    if (!sel) throw new Error("no selection");
    const range = document.createRange();
    range.setStart(node, from); range.setEnd(node, to);
    sel.removeAllRanges(); sel.addRange(range);
    return sel;
  };

  it("reads the page in the page view and the page and paragraph in the reading view", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div class="page" data-page="7"><span>Durable queues keep every write.</span></div>'
      + '<section class="rpage" data-page="9"><p data-block-id="p9-b2-abc">Batches flush on a timer.</p></section>'
      + '<ol><li class="thumb" data-page="2">2</li></ol><input>';
    document.body.append(root);
    const span = root.querySelector("span")?.firstChild as Node;
    expect(selectionSpot(root, select(span, 0, 7))).toEqual({ page: 7 });
    const para = root.querySelector("p")?.firstChild as Node;
    expect(selectionSpot(root, select(para, 0, 7))).toEqual({ page: 9, blockId: "p9-b2-abc" });
    const thumb = root.querySelector("li")?.firstChild as Node;
    expect(selectionSpot(root, select(thumb, 0, 1))).toBeNull(); // a thumbnail is not text
    const sel = select(span, 2, 2);
    expect(selectionSpot(root, sel)).toBeNull(); // nothing selected
    const outside = document.createElement("div");
    outside.innerHTML = '<div class="page" data-page="1">Elsewhere</div>';
    document.body.append(outside);
    expect(selectionSpot(root, select(outside.querySelector(".page")?.firstChild as Node, 0, 4))).toBeNull();
    expect(selectionSpot(null, sel)).toBeNull();
    root.remove(); outside.remove();
  });
  it("points a backward selection to the start of the copied passage", () => {
    const root = document.createElement("div");
    root.innerHTML = '<section class="rpage" data-page="7"><p data-block-id="first">First paragraph.</p></section>'
      + '<section class="rpage" data-page="8"><p data-block-id="last">Last paragraph.</p></section>';
    const [first, last] = [...root.querySelectorAll("p")].map((p) => p.firstChild);
    if (!first || !last) throw new Error("Missing selection endpoints");
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(last, 4);
    // A backward selection anchors at the end, but getRangeAt() uses document order.
    const selection = { rangeCount: 1, isCollapsed: false, anchorNode: last, focusNode: first, getRangeAt: () => range } as unknown as Selection;
    expect(selectionSpot(root, selection)).toEqual({ page: 7, blockId: "first" });
  });
});

describe("paragraphs by ordinal", () => {
  const model = { blocks: [{ id: "p3-b0-aa", page: 3, ordinal: 0 }, { id: "p3-b1-bb", page: 3, ordinal: 1 }, { id: "p4-b0-cc", page: 4, ordinal: 0 }] };
  it("names a paragraph by its place on its page, and finds it again", () => {
    expect(blockOrdinal(model, "p3-b1-bb", 3)).toBe(1);
    expect(blockOrdinal(model, "p3-b1-bb", 4)).toBeUndefined();
    expect(blockOrdinal(model, "missing", 3)).toBeUndefined();
    expect(blockOrdinal(null, "p3-b1-bb", 3)).toBeUndefined();
    expect(blockIdAt(model, 3, 1)).toBe("p3-b1-bb");
    expect(blockIdAt(model, 4, 1)).toBeUndefined();
    expect(blockIdAt(model, 3, undefined)).toBeUndefined();
  });
});

describe("placeSeams", () => {
  it("hands the shell's SDK the place function, and does nothing on an SDK without seams", () => {
    const stop = vi.fn();
    const place = vi.fn(() => stop);
    const where = () => ({ docRef: "d-00000001", page: 1 });
    expect(placeSeams(where, { place })).toBe(stop);
    expect(place).toHaveBeenCalledWith(where);
    expect(() => placeSeams(where, undefined)()).not.toThrow();
  });
});
