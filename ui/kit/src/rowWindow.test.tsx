// @vitest-environment happy-dom
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LONG_LIST, rowRange, rowRuns, useRowWindow, type RowWindow } from "./index";

describe("rowRange", () => {
  it("draws what is in sight and about a screenful either side", () => {
    expect(rowRange(5000, 30, 0, 300)).toEqual([0, 24]);
    const [from, to] = rowRange(5000, 30, 30_000, 300);
    expect(from).toBeLessThanOrEqual(990);
    expect(to).toBeGreaterThanOrEqual(1020);
    expect(to - from).toBeLessThan(60);
  });
  it("ends with the list, also when the box is still scrolled past a list that became shorter", () => {
    expect(rowRange(5000, 30, 149_700, 300)[1]).toBe(5000);
    expect(rowRange(500, 30, 149_700, 300)).toEqual([490, 500]);
  });
});

describe("rowRuns", () => {
  const drawn = (runs: ReturnType<typeof rowRuns>) => runs.flatMap((r) => Array.from({ length: r.to - r.from }, (_, i) => r.from + i));
  const all = (runs: ReturnType<typeof rowRuns>) => runs.reduce((n, r) => n + r.skip + r.to - r.from, 0);
  it("accounts for every row, with the kept ones drawn on their own", () => {
    const runs = rowRuns(1000, 100, 104, [3, 700, 101, -1, 1000]);
    expect(drawn(runs)).toEqual([3, 100, 101, 102, 103, 700]);
    expect(all(runs)).toBe(1000);
    expect(runs.at(-1)?.key).toBe("end");
  });
  it("joins a kept row that touches the rows in sight", () => {
    expect(rowRuns(1000, 100, 104, [99, 104]).map((r) => [r.from, r.to])).toEqual([[99, 105], [1000, 1000]]);
  });
});

describe("useRowWindow", () => {
  let root: HTMLElement, win: RowWindow, left: [number, number][];
  const HEIGHT = 300, PITCH = 30;
  function List({ count }: { count: number }) {
    const box = useRef<HTMLDivElement>(null);
    win = useRowWindow(box, { count, guess: { pitch: PITCH, gap: 0 }, measure: () => undefined, onLeave: (a, b) => { left.push([a, b]); } });
    const runs = win.long ? rowRuns(count, win.from, win.to) : [{ key: "in", skip: 0, from: 0, to: count }];
    return <div ref={box} class="box">{runs.flatMap((run, n) => [win.long && <i key={run.key} style={{ height: `${win.room(run.skip, n > 0)}px` }} />,
      ...Array.from({ length: run.to - run.from }, (_, i) => <b key={run.from + i}>{run.from + i}</b>)])}</div>;
  }
  const rows = () => [...root.querySelectorAll("b")].map((b) => Number(b.textContent));
  const box = () => root.querySelector(".box") as HTMLElement;
  beforeEach(() => { left = []; root = document.body.appendChild(document.createElement("div")); vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(HEIGHT); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

  it("draws a list of ordinary length whole", () => {
    act(() => render(<List count={LONG_LIST} />, root));
    expect(rows()).toHaveLength(LONG_LIST);
    expect(root.querySelector("i")).toBeNull();
  });
  it("draws a long one a part at a time and keeps its whole height", () => {
    act(() => render(<List count={5000} />, root));
    expect(rows().length).toBeLessThan(60);
    const tall = () => [...root.querySelectorAll("i")].reduce((h, i) => h + Number.parseFloat(i.style.height), 0) + rows().length * PITCH;
    expect(tall()).toBe(5000 * PITCH);
    act(() => { box().scrollTop = 60_000; box().dispatchEvent(new Event("scroll")); });
    expect(rows()).toContain(2000);
    expect(rows()).toContain(2009);
    expect(rows()).not.toContain(0);
    expect(tall()).toBe(5000 * PITCH);
    expect(left.at(-1)?.[0]).toBeGreaterThan(1900);
  });
  it("shows a row that is not drawn yet, and a list that got shorter", () => {
    act(() => render(<List count={5000} />, root));
    act(() => win.show(4999));
    expect(rows()).toContain(4999);
    act(() => render(<List count={600} />, root));
    expect(rows()).toContain(599);
    act(() => win.show(0));
    expect(box().scrollTop).toBe(0);
    expect(rows()[0]).toBe(0);
  });
});
