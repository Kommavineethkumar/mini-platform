// @vitest-environment happy-dom
// useFlip: a reorder starts each moved element at its old place and lets it travel; reduced motion leaves it alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { useFlip } from "./index";

const ROW = 40;
let root: HTMLElement;
let frames: FrameRequestCallback[];

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames[id - 1] = () => {}; });
  // Layout stand-in: every list item is one 40 px row, at its index in the list; everything else sits at the origin.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.tagName === "LI" && this.parentElement ? [...this.parentElement.children].indexOf(this) * ROW : 0;
    return { left: 0, top, right: 100, bottom: top + ROW, width: 100, height: ROW, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function List({ order, duration }: { order: string[]; duration?: number }) {
  const ref = useRef<HTMLUListElement>(null);
  useFlip(order, ref, { duration });
  return <ul ref={ref}>{order.map((k) => <li key={k} id={k}>{k}</li>)}</ul>;
}
const mount = (order: string[], duration?: number) => act(() => { render(<List order={order} duration={duration} />, root); });
const item = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
const runFrames = () => act(() => { for (const f of frames.splice(0)) f(0); });

describe("useFlip", () => {
  it("commits a long reorder once and animates only rows that can cross the viewport", () => {
    vi.stubGlobal("innerHeight", ROW * 3);
    const order = Array.from({ length: 100 }, (_, i) => `row${i}`);
    mount(order);
    const reads = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    reads.mockClear();
    mount(order.slice(1));
    expect(reads.mock.calls.length).toBeLessThanOrEqual(99 + 2); // rows, origin, one commit
    expect(item("row3").style.transform).toBe("translate(0px, 40px)");
    expect(item("row99").style.transform).toBe("");
    mount(["row99", ...order.slice(1, -1)]);
    expect(item("row99").style.transform).toBe("translate(0px, 3920px)");
  });

  it("does nothing on the first render or when the order is unchanged", () => {
    mount(["a", "b", "c"]);
    mount(["a", "b", "c"]);
    for (const id of ["a", "b", "c"]) expect(item(id).style.transform).toBe("");
    expect(frames).toHaveLength(0);
  });

  it("starts each moved element at its old place, then lets it travel with the motion tokens", () => {
    mount(["a", "b", "c"]);
    mount(["c", "a", "b"]);
    // c went from row 2 to row 0: it starts 80 px lower. a and b each went down one row: they start 40 px higher.
    expect(item("c").style.transform).toBe("translate(0px, 80px)");
    expect(item("a").style.transform).toBe("translate(0px, -40px)");
    expect(item("b").style.transform).toBe("translate(0px, -40px)");
    expect(item("c").style.transition).toBe("none");
    runFrames();
    expect(item("c").style.transform).toBe("");
    expect(item("c").style.transition).toContain("transform");
    expect(item("c").style.transition).toContain("--dur-layout");
    expect(item("c").style.transition).toContain("--ease");
  });

  it("leaves elements that did not move alone, and takes an explicit duration", () => {
    mount(["a", "b", "c"], 200);
    mount(["a", "c", "b"], 200);
    expect(item("a").style.transform).toBe("");
    expect(item("b").style.transform).toBe("translate(0px, -40px)");
    runFrames();
    expect(item("b").style.transition).toContain("200ms");
  });

  it("restores the element's styles when the move ends", () => {
    mount(["a", "b"]);
    mount(["b", "a"]);
    runFrames();
    act(() => { item("a").dispatchEvent(new Event("transitionend")); });
    expect(item("a").style.transition).toBe("");
    expect(item("a").style.transform).toBe("");
  });

  it("does nothing under reduced motion, and still tracks places for the next reorder", () => {
    mount(["a", "b", "c"]);
    document.documentElement.setAttribute("data-motion", "reduced");
    mount(["c", "a", "b"]);
    for (const id of ["a", "b", "c"]) expect(item(id).style.transform).toBe("");
    expect(frames).toHaveLength(0);
    document.documentElement.removeAttribute("data-motion");
    mount(["a", "c", "b"]);
    // Measured from the reduced-motion order (c, a, b), not from the first one.
    expect(item("a").style.transform).toBe("translate(0px, 40px)");
    expect(item("c").style.transform).toBe("translate(0px, -40px)");
    expect(item("b").style.transform).toBe("");
  });
});
