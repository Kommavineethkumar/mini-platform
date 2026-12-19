// @vitest-environment happy-dom
// Laser (Labs): a fading trail everyone on the board sees, and loops that ring shapes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { liveOf } from "../src/collab";
import {
  LASER_FADE_MS, LASER_SEND, RING_MAX, RING_MS, closesLoop, emptyTrail, glow, ingest, inside, laserLab, liveLaser, prune, ringed, segments, sendOf, strokeAdd,
  type Stroke,
} from "../src/laser";
import { LaserLayer, type LaserHandle } from "../src/LaserLayer";

const circle = (cx: number, cy: number, r: number, n = 24) =>
  Array.from({ length: n + 1 }, (_, i) => ({ x: cx + r * Math.cos((i / n) * 2 * Math.PI), y: cy + r * Math.sin((i / n) * 2 * Math.PI) }));

describe("the Laser switch", () => {
  it("is on only for an explicit true", () => {
    expect(laserLab({ labsLaser: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsLaser: "true" }, { labsLaser: 1 }]) expect(laserLab(s)).toBe(false);
  });
});

describe("what travels in presence", () => {
  it("sends the latest points of a stroke, rounded, numbered from where they start", () => {
    const st: Stroke = { s: 3, n: 0, pts: [] };
    for (let i = 0; i < 20; i++) strokeAdd(st, { x: i + 0.4, y: 2 * i + 0.6 });
    const l = sendOf(st);
    expect(l.s).toBe(3);
    expect(l.pts).toHaveLength(LASER_SEND);
    expect(l.from).toBe(20 - LASER_SEND);
    expect(l.pts[0]).toEqual([4, 9]);
    expect(sendOf(st, ["a"]).ring).toEqual(["a"]);
    expect(sendOf(st, []).ring).toBeUndefined();
  });

  it("rides in live beside the rest, and alone keeps presence alive", () => {
    const laser = { s: 1, from: 0, pts: [[1, 2]] as [number, number][] };
    expect(liveOf({ laser })).toEqual({ laser });
    expect(liveOf({ say: { text: "hi", done: false }, laser })).toEqual({ say: { text: "hi", done: false }, laser });
    expect(liveOf({})).toBeNull();
  });

  it("reads a peer's laser only when it is well formed", () => {
    expect(liveLaser({ live: { laser: { s: 1, from: 0, pts: [[1, 2], [3, "x"], [5, 6]] } } })?.pts).toEqual([[1, 2]]);
    expect(liveLaser({ live: { laser: { s: 1, from: 0, pts: [], ring: ["a", 3, "b"] } } })?.ring).toEqual(["a", "b"]);
    for (const laser of [null, "x", { s: 1.5, from: 0, pts: [] }, { s: 1, from: -1, pts: [] }, { s: 1, from: 0 }]) expect(liveLaser({ live: { laser } })).toBeNull();
    expect(liveLaser({})).toBeNull();
    const many = Array.from({ length: RING_MAX + 10 }, (_, i) => `s${i}`);
    expect(liveLaser({ live: { laser: { s: 1, from: 0, pts: [], ring: many } } })?.ring).toHaveLength(RING_MAX);
  });
});

