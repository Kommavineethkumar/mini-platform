// Zoom and board map (Labs): the pure part. Zoom steps, fitting, the map's scale, heat that cools, the busiest spot and
// the arc of a flight, without a screen.
import { describe, expect, it } from "vitest";
import {
  arriveZoom, arrivedSaid, beyondView, boardMapLab, busiest, clampCentre, clampZoom, fitZoom, flyRise, flyZoom, fromMap, heatNow,
  HEAT_FLOOR, HEAT_HALF_LIFE, lookingAt, mapScale, peopleOnBoard, stepZoom, trackHeat, warmthOf, WARMTH, zoomSaid, zoomText, type HeatMark, type Rect,
} from "../src/boardMap";
import type { Board, CardView } from "../src/model";

const view = (id: string, text: string, at: number, votes = 0): CardView =>
  ({ id, card: { t: "card", text, lane: "ideas", at }, votes, mine: false, voters: [] }) as unknown as CardView;
const boardOf = (cards: CardView[], lane = "ideas"): Board => ({ lanes: [{ lane: { id: lane, title: "Ideas" }, cards }], cards: cards.length, votes: 0 }) as unknown as Board;

describe("the switch", () => {
  it("is on only for exactly true", () => {
    expect(boardMapLab({ labsBoardMap: true })).toBe(true);
    expect(boardMapLab({ labsBoardMap: "yes" })).toBe(false);
    expect(boardMapLab({})).toBe(false);
    expect(boardMapLab(null)).toBe(false);
  });
});

describe("zoom", () => {
  it("steps through the levels and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.8);
    expect(stepZoom(0.9, -1)).toBe(0.8);
    expect(stepZoom(0.9, 1)).toBe(1);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.3, -1)).toBe(0.3);
  });
  it("clamps and says the zoom in words", () => {
    expect(clampZoom(5)).toBe(2);
    expect(clampZoom(0.01)).toBe(0.3);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(zoomText(0.666)).toBe("67%");
    expect(zoomSaid(1)).toBe("Zoom 100%");
  });
  it("fits the whole board, never past 100%", () => {
    expect(fitZoom({ w: 2000, h: 1000 }, { w: 1024, h: 1024 })).toBeCloseTo(0.5);
    expect(fitZoom({ w: 400, h: 300 }, { w: 1024, h: 768 })).toBe(1);
    expect(fitZoom({ w: 0, h: 0 }, { w: 1024, h: 768 })).toBe(1);
  });
  it("knows when some of the board is out of view", () => {
    expect(beyondView({ w: 1000, h: 1200 }, { w: 1000, h: 800 }, 1)).toBe(true);
    expect(beyondView({ w: 1000, h: 1200 }, { w: 1000, h: 800 }, 0.6)).toBe(false);
    // A board that is only a little taller than the pane is one short scroll away; the map would cover more than it shows.
    expect(beyondView({ w: 1000, h: 840 }, { w: 1000, h: 800 }, 1)).toBe(false);
  });
});

describe("the map", () => {
  it("scales the board into its box, centred, and back", () => {
    const m = mapScale({ w: 1000, h: 500 }, { w: 208, h: 208 });
    expect(m.scale).toBeCloseTo(0.2);
    expect(m.oy).toBeCloseTo(54);
    const p = fromMap(m, 4 + 100, 54 + 50);
    expect(p.x).toBeCloseTo(500);
    expect(p.y).toBeCloseTo(250);
  });
  it("keeps the view inside the board", () => {
    expect(clampCentre({ x: 0, y: 0 }, { w: 400, h: 300 }, { w: 1000, h: 1000 })).toEqual({ x: 200, y: 150 });
    expect(clampCentre({ x: 990, y: 500 }, { w: 400, h: 300 }, { w: 1000, h: 1000 })).toEqual({ x: 800, y: 500 });
    expect(clampCentre({ x: 0, y: 0 }, { w: 2000, h: 300 }, { w: 1000, h: 1000 }).x).toBe(500);
  });
});

