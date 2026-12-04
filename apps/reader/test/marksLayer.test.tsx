// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import type { PageMatch } from "../src/view/find";
import { MAX_PAGE_MARKS, MarksLayer, marksFor, rectsFor } from "../src/view/MarksLayer";

// happy-dom lays nothing out, so measures are stubbed: the page element's box is assigned on the element, and a range's
// client rects come from its span's `data-left` / `data-top`, ten pixels a character and twenty tall. A span with
// `data-wrap` breaks after its first character, giving a second rect on the next line.
const CHAR = 10, LINE = 20;

function stubRanges() {
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
    const span = this.startContainer.parentElement!;
    const left = Number(span.dataset.left), top = Number(span.dataset.top);
    const { startOffset: s, endOffset: e } = this;
    const rect = (l: number, t: number, w: number) => ({ left: l, top: t, width: w, height: LINE, right: l + w, bottom: t + LINE });
    if (span.dataset.wrap !== undefined && s < 1 && e > 1) {
      return [rect(left + s * CHAR, top, (1 - s) * CHAR), rect(left, top + LINE, (e - 1) * CHAR)] as unknown as DOMRectList;
    }
    return [rect(left + s * CHAR, top, (e - s) * CHAR)] as unknown as DOMRectList;
  });
}

const boxOf = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
};

/** A page element at (100, 50), 400 x 200, holding a text layer whose own box is elsewhere (it must not be used). */
function page() {
  const pageEl = document.createElement("div");
  const layer = document.createElement("div");
  pageEl.append(layer);
  document.body.append(pageEl);
  boxOf(pageEl, 100, 50, 400, 200);
  boxOf(layer, 0, 0, 1000, 1000);
  const span = (text: string, left: number, top: number, o: { wrap?: boolean; attach?: boolean } = {}) => {
    const s = document.createElement("span");
    if (text) s.textContent = text;
    s.dataset.left = String(left);
    s.dataset.top = String(top);
    if (o.wrap) s.dataset.wrap = "";
    if (o.attach !== false) layer.append(s);
    return s;
  };
  return { pageEl, span };
}

beforeEach(stubRanges);
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe("rectsFor", () => {
  it("gives a range's box in fractions of the page box", () => {
    const { pageEl, span } = page();
    const divs = [span("needle", 140, 70)];
    // Characters 1..3 sit at x 150..170, y 70..90: (50, 20) into a 400 x 200 box.
    expect(rectsFor(divs, [{ item: 0, start: 1, end: 3 }], pageEl)).toEqual([{ x: 0.125, y: 0.1, w: 0.05, h: 0.1 }]);
  });

  it("gives one box per client rect, for every range in order", () => {
    const { pageEl, span } = page();
    const divs = [span("ab", 100, 50, { wrap: true }), span("cd", 300, 150)];
    expect(rectsFor(divs, [{ item: 0, start: 0, end: 2 }, { item: 1, start: 0, end: 1 }], pageEl)).toEqual([
      { x: 0, y: 0, w: 0.025, h: 0.1 },
      { x: 0, y: 0.1, w: 0.025, h: 0.1 },
      { x: 0.5, y: 0.5, w: 0.025, h: 0.1 },
    ]);
  });

  it("skips, without throwing, a missing span, one not in the document, one with no text and one shorter than the range", () => {
    const { pageEl, span } = page();
    const shown = span("ok", 100, 50);
    const divs = [span("gone", 100, 50, { attach: false }), span("", 100, 50), span("abc", 100, 50), shown];
    const ranges = [
      { item: 0, start: 0, end: 2 }, // not in the document
      { item: 1, start: 0, end: 0 }, // no text node
      { item: 2, start: 1, end: 4 }, // the text is 3 long
      { item: 9, start: 0, end: 1 }, // no span (past the engine's cap)
      { item: 3, start: 0, end: 2 },
    ];
    expect(rectsFor(divs, ranges, pageEl)).toEqual([{ x: 0, y: 0, w: 0.05, h: 0.1 }]);
  });

  it("clips a box to the page box and drops one wholly outside it or with no area", () => {
    const { pageEl, span } = page();
    // Starts 20 px left of the page and 10 px above it: 30 px wide and 20 tall, 10 x 10 of it inside.
    const divs = [span("abc", 80, 40), span("x", 600, 60), span("y", 100, 260), span("z", 200, 100)];
    const ranges = [{ item: 0, start: 0, end: 3 }, { item: 1, start: 0, end: 1 }, { item: 2, start: 0, end: 1 }, { item: 3, start: 0, end: 0 }];
    expect(rectsFor(divs, ranges, pageEl)).toEqual([{ x: 0, y: 0, w: 0.025, h: 0.05 }]);
  });

  it("gives nothing for a page box with no width or no height", () => {
    const { pageEl, span } = page();
    const divs = [span("abc", 100, 50)];
    boxOf(pageEl, 100, 50, 0, 200);
    expect(rectsFor(divs, [{ item: 0, start: 0, end: 2 }], pageEl)).toEqual([]);
    boxOf(pageEl, 100, 50, 400, 0);
    expect(rectsFor(divs, [{ item: 0, start: 0, end: 2 }], pageEl)).toEqual([]);
  });
});