describe("a trail on this machine", () => {
  it("takes each point once, stamps it on arrival, and never joins two strokes", () => {
    const t = emptyTrail();
    expect(ingest(t, { s: 1, from: 0, pts: [[0, 0], [10, 0]] }, 100)).toBe(true);
    expect(ingest(t, { s: 1, from: 0, pts: [[0, 0], [10, 0]] }, 120)).toBe(false);
    expect(ingest(t, { s: 1, from: 1, pts: [[10, 0], [20, 0]] }, 140)).toBe(true);
    expect(t.pts.map((p) => [p.x, p.t])).toEqual([[0, 100], [10, 100], [20, 140]]);
    ingest(t, { s: 2, from: 0, pts: [[50, 50], [60, 50]] }, 150);
    // An older stroke arriving late is ignored.
    expect(ingest(t, { s: 1, from: 2, pts: [[30, 0]] }, 160)).toBe(false);
    expect(segments(t, 150)).toHaveLength(3);
    expect(segments(t, 150).some((s) => s.a.x === 20 && s.b.x === 50)).toBe(false);
  });

  it("fades, brightest at the tip, and is gone after the fade", () => {
    expect(glow(0)).toBe(1);
    expect(glow(LASER_FADE_MS / 2)).toBeCloseTo(0.25);
    expect(glow(LASER_FADE_MS)).toBe(0);
    const t = emptyTrail();
    ingest(t, { s: 1, from: 0, pts: [[0, 0], [10, 0]] }, 0);
    expect(prune(t, LASER_FADE_MS - 1)).toBe(true);
    expect(prune(t, LASER_FADE_MS)).toBe(false);
    expect(t.pts).toHaveLength(0);
  });

  it("takes a ring once per stroke and lets it go after it has glowed", () => {
    const t = emptyTrail();
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, 0)).toBe(true);
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, 10)).toBe(false);
    expect(t.rings).toHaveLength(1);
    expect(prune(t, RING_MS - 1)).toBe(true);
    expect(prune(t, RING_MS)).toBe(false);
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, RING_MS + 1)).toBe(false);
    expect(t.rings).toHaveLength(0);
    expect(ingest(t, { s: 2, from: 0, pts: [], ring: ["b"] }, RING_MS + 2)).toBe(true);
    expect(t.rings.map((r) => r.ids)).toEqual([["b"]]);
  });

  it("does not ring an older loop when a newer stroke has already drawn points", () => {
    const t = emptyTrail();
    expect(ingest(t, { s: 2, from: 0, pts: [[0, 0]] }, 100)).toBe(true);
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, 110)).toBe(false);
    expect(ingest(t, { s: 2, from: 0, pts: [[0, 0]], ring: ["b"] }, 120)).toBe(true);
    expect(t.rings.map((r) => r.ids)).toEqual([["b"]]);
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, RING_MS)).toBe(false);
  });

  it("accepts the first ring after the points have already arrived", () => {
    const t = emptyTrail();
    expect(ingest(t, { s: 2, from: 0, pts: [[10, 10], [20, 10]] }, RING_MS)).toBe(true);
    // The first ring can arrive with points already accepted; an older stroke may not reopen.
    expect(ingest(t, { s: 1, from: 0, pts: [], ring: ["a"] }, RING_MS + 1)).toBe(false);
    expect(ingest(t, { s: 2, from: 0, pts: [[10, 10], [20, 10]], ring: ["b"] }, RING_MS + 1)).toBe(true);
    expect(t.rings.map((ring) => ring.ids)).toEqual([["b"]]);
  });
});

describe("a loop", () => {
  it("is a stroke long enough that ends near where it began", () => {
    expect(closesLoop(circle(0, 0, 100), 1)).toBe(true);
    expect(closesLoop(circle(0, 0, 10), 1)).toBe(false); // too small to mean it
    expect(closesLoop(circle(0, 0, 10), 10)).toBe(true); // the same loop, zoomed in
    const open = circle(0, 0, 100).slice(0, 13); // half a circle
    expect(closesLoop(open, 1)).toBe(false);
    expect(closesLoop(Array.from({ length: 20 }, (_, i) => ({ x: i * 20, y: 0 })), 1)).toBe(false);
  });

  it("rings the shapes whose middle is inside it, no more than the cap", () => {
    const poly = circle(100, 100, 80);
    expect(inside({ x: 100, y: 100 }, poly)).toBe(true);
    expect(inside({ x: 300, y: 100 }, poly)).toBe(false);
    const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {
      in: { x: 80, y: 80, w: 40, h: 40 }, out: { x: 250, y: 80, w: 40, h: 40 }, edge: { x: 150, y: 150, w: 100, h: 100 },
      // A frame round the loop: its middle is inside, but it is far bigger than what I circled.
      frame: { x: -200, y: -200, w: 600, h: 600 },
    };
    expect(ringed(poly, ["in", "out", "edge", "frame", "gone"], (id) => boxes[id])).toEqual(["in"]);
    const lots = Array.from({ length: RING_MAX + 5 }, (_, i) => `s${i}`);
    expect(ringed(poly, lots, () => boxes.in)).toHaveLength(RING_MAX);
  });
});