describe("heat", () => {
  it("halves every half-life", () => {
    expect(heatNow({ h: 2, t: 0 }, HEAT_HALF_LIFE)).toBeCloseTo(1);
    expect(heatNow(undefined, 0)).toBe(0);
  });
  it("on the first look warms only cards written in the last few minutes", () => {
    const now = 1_000_000, heat = new Map<string, HeatMark>();
    trackHeat(null, boardOf([view("new", "Fresh", now - 1000), view("old", "Old", now - 10 * HEAT_HALF_LIFE)]), heat, now);
    expect(heat.has("new")).toBe(true);
    expect(heat.has("old")).toBe(false);
  });
  it("warms what is added or changed, and forgets what is gone", () => {
    const heat = new Map<string, HeatMark>();
    const seen = trackHeat(null, boardOf([view("a", "A", 0), view("b", "B", 0)]), heat, 10 * HEAT_HALF_LIFE);
    const now = 10 * HEAT_HALF_LIFE + 1000;
    trackHeat(seen, boardOf([view("a", "A", 0, 1), view("c", "C", now)]), heat, now);
    expect(heat.get("a")?.h).toBeCloseTo(WARMTH.changed);
    expect(heat.get("c")?.h).toBeCloseTo(WARMTH.added);
    expect(heat.has("b")).toBe(false);
  });
  it("counts people looking and drops what is cold", () => {
    const heat = new Map<string, HeatMark>([["cold", { h: 1, t: 0 }]]);
    const w = warmthOf(heat, new Map([["seen", 2]]), 20 * HEAT_HALF_LIFE);
    expect(w.has("cold")).toBe(false);
    expect(w.get("seen")).toBeCloseTo(2 * WARMTH.look);
  });
});

describe("the busiest spot", () => {
  const at = (x: number, y: number): Rect => ({ x, y, w: 100, h: 60 });
  it("is where warmth gathers, not just the one warmest card", () => {
    const places = new Map([["lone", at(0, 0)], ["n1", at(1000, 0)], ["n2", at(1000, 80)], ["n3", at(1000, 160)]]);
    const spot = busiest(places, new Map([["lone", 1.4], ["n1", 0.8], ["n2", 0.8], ["n3", 0.8]]));
    expect(spot?.id).toBe("n2");
  });
  it("is nothing when the board is cold", () => {
    expect(busiest(new Map([["a", at(0, 0)]]), new Map([["a", HEAT_FLOOR / 2]]))).toBeNull();
    expect(busiest(new Map(), new Map())).toBeNull();
  });
});

describe("flights", () => {
  it("rise only on long trips, and land where they began and ended", () => {
    expect(flyRise(200, 1000)).toBe(0);
    const rise = flyRise(5000, 1000);
    expect(rise).toBeGreaterThan(0);
    expect(rise).toBeLessThanOrEqual(0.35);
    expect(flyZoom(1, 1, 0, rise)).toBe(1);
    expect(flyZoom(1, 1, 1, rise)).toBeCloseTo(1);
    expect(flyZoom(1, 1, 0.5, rise)).toBeCloseTo(1 - rise);
  });
  it("arrive close enough to read", () => {
    expect(arriveZoom(0.4)).toBe(1);
    expect(arriveZoom(1.5)).toBe(1.5);
  });
  it("say where you landed", () => {
    expect(arrivedSaid("Ben", "  Ship   on Friday ")).toBe("Ben is looking at: Ship on Friday");
    expect(arrivedSaid(null, "x".repeat(80))).toBe(`Busiest spot: ${"x".repeat(59)}…`);
  });
});

describe("people on the map", () => {
  it("are everyone else looking at a card on this board, by name", () => {
    const people = [
      { id: "me", name: "Rico", hue: 1, me: true, focus: "a" },
      { id: "z", name: "Zoe", hue: 2, me: false, focus: "a" },
      { id: "b", name: "Ben", hue: 3, me: false, focus: "b" },
      { id: "x", name: "Xi", hue: 4, me: false, focus: "elsewhere" },
      { id: "n", name: "Nia", hue: null, me: false, focus: null },
    ];
    const on = peopleOnBoard(people, (id) => id === "a" || id === "b");
    expect(on.map((p) => p.name)).toEqual(["Ben", "Zoe"]);
    expect([...lookingAt(on)]).toEqual([["b", 1], ["a", 1]]);
  });
});