describe("marksFor", () => {
  /** `n` one-character matches, one per span, on a page box wide enough to hold them all side by side. */
  function many(n: number) {
    const { pageEl, span } = page();
    boxOf(pageEl, 0, 0, 100_000, 200);
    const divs = Array.from({ length: n }, (_, i) => span("a", i * CHAR, 0));
    const matches: PageMatch[] = divs.map((_, i) => ({ ordinal: i, ranges: [{ item: i, start: 0, end: 1 }], snippet: "a" }));
    return { pageEl, divs, matches, xOf: (i: number) => (i * CHAR) / 100_000 };
  }

  it("marks every box of the current match current and the rest not", () => {
    const { pageEl, divs, matches, xOf } = many(3);
    expect(marksFor(divs, matches, 1, pageEl).map((m) => [m.x, m.current])).toEqual([[xOf(0), false], [xOf(1), true], [xOf(2), false]]);
    expect(marksFor(divs, matches, null, pageEl).some((m) => m.current)).toBe(false);
  });

  it(`draws at most ${MAX_PAGE_MARKS} boxes, the first ones, and keeps the current match's even beyond them`, () => {
    const { pageEl, divs, matches, xOf } = many(MAX_PAGE_MARKS + 100);
    const plain = marksFor(divs, matches, null, pageEl);
    expect(plain).toHaveLength(MAX_PAGE_MARKS);
    expect(plain.at(-1)!.x).toBe(xOf(MAX_PAGE_MARKS - 1));
    const beyond = marksFor(divs, matches, MAX_PAGE_MARKS + 50, pageEl);
    expect(beyond).toHaveLength(MAX_PAGE_MARKS);
    expect(beyond.filter((m) => m.current).map((m) => m.x)).toEqual([xOf(MAX_PAGE_MARKS + 50)]);
    expect(beyond.at(-2)!.x).toBe(xOf(MAX_PAGE_MARKS - 2));
    // Builds over two thousand elements twice; on a loaded machine that passes the default five seconds.
  }, 20_000);
});

describe("MarksLayer", () => {
  const host = () => { const h = document.createElement("div"); document.body.append(h); return h; };

  it("is hidden from assistive tech, takes no pointer events and covers the page box", () => {
    const h = host();
    render(<MarksLayer rects={[{ x: 0.125, y: 0.1, w: 0.05, h: 0.1, current: false }]} />, h);
    const layer = h.querySelector<HTMLElement>(".marksLayer")!;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.style.pointerEvents).toBe("none");
    expect([layer.style.position, layer.style.width, layer.style.height]).toEqual(["absolute", "100%", "100%"]);
    expect([layer.style.left, layer.style.top].map(parseFloat)).toEqual([0, 0]);
    render(null, h);
  });

  it("draws a box per rect in inline percent geometry, `mark` or `mark current`", () => {
    const h = host();
    render(<MarksLayer rects={[{ x: 0.125, y: 0.1, w: 0.05, h: 0.1, current: false }, { x: 0.5, y: 0.25, w: 0.25, h: 0.5, current: true }]} />, h);
    const marks = [...h.querySelectorAll<HTMLElement>(".marksLayer > div")];
    expect(marks.map((m) => m.className)).toEqual(["mark", "mark current"]);
    expect(marks.map((m) => [m.style.position, m.style.left, m.style.top, m.style.width, m.style.height])).toEqual([
      ["absolute", "12.5%", "10%", "5%", "10%"],
      ["absolute", "50%", "25%", "25%", "50%"],
    ]);
    render(null, h);
  });

  it("renders nothing for no rects", () => {
    const h = host();
    render(<MarksLayer rects={[]} />, h);
    expect(h.childNodes).toHaveLength(0);
    render(null, h);
  });
});
