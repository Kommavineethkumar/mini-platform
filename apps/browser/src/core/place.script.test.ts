// @vitest-environment happy-dom
// Pins as places, the page scripts: reading where the person is, and bringing the page back there. Run here in a page made in
// happy-dom (which lays nothing out, so every box is empty: the block at the top of the view is not tested here, only the
// passage and the offset).
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureSpotScript, readRestore, readSpot, restoreSpotScript, type Spot } from "./place";

const run = (script: string): unknown => (0, eval)(script);
const page = (html: string) => { document.body.innerHTML = html; };
const ARTICLE = `
  <h1>Bulk API</h1>
  <p>Retries: the client sends the whole batch again.</p>
  <p>Partial failures are listed per item.</p>
  <script>var notText = "Partial failures are listed per item.";</script>
  <h2>Again</h2>
  <p>Note: <em>Partial failures</em>   are listed
     per item.</p>`;

function select(el: Element, from: number, to: number) {
  const range = document.createRange();
  range.setStart(el.firstChild!, from);
  range.setEnd(el.firstChild!, to);
  const s = window.getSelection()!;
  s.removeAllRanges();
  s.addRange(range);
}

afterEach(() => { window.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("reading the spot", () => {
  it("reads the offset and the selected passage with the words before it", () => {
    page(ARTICLE);
    const p = document.querySelectorAll("p")[1]!;
    select(p, 0, 16);
    const spot = readSpot(run(captureSpotScript()), 1)!;
    expect(spot).toMatchObject({ x: 0, y: 0, sel: "Partial failures" });
    expect(spot.pre!.endsWith("sends the whole batch again.")).toBe(true);
  });

  it("with nothing selected it keeps only where the page is", () => {
    page(ARTICLE);
    expect(readSpot(run(captureSpotScript()), 1)).toEqual({ x: 0, y: 0, at: 1 });
  });
});

describe("bringing the page back", () => {
  const spot = (extra: Partial<Spot>): Spot => ({ x: 0, y: 0, at: 1, ...extra });

  it("finds the passage again and selects it", () => {
    page(ARTICLE);
    const r = run(restoreSpotScript(spot({ sel: "Partial failures are listed per item." }), false));
    expect(r).toMatchObject({ sel: "found", moved: false });
    expect(String(window.getSelection())).toBe("Partial failures are listed per item.");
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.startContainer.parentElement).toBe(document.querySelectorAll("p")[1]);
  });

  it("tells two copies apart by the words before it, whatever the spacing and markup", () => {
    page(ARTICLE);
    const r = run(restoreSpotScript(spot({ sel: "Partial failures are listed per item.", pre: "Again Note:" }), false));
    expect(readRestore(r)).toEqual({ moved: false });
    const range = window.getSelection()!.getRangeAt(0);
    expect(range.startContainer.parentElement!.tagName).toBe("EM");
    expect(String(window.getSelection()).replace(/\s+/g, " ")).toBe("Partial failures are listed per item.");
  });

  it("a passage the page no longer has is moved; the fallback goes to the kept offset", () => {
    page("<p>Rewritten page, new words.</p>");
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    expect(run(restoreSpotScript(spot({ sel: "Partial failures", y: 900 }), false))).toMatchObject({ sel: "missing", moved: true });
    expect(scroll).not.toHaveBeenCalled(); // tried again later, while the page may still be drawing
    run(restoreSpotScript(spot({ sel: "Partial failures", y: 900 }), true));
    expect(scroll).toHaveBeenCalledWith(0, 900);
  });

  it("a block that sat at the top and is gone is moved", () => {
    page(ARTICLE);
    expect(run(restoreSpotScript(spot({ near: "A heading that was removed", nearTop: 0 }), true))).toMatchObject({ near: "missing", moved: true });
  });

  it("text inside a script never counts as the page's", () => {
    page(`<p>Only this.</p><script>var s = "Hidden words";</script>`);
    expect(run(restoreSpotScript(spot({ sel: "Hidden words" }), false))).toMatchObject({ moved: true });
  });

  it("a spot with only an offset scrolls there, unless the page is now shorter than it", () => {
    page(ARTICLE);
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    // happy-dom lays nothing out: the page has no height, so a deep offset is past its end.
    expect(run(restoreSpotScript(spot({ y: 5000 }), true))).toMatchObject({ moved: true });
    expect(run(restoreSpotScript(spot({ y: 0 }), true))).toMatchObject({ moved: false });
    expect(scroll).toHaveBeenCalledWith(0, 0);
  });
});

describe("words that are on the page and out of view", () => {
  const passage = (sel: string) => run(restoreSpotScript({ x: 0, y: 0, at: 1, sel }, false));

  it("opens each folded part the words are in, and no other", () => {
    page(`<details id="a"><summary>Costs</summary><details id="b"><summary>In March</summary><p>A cabin costs 210 euros.</p></details></details><details id="c"><summary>Other</summary><p>Nothing here.</p></details>`);
    expect(passage("A cabin costs 210 euros.")).toMatchObject({ sel: "found" });
    const open = [...document.querySelectorAll("details")].filter((d) => d.open).map((d) => d.id);
    expect(open).toEqual(["a", "b"]);
  });

  it("leaves a part folded when the words are its own heading", () => {
    page(`<details><summary><b>Costs in March</b></summary><p>A cabin costs 210 euros.</p></details>`);
    expect(passage("Costs in March")).toMatchObject({ sel: "found" });
    expect(document.querySelector("details")!.open).toBe(false);
  });

  it("shows what the page hides until it is found, and nothing it hides for good", () => {
    page(`<section hidden="until-found"><p>A cabin costs 210 euros.</p></section><section hidden><p>Kept back.</p></section>`);
    passage("A cabin costs 210 euros.");
    passage("Kept back.");
    expect([...document.querySelectorAll("section")].map((s) => s.getAttribute("hidden"))).toEqual([null, ""]);
  });

  it("scrolls a part of the page that scrolls by itself", () => {
    page(`<div id="box" style="overflow-y:auto"><p>A cabin costs 210 euros.</p></div>`);
    const box = document.getElementById("box")!;
    Object.defineProperties(box, { scrollHeight: { value: 2000 }, clientHeight: { value: 300 } });
    box.getBoundingClientRect = () => ({ top: 100, bottom: 400, left: 0, right: 0, width: 0, height: 300, x: 0, y: 100, toJSON() {} }) as DOMRect;
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue({ top: 1300, bottom: 1320, left: 0, right: 0, width: 0, height: 20, x: 0, y: 1300, toJSON() {} } as DOMRect);
    passage("A cabin costs 210 euros.");
    expect(box.scrollTop).toBe(1100);
  });
});
