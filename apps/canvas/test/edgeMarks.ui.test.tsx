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

  it("shows nothing when everyone is in view", () => {
    act(() => { render(<EdgeMarks peers={peers.slice(1)} vp={{ x: 0, y: 0, zoom: 1 }} w={400} h={300} go={() => {}} />, host); });
    expect(host.querySelector(".edge-marks")).toBeNull();
  });
});
