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

  it("moves tabs that would overlap apart along their edge", () => {
    const right = 400 - EDGE_INSET;
    const out = spread([{ x: right, y: 100 }, { x: right, y: 105 }, { x: 200, y: EDGE_INSET }, { x: 205, y: EDGE_INSET }], 400, 300);
    expect(out[1]).toEqual({ x: right, y: 100 + EDGE_GAP + 5 });
    expect(out[3]?.x).toBe(205 + EDGE_GAP);
    expect(out[3]?.y).toBe(EDGE_INSET);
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
    expect(go).toHaveBeenCalledWith({ x: 2000, y: 100 });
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

  it.each(["foreground", "background", "newer focus"])("checks %s when the queued board handoff runs", async (state) => {
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    const elsewhere = document.createElement("button");
    document.body.append(canvas, elsewhere);
    const board = { current: canvas }, go = vi.fn();
    const focus = vi.spyOn(canvas, "focus");
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const show = (next: typeof peers) => act(() => {
      render(<EdgeMarks peers={next} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={go} board={board} />, host);
    });
    try {
      show(peers);
      const mark = host.querySelector<HTMLButtonElement>('button[aria-label="Go to Asha"]');
      if (!mark) throw new Error("Missing focused peer marker");
      mark.focus();
      expect(document.activeElement).toBe(mark);
      show(peers.map((peer) => peer.id === "a" ? { ...peer, cursor: { x: 100, y: 100 } } : peer));
      expect(mark.isConnected).toBe(false);
      expect(board.current).toBe(canvas);
      expect(canvas.isConnected).toBe(true);
      expect(focus).not.toHaveBeenCalled();
      // Cleanup ran in the foreground, but its microtask has not yet handed off focus.
      if (state === "background") foreground.mockReturnValue(false);
      if (state === "newer focus") elsewhere.focus();
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      expect(focus).toHaveBeenCalledTimes(state === "foreground" ? 1 : 0);
      if (state === "foreground") expect(document.activeElement).toBe(canvas);
      if (state === "newer focus") expect(document.activeElement).toBe(elsewhere);
      expect(go).not.toHaveBeenCalled();
    } finally {
      foreground.mockRestore();
      focus.mockRestore();
      canvas.remove();
      elsewhere.remove();
    }
  });

  it("shows nothing when everyone is in view", () => {
    act(() => { render(<EdgeMarks peers={peers.slice(1)} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={() => {}} />, host); });
    expect(host.querySelector(".edge-marks")).toBeNull();
  });
});