describe("the laser layer", () => {
  let host: HTMLElement;
  let clock = 0;
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    clock = 0;
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => { render(null, host); host.remove(); vi.unstubAllGlobals(); });
  const flush = () => act(() => { const f = frames; frames = []; for (const cb of f) cb(clock); });

  it("draws a peer's trail in their colour, in screen space, and fades it away", () => {
    const handle: { current: LaserHandle | null } = { current: null };
    const peer = { id: "p1", hue: 11, live: { laser: { s: 1, from: 0, pts: [[10, 10], [20, 10], [30, 10]] } } };
    act(() => { render(<LaserLayer peers={[peer]} selfHue={0} vp={{ x: 0, y: 0, zoom: 2 }} boundsOf={() => undefined} handle={handle} now={() => clock} />, host); });
    flush();
    const g = host.querySelector("g");
    expect(g?.getAttribute("data-peer-hue")).toBe("3");
    const lines = host.querySelectorAll("line.laser-line");
    expect(lines).toHaveLength(2);
    expect(lines[0]?.getAttribute("x1")).toBe("20");
    expect(host.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    clock = LASER_FADE_MS + 1;
    flush();
    expect(host.querySelector("svg")).toBeNull();
    expect(frames).toHaveLength(0); // no frame loop once nothing shows
  });

  it("does not re-light an old peer ring while its presence still carries the same stroke", () => {
    const handle: { current: LaserHandle | null } = { current: null };
    const peer = { id: "p1", session: "one", hue: 11, live: { laser: { s: 1, from: 0, pts: [], ring: ["a"] } } };
    const show = () => act(() => {
      render(<LaserLayer peers={[peer]} selfHue={0} vp={{ x: 0, y: 0, zoom: 1 }} boundsOf={() => ({ x: 0, y: 0, w: 10, h: 10 })} handle={handle} now={() => clock} />, host);
    });
    show();
    expect(host.querySelectorAll(".laser-ring")).toHaveLength(1);
    clock = RING_MS + 1;
    flush();
    expect(host.querySelector(".laser-ring")).toBeNull();
    expect(frames).toHaveLength(0);
    show();
    expect(host.querySelector(".laser-ring")).toBeNull();
    peer.live.laser = { ...peer.live.laser, s: 2 };
    show();
    expect(host.querySelectorAll(".laser-ring")).toHaveLength(1);
  });

  it("does not replay a faded ring from a held snapshot, but shows a fresh stroke", () => {
    const handle: { current: LaserHandle | null } = { current: null };
    const peer = { id: "p1", hue: 11, live: { laser: { s: 1, from: 0, pts: [[10, 10], [20, 10]], ring: ["a"] } } };
    const at = (id: string) => ({ x: id === "a" ? 10 : 40, y: 10, w: 10, h: 10 });
    const show = (p: typeof peer) => act(() => {
      render(<LaserLayer peers={[p]} selfHue={0} vp={{ x: 0, y: 0, zoom: 1 }} boundsOf={at} handle={handle} now={() => clock} />, host);
    });
    const rings = () => [...host.querySelectorAll("rect.laser-ring")].map((arm) => arm.getAttribute("x"));
    show(peer);
    flush();
    expect(rings()).toEqual(["4"]);
    expect(host.querySelectorAll("line.laser-line")).toHaveLength(1);
    clock = RING_MS - 1;
    flush();
    expect(rings()).toEqual(["4"]);
    expect(host.querySelectorAll("line.laser-line")).toHaveLength(0);

    // No new presence receipt; the real animation callback is the only thing that rerenders the layer.
    clock = RING_MS;
    flush();
    const faded = rings();

    show({ ...peer, live: { laser: { ...peer.live.laser, s: 2, ring: ["b"] } } });
    expect(rings()).toContain("34");
    expect(host.querySelectorAll("line.laser-line")).toHaveLength(1);
    expect(faded).toEqual([]);
  });

  it("shows my own trail and my rings from what I send", () => {
    const handle: { current: LaserHandle | null } = { current: null };
    act(() => { render(<LaserLayer peers={[]} selfHue={5} vp={{ x: 0, y: 0, zoom: 1 }} boundsOf={(id) => (id === "a" ? { x: 0, y: 0, w: 10, h: 10 } : undefined)} handle={handle} now={() => clock} />, host); });
    act(() => { handle.current?.mine({ s: 1, from: 0, pts: [[0, 0], [5, 5]], ring: ["a", "missing"] }); });
    flush();
    expect(host.querySelector("g")?.getAttribute("data-peer-hue")).toBe("5");
    expect(host.querySelectorAll("rect.laser-ring")).toHaveLength(1);
    expect(host.querySelector("rect.laser-ring")?.getAttribute("x")).toBe("-6");
  });
});
