// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Dialog, Tabs, markScrollEdges, markScrollEdgesX, scrollEdges, tabScrollLeft, useScrollEdges } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

describe("scrollEdges", () => {
  it("names the edges that hide content", () => {
    expect(scrollEdges(0, 100, 100)).toBe("");
    expect(scrollEdges(0, 100, 300)).toBe("below");
    expect(scrollEdges(200, 100, 300)).toBe("above");
    expect(scrollEdges(80, 100, 300)).toBe("both");
  });
  it("ignores fractional scroll positions at either end", () => {
    expect(scrollEdges(1.5, 100, 300)).toBe("below");
    expect(scrollEdges(198.5, 100, 300)).toBe("above");
    expect(scrollEdges(0, 100, 101.5)).toBe("");
  });
});

describe("useScrollEdges", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  const size = (el: HTMLElement, client: number, scroll: number) => {
    Object.defineProperty(el, "clientHeight", { configurable: true, value: client });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: scroll });
  };
  function List({ rows }: { rows: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useScrollEdges(ref, rows);
    return <div id="list" class="mini-scroll-fade" ref={(el) => { ref.current = el; if (el) size(el, 100, rows * 40); }}>{Array.from({ length: rows }, (_, i) => <div key={i}>row {i}</div>)}</div>;
  }

  // Scroll events are coalesced into one animation frame, so wait for that frame instead of expecting an instant mark.
  const scrolled = (el: HTMLElement) => act(async () => {
    el.dispatchEvent(new Event("scroll"));
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  });

  it("marks a list that has rows below, follows scrolling, and clears when everything fits", async () => {
    act(() => { render(<List rows={10} />, root); });
    const el = present(document.getElementById("list"));
    expect(el.dataset.more).toBe("below");
    el.scrollTop = 120; await scrolled(el);
    expect(el.dataset.more).toBe("both");
    el.scrollTop = 300; await scrolled(el);
    expect(el.dataset.more).toBe("above");
    el.scrollTop = 0;
    act(() => { render(<List rows={2} />, root); });
    expect(el.dataset.more).toBeUndefined();
  });

  it("markScrollEdges returns what it wrote", () => {
    const el = document.createElement("div"); size(el, 50, 500);
    expect(markScrollEdges(el)).toBe("below");
    expect(el.getAttribute("data-more")).toBe("below");
  });
});

describe(".mini-scroll-fade", () => {
  const css = readFileSync("src/tokens.css", "utf8");
  it("fades each marked edge and leaves an unmarked box unmasked", () => {
    for (const v of ["below", "above", "both"]) expect(css).toMatch(new RegExp(`\\.mini-scroll-fade\\[data-more="${v}"\\][^{]*\\{[^}]*mask-image`));
    expect(css).not.toMatch(/\.mini-scroll-fade\s*\{[^}]*mask-image/);
  });
  it("keeps the edge sharp for people who asked for more contrast", () => {
    expect(css).toMatch(/data-contrast="more"\] \.mini-scroll-fade\[data-more\][^{]*\{[^}]*mask-image: none/);
  });
});

describe(".mini-scroll-fade-top", () => {
  const css = readFileSync("src/tokens.css", "utf8");
  it("fades only the top edge, and only while content is hidden above", () => {
    expect(css).toMatch(/\.mini-scroll-fade-top\[data-more="above"\], \.mini-scroll-fade-top\[data-more="both"\]\s*\{[^}]*mask-image: linear-gradient\(to bottom, transparent, black/);
    expect(css).not.toMatch(/\.mini-scroll-fade-top\[data-more="below"\]/);
    expect(css).not.toMatch(/\.mini-scroll-fade-top\s*\{[^}]*mask-image/);
  });
  it("stays sharp for more contrast and forced colors", () => {
    expect(css).toMatch(/data-contrast="more"\] \.mini-scroll-fade-top\[data-more\][^{]*\{[^}]*mask-image: none/);
    expect(css).toMatch(/forced-colors: active\) \{[^}]*\.mini-scroll-fade-top\[data-more\]/);
  });
});

describe("a tab strip with more tabs than fit", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const css = readFileSync("src/tokens.css", "utf8");

  it("marks the side that hides tabs, from either reading direction", () => {
    const el = document.createElement("div");
    const size = (left: number) => { for (const [k, v] of [["scrollLeft", left], ["clientWidth", 300], ["scrollWidth", 900]] as const) Object.defineProperty(el, k, { configurable: true, value: v }); };
    size(0); expect(markScrollEdgesX(el)).toBe("end"); expect(el.dataset.moreX).toBe("end");
    size(200); expect(markScrollEdgesX(el)).toBe("both");
    size(600); expect(markScrollEdgesX(el)).toBe("start");
    size(-600); expect(markScrollEdgesX(el)).toBe("start");
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: 300 });
    Object.defineProperty(el, "scrollLeft", { configurable: true, value: 0 });
    expect(markScrollEdgesX(el)).toBe(""); expect(el.dataset.moreX).toBeUndefined();
  });
  it("scrolls only as far as it takes to show the selected tab and a little of its neighbour", () => {
    expect(tabScrollLeft(0, 300, 40, 80)).toBe(0);
    expect(tabScrollLeft(0, 300, 280, 80)).toBe(92);
    expect(tabScrollLeft(400, 300, 100, 80)).toBe(68);
    expect(tabScrollLeft(400, 300, 10, 80)).toBe(0);
  });
  it("keeps every tab on one line, ellipsizes a long label and gives it a tooltip", () => {
    const strip = present(css.match(/\n\.mini-tabs \{([^}]*)\}/))[1];
    expect(strip).toMatch(/overflow-x:\s*auto/);
    expect(strip).toMatch(/max-width:\s*100%/);
    const tab = present(css.match(/\n\.mini-tabs > button \{([^}]*)\}/))[1];
    expect(tab).toMatch(/flex:\s*none/);
    expect(tab).toMatch(/white-space:\s*nowrap/);
    expect(tab).toMatch(/text-overflow:\s*ellipsis/);
    const long = "Customer Research Interviews Synthesis v2";
    act(() => { render(<Tabs label="Files" value="a" onChange={() => {}} items={[{ value: "a", label: long }, { value: "b", label: "Notes" }]} />, root); });
    expect([...root.querySelectorAll("[role=tab]")].map((b) => b.getAttribute("title"))).toEqual([long, null]);
  });
});

describe("a dialog whose body is taller than it", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const tall = (el: HTMLElement) => {
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 900 });
  };

  it("has a body that can fade its cut edge, and marks it once rows arrive", async () => {
    act(() => { render(<Dialog title="Keyboard shortcuts" onClose={() => {}}><p>one</p></Dialog>, root); });
    const body = present(document.querySelector<HTMLElement>(".mini-dialog .db"));
    expect(body.classList.contains("mini-scroll-fade")).toBe(true);
    expect(body.dataset.more).toBeUndefined();
    tall(body);
    body.appendChild(document.createElement("p"));
    // The mark is written on the next frame. Let the observer ask for that frame first, then wait for one of our own: frames run in
    // the order they were asked for. A zero timer alone races the frame, and sometimes runs before it.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(body.dataset.more).toBe("below");
  });
});
