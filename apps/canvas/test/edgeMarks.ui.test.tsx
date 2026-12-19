// @vitest-environment happy-dom
// Edge marks (Labs): a tab on the edge of the view for each teammate whose pointer is out of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EDGE_GAP, EDGE_INSET, busy, centredOn, edgeLab, edgeSpot, initialOf, spread } from "../src/edgeMarks";
import { EdgeMarks } from "../src/EdgeTabs";

describe("the Edge marks switch", () => {
  it("is on only for an explicit true", () => {
    expect(edgeLab({ labsEdgeMarks: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsEdgeMarks: "true" }]) expect(edgeLab(s)).toBe(false);
  });
});

describe("where a tab goes", () => {
  it("is nowhere while the pointer is in view", () => {
    expect(edgeSpot({ x: 100, y: 100 }, 400, 300)).toBeNull();
    expect(edgeSpot({ x: Number.NaN, y: 0 }, 400, 300)).toBeNull();
    expect(edgeSpot({ x: 1000, y: 100 }, 30, 300)).toBeNull(); // a view too small for tabs
  });

  it("sits on the edge the pointer is past, pointing its way", () => {
    expect(edgeSpot({ x: 1000, y: 150 }, 400, 300)).toEqual({ x: 400 - EDGE_INSET, y: 150, angle: 0 });
    const left = edgeSpot({ x: -500, y: 150 }, 400, 300);
    expect(left?.x).toBe(EDGE_INSET);
    expect(Math.abs(left?.angle ?? 0)).toBe(180);
    const below = edgeSpot({ x: 200, y: 900 }, 400, 300);
    expect(below).toEqual({ x: 200, y: 300 - EDGE_INSET, angle: 90 });
    // Up and to the right: on whichever edge the line from the middle meets first.
    const corner = edgeSpot({ x: 2000, y: -2000 }, 400, 300);
    expect(corner?.y).toBe(EDGE_INSET);
    expect(corner?.angle).toBeCloseTo((Math.atan2(-2150, 1800) * 180) / Math.PI);
  });

  it("uses the nearest free slot on the same edge and leaves a clear mid-edge spot alone", () => {
    const right = 400 - EDGE_INSET, top = EDGE_INSET;
    const clear = { x: right, y: 170 };
    const out = spread([{ x: right, y: 100 }, { x: right, y: 105 }, { x: 200, y: top }, { x: 205, y: top }, clear], 400, 300);
    expect(out).toEqual([{ x: right, y: 100 }, { x: right, y: 100 + EDGE_GAP },
      { x: 200, y: top }, { x: 200 + EDGE_GAP, y: top }, clear]);
  });

  it("keeps each tab on its own edge when two edges meet", () => {
    const right = 400 - EDGE_INSET, bottom = 300 - EDGE_INSET;
    const [one, two] = spread([{ x: 370, y: bottom }, { x: right, y: 273 }], 400, 300);
    expect(one).toEqual({ x: 370, y: bottom });
    expect(two?.x).toBe(right);
    expect(Math.hypot((two?.x ?? 0) - 370, (two?.y ?? 0) - bottom)).toBeCloseTo(EDGE_GAP);
  });

  it("keeps all targets in order at their true positions when the edge has no free slot", () => {
    const right = 400 - EDGE_INSET, bottom = 60 - EDGE_INSET;
    const spots = [{ x: right, y: bottom, peer: "a" }, { x: right, y: bottom, peer: "b" }];
    expect(spread(spots, 400, 60)).toEqual(spots);
  });

  it.each([
    [{ x: EDGE_INSET, y: 276 }, { x: EDGE_INSET, y: 277 }, "y"],
    [{ x: 400 - EDGE_INSET, y: 276 }, { x: 400 - EDGE_INSET, y: 277 }, "y"],
    [{ x: 379, y: EDGE_INSET }, { x: 379.6, y: EDGE_INSET }, "x"],
    [{ x: 379, y: 300 - EDGE_INSET }, { x: 379.6, y: 300 - EDGE_INSET }, "x"],
  ] as const)("backs up on the original edge when forward spacing hits a bound (%j, %j)", (first, second, along) => {
    const result = spread([first, second], 400, 300);
    const rest = result[1];
    if (!rest) throw new Error("Missing second tab");
    expect(result[0]).toEqual(first);
    const fixed = along === "x" ? "y" : "x";
    expect(rest[fixed]).toBe(second[fixed]);
    expect(Math.round(first[along]) - Math.round(rest[along])).toBeGreaterThanOrEqual(EDGE_GAP);
    expect(rest[along]).toBeGreaterThanOrEqual(EDGE_INSET);
  });

  it("does not count adjacent blocked integer intervals as a space between edge marks", () => {
    const x = 400 - EDGE_INSET;
    const points = [{ x, y: 224 }, { x, y: 279 }, { x, y: 277 }];
    // At this x, the first two occupy consecutive blocked integer intervals; only y196 or above it fits.
    expect(spread(points, 400, 300)).toEqual([{ x, y: 224 }, { x, y: 279 }, { x, y: 196 }]);
  });

  it("keeps all edge marks bounded and deterministic when the view cannot fit the full gap", () => {
    const points = [0, 1, 2, 3, 4].map((n) => ({ key: `fixture-${n}`, x: 48 - EDGE_INSET, y: 25 }));
    const result = spread(points, 48, 48);
    expect(result.map((p) => p.key)).toEqual(points.map((p) => p.key));
    expect(result[0]).toEqual(points[0]);
    expect(spread(points, 48, 48)).toEqual(result);
    for (const mark of result) {
      expect(mark.x).toBe(48 - EDGE_INSET);
      expect(mark.y).toBeGreaterThanOrEqual(EDGE_INSET);
      expect(mark.y).toBeLessThanOrEqual(48 - EDGE_INSET);
    }
  });
});

