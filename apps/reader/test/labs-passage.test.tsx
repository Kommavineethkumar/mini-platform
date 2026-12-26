// @vitest-environment happy-dom
// Lighting a passage of the reading model on the drawn page (Labs): finding its words among the page's text items however the
// layout cut them, joining its boxes into lines, and what the reading view shows for the same passage.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { joinLines, locatePassage, nthOnPage } from "../src/labs/passage";
import { passageMarks } from "../src/view/MarksLayer";
import { Reflow } from "../src/Reflow";
import { modelOf, must } from "./labs-kit";

const items = (...strs: string[]) => ({ strs, eol: strs.map(() => true) });
const words = (strs: string[], r: { item: number; start: number; end: number }[]) => r.map((x) => must(strs[x.item]).slice(x.start, x.end));

describe("finding a passage on the page", () => {
  it("matches through line breaks, a hyphenated word, ligatures, quotes and spacing", () => {
    const strs = ["Head", "The “Sup-", "plier” shall con", "ﬁrm  the o", "rder.", "Foot"];
    const at = locatePassage(items(...strs), { text: "The \"Supplier\" shall confirm the order.", marks: [[21, 28]] });
    expect(words(strs, at.text)).toEqual(["The “Sup", "plier” shall con", "ﬁrm  the o", "rder"]);
    expect("The \"Supplier\" shall confirm the order.".slice(21, 28)).toBe("confirm");
    expect(words(strs, at.marks)).toEqual(["con", "ﬁrm"]);
  });
  it("takes the one asked for when the page says it more than once, and the last one when there are fewer", () => {
    const strs = ["Not used.", "Fees", "Not used."];
    expect(locatePassage(items(...strs), { text: "Not used." }).text[0]?.item).toBe(0);
    expect(locatePassage(items(...strs), { text: "Not used.", nth: 1 }).text[0]?.item).toBe(2);
    expect(locatePassage(items(...strs), { text: "Not used.", nth: 7 }).text[0]?.item).toBe(2);
    expect(nthOnPage([{ id: "a", text: "Not used. Not used." }, { id: "b", text: "Fees" }, { id: "c", text: "Not used." }], "c", "Not used.")).toBe(2);
  });
  it("finds a passage broken up by something else piece by piece, and nothing when it is not there", () => {
    const strs = ["The supplier shall keep full records", "Figure 2: a chart of the records", "of every payment for at least six years."];
    const at = locatePassage(items(...strs), { text: "The supplier shall keep full records of every payment for at least six years." });
    expect(at.text.map((r) => r.item)).toEqual([0, 2]);
    expect(locatePassage(items(...strs), { text: "Nothing on this page reads like these words do at all." })).toEqual({ text: [], marks: [] });
    expect(locatePassage(items(...strs), { text: " … " })).toEqual({ text: [], marks: [] });
  });
  it("reads letters outside the basic plane without losing its place", () => {
    const strs = ["𝐀 and é then x"];
    expect(words(strs, locatePassage(items(...strs), { text: "é then" }).text)).toEqual(["é then"]);
  });
});

describe("drawing it", () => {
  it("joins the boxes of one line, and keeps two columns apart", () => {
    expect(joinLines([{ x: 0.1, y: 0.2, w: 0.1, h: 0.02 }, { x: 0.21, y: 0.201, w: 0.1, h: 0.02 }, { x: 0.6, y: 0.2, w: 0.1, h: 0.02 }, { x: 0.1, y: 0.23, w: 0.2, h: 0.02 }]).map((b) => [b.x, b.y, Math.round(b.w * 100) / 100]))
      .toEqual([[0.1, 0.2, 0.21], [0.6, 0.2, 0.1], [0.1, 0.23, 0.2]]);
  });
  it("marks the words that matter as current, or the whole passage when none are named", () => {
    const page = document.createElement("div"), strs = ["Pay the fee", "by May"];
    const rect = (x: number, y: number, w: number, h: number) => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y, toJSON: () => ({}) }) as DOMRect;
    page.getBoundingClientRect = () => rect(0, 0, 100, 100);
    document.body.append(page);
    const divs = strs.map((t) => { const d = document.createElement("span"); d.textContent = t; page.append(d); return d; });
    const real = document.createRange;
    // happy-dom lays nothing out: a letter is one unit wide, a line ten high.
    document.createRange = () => {
      const r = { node: null as Node | null, a: 0, b: 0, selectNodeContents(n: Node) { this.node = n; }, setStart(_n: Node, a: number) { this.a = a; }, setEnd(_n: Node, b: number) { this.b = b; },
        getClientRects() { const line = divs.findIndex((d) => d.firstChild === this.node); return [rect(this.a, line * 10, this.b - this.a, 10)]; } };
      return r as unknown as Range;
    };
    try {
      const all = passageMarks(divs, items(...strs), { text: "Pay the fee by May", marks: [[8, 11]] }, page);
      expect(all.map((m) => [m.current, !!m.passage, m.x, m.w])).toEqual([[false, true, 0, 0.11], [false, true, 0, 0.06], [true, false, 0.08, 0.03]]);
      expect(passageMarks(divs, items(...strs), { text: "Pay the fee" }, page)).toEqual([{ x: 0, y: 0, w: 0.11, h: 0.1, current: true, passage: true }]);
    } finally { document.createRange = real; page.remove(); }
  });

  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => render(null, host));
  it("lights the block in the reading view, and only it", async () => {
    const model = modelOf(["One line here.", "Another line there."], ["A third line."]);
    const id = must(model.pages[0]?.blocks[1]).id;
    const draw = (lit?: string | null) => act(() => render(<Reflow model={model} title="T" query="" fontPx={19} lineHeight={1.7} lit={lit} />, host));
    await draw(id);
    expect([...host.querySelectorAll("[data-lit]")].map((e) => e.textContent)).toEqual(["Another line there."]);
    await draw();
    expect(host.querySelectorAll("[data-lit]")).toHaveLength(0);
  });
});