describe("the rest", () => {
  it("centres a board point at the zoom the view has", () => {
    expect(centredOn({ x: 500, y: 300 }, { zoom: 2 }, 400, 200)).toEqual({ x: 400, y: 250, zoom: 2 });
  });
  it("wakes a tab while its person points, talks or moves shapes", () => {
    expect(busy({})).toBe(false);
    expect(busy({ live: {} })).toBe(false);
    for (const live of [{ laser: { s: 1 } }, { say: { text: "hi" } }, { drag: { ids: [] } }]) expect(busy({ live })).toBe(true);
  });
  it("shows one letter of the name", () => {
    expect(initialOf("vinny")).toBe("V");
    expect(initialOf("  ")).toBe("?");
    expect(initialOf("😀 Sam")).toBe("😀");
  });
});

describe("the tabs", () => {
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { render(null, host); host.remove(); });
  const peers = [
    { id: "a", session: "sa", name: "Asha", hue: 10, cursor: { x: 2000, y: 100 }, live: { laser: { s: 1 } } },
    { id: "b", session: "sb", name: "Ben", hue: 1, cursor: { x: 100, y: 100 } },
    { id: "c", session: "sc", name: "Cy", hue: 4 },
  ];

  it("shows a tab only for someone out of view, named for a screen reader, and goes there when pressed", () => {
    const go = vi.fn();
    act(() => { render(<EdgeMarks peers={peers} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={go} />, host); });
    const tabs = host.querySelectorAll<HTMLButtonElement>("button.edge-mark");
    expect(tabs).toHaveLength(1);
    const tab = tabs[0] as HTMLButtonElement;
    expect(tab.getAttribute("aria-label")).toBe("Go to Asha");
    expect(tab.getAttribute("data-peer-hue")).toBe("2");
    expect(tab.hasAttribute("data-busy")).toBe(true);
    expect(tab.textContent).toBe("A");
    act(() => { tab.click(); });
    expect(go).toHaveBeenCalledWith({ x: 2000, y: 100 }, { key: "sa", name: "Asha", hue: 10 }, false);
    // Shift held: Follow along takes it as "follow them" (the board decides; the tab only says so).
    act(() => { tab.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    expect(go).toHaveBeenLastCalledWith({ x: 2000, y: 100 }, { key: "sa", name: "Asha", hue: 10 }, true);
  });

  it("separates two corner targets without changing the exact board point each opens", () => {
    const go = vi.fn();
    const corner = [peers[0], peers[1]].map((peer, i) => ({ ...peer, cursor: i === 0 ? { x: 1100, y: 800 } : { x: 1280, y: 930 } }));
    act(() => { render(<EdgeMarks peers={corner} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={go} />, host); });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("button.edge-mark")];
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["Go to Asha", "Go to Ben"]);
    expect(tabs.map((tab) => tab.style.transform)).toEqual([
      "translate(380px, 280px) translate(-50%, -50%)",
      "translate(380px, 252px) translate(-50%, -50%)",
    ]);
    expect(go).not.toHaveBeenCalled();
    for (const tab of tabs) {
      tab.focus();
      expect(document.activeElement).toBe(tab);
      act(() => { tab.click(); });
    }
    expect(go.mock.calls.map((c) => c[0])).toEqual([{ x: 1100, y: 800 }, { x: 1280, y: 930 }]);
  });

  it("names same-name marks by their edge and visible order without changing their destinations", () => {
    const go = vi.fn();
    const positions = [
      { id: "low", session: "low-session", name: "Alex", hue: 6, cursor: { x: 1400, y: 580 } },
      { id: "left", session: "left-session", name: "Alex", hue: 5, cursor: { x: -900, y: 150 } },
      { id: "high", session: "high-session", name: "Alex", hue: 4, cursor: { x: 1400, y: -220 } },
      { id: "lee", session: "lee-session", name: "Lee", hue: 3, cursor: { x: 140, y: -900 } },
    ];
    act(() => { render(<EdgeMarks peers={positions} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={go} />, host); });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("button.edge-mark")];
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Go to Alex, right edge, 2 of 2", "Go to Alex, left edge", "Go to Alex, right edge, 1 of 2", "Go to Lee",
    ]);
    expect(tabs.map((tab) => tab.title)).toEqual(tabs.map((tab) => tab.getAttribute("aria-label")));
    expect(go).not.toHaveBeenCalled();
    act(() => { tabs[0]?.click(); });
    expect(go).toHaveBeenLastCalledWith({ x: 1400, y: 580 }, { key: "low-session", name: "Alex", hue: 6 }, false);
    act(() => { tabs[2]?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    expect(go).toHaveBeenLastCalledWith({ x: 1400, y: -220 }, { key: "high-session", name: "Alex", hue: 4 }, true);
  });

  it.each([
    { side: "left", x: -340, nearX: -338.5, tabX: 20, nearTabX: 21 },
    { side: "right", x: 740, nearX: 738.5, tabX: 380, nearTabX: 380 },
  ])("identifies a near-corner marker along the $side side after spreading", ({ side, x, nearX, tabX, nearTabX }) => {
    const go = vi.fn();
    const corner = [
      { id: "side", session: "side-session", name: "Alex", hue: 4, cursor: { x, y: -210 } },
      { id: "near", session: "near-session", name: "Alex", hue: 6, cursor: { x: nearX, y: -240 } },
    ];
    act(() => { render(<EdgeMarks peers={corner} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={go} />, host); });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("button.edge-mark")];
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      `Go to Alex, ${side} edge, 1 of 2`, `Go to Alex, ${side} edge, 2 of 2`,
    ]);
    expect(tabs.map((tab) => tab.style.transform)).toEqual([
      `translate(${tabX}px, 30px) translate(-50%, -50%)`, `translate(${nearTabX}px, 58px) translate(-50%, -50%)`,
    ]);
    act(() => { tabs[1]?.click(); });
    expect(go).toHaveBeenCalledWith({ x: nearX, y: -240 }, { key: "near-session", name: "Alex", hue: 6 }, false);
  });

  it("keeps same-position marks individually actionable in a saturated small pane", () => {
    const go = vi.fn();
    const stacked = [
      { id: "first", session: "first-session", name: "Alex", hue: 5, cursor: { x: 0, y: 30 } },
      { id: "second", session: "second-session", name: "Alex", hue: 7, cursor: { x: 0, y: 30 } },
    ];
    act(() => { render(<EdgeMarks peers={stacked} vp={{ x: 0, y: 0, zoom: 1 }} w={60} h={60} go={go} />, host); });
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("button.edge-mark")];
    expect(tabs.map((tab) => tab.style.transform)).toEqual(Array(2).fill("translate(20px, 30px) translate(-50%, -50%)"));
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["Go to Alex, left edge, 1 of 2", "Go to Alex, left edge, 2 of 2"]);
    act(() => { tabs[0]?.click(); tabs[1]?.click(); });
    expect(go).toHaveBeenNthCalledWith(1, { x: 0, y: 30 }, { key: "first-session", name: "Alex", hue: 5 }, false);
    expect(go).toHaveBeenNthCalledWith(2, { x: 0, y: 30 }, { key: "second-session", name: "Alex", hue: 7 }, false);
  });

  it("keeps two lower-right edge marks separate when the second has no room below", () => {
    const nearCorner = [
      { id: "one", session: "s-one", name: "First fixture peer", hue: 1, cursor: { x: 1000, y: 710 } },
      { id: "two", session: "s-two", name: "Second fixture peer", hue: 2, cursor: { x: 1100, y: 785 } },
    ];
    const go = vi.fn();
    const vp = { x: 0, y: 0, zoom: 1 };
    const show = (next: typeof nearCorner) => act(() => {
      render(<EdgeMarks peers={next} vp={vp} w={400} h={300} go={go} />, host);
    });
    const point = (name: string) => {
      const node = host.querySelector<HTMLButtonElement>(`button[aria-label="Go to ${name}"]`);
      const transform = node?.style.transform.match(/^translate\((-?\d+)px, (-?\d+)px\)/);
      if (!transform) throw new Error(`Missing rendered edge position for ${name}`);
      return { x: Number(transform[1]), y: Number(transform[2]) };
    };

    show(nearCorner);
    expect(host.querySelectorAll("button.edge-mark")).toHaveLength(2);
    const first = point("First fixture peer"), second = point("Second fixture peer");
    expect(first).toEqual({ x: 400 - EDGE_INSET, y: 276 });
    expect(second.x).toBe(first.x);
    expect(second.y).toBeGreaterThanOrEqual(EDGE_INSET);
    expect(second.y).toBeLessThanOrEqual(300 - EDGE_INSET);

    const [offscreen, moving] = nearCorner;
    if (!offscreen || !moving) throw new Error("Missing fixture peers");
    show([offscreen, { ...moving, cursor: { x: 100, y: 100 } }]);
    expect(host.querySelectorAll("button.edge-mark")).toHaveLength(1);
    expect(point("First fixture peer")).toEqual(first);
    expect(go).not.toHaveBeenCalled();
    expect(Math.abs(second.y - first.y)).toBeGreaterThanOrEqual(EDGE_GAP);
  });

  it("shows nothing when everyone is in view", () => {
    act(() => { render(<EdgeMarks peers={peers.slice(1)} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={() => {}} />, host); });
    expect(host.querySelector(".edge-marks")).toBeNull();
  });
});
