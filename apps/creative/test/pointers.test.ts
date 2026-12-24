// Everyone's pointers (Labs): where a pointer is, how it glides, and how it stays calm in a crowd.
import { describe, expect, it } from "vitest";
import {
  BOARD_TARGET, cardTarget, edgeOf, fraction, GONE_MS, glide, huddles, laneTarget, leanOf, LEAN_MAX, liveWhere, moods, NAMED_MAX,
  awayOf, livePoint, placeOf, POINT_KEY, POINT_MS, pointersLab, pointIn, pointSaid, pointsShown, pointTag, REST_MS, sameWhere,
  settled, tagText, whereIn,
} from "../src/pointers";

describe("the switch", () => {
  it("is on only for an explicit true", () => {
    expect(pointersLab({ labsPointers: true })).toBe(true);
    expect(pointersLab({ labsPointers: "true" })).toBe(false);
    expect(pointersLab({})).toBe(false);
    expect(pointersLab(null)).toBe(false);
  });
});

describe("where a pointer is", () => {
  it("names a card, a lane or the board", () => {
    expect(placeOf(cardTarget("k1"))).toEqual({ kind: "card", id: "k1" });
    expect(placeOf(laneTarget("ideas"))).toEqual({ kind: "lane", id: "ideas" });
    expect(placeOf(BOARD_TARGET)).toEqual({ kind: "board" });
    expect(placeOf("x:1")).toBeNull();
    expect(placeOf("c:")).toBeNull();
  });

  it("travels as how far into its place, so it lands on the same card at any size", () => {
    const small = { left: 10, top: 20, width: 100, height: 50 };
    const w = whereIn(cardTarget("k1"), small, 35, 45);
    expect(w).toEqual({ target: "c:k1", x: 0.25, y: 0.5 });
    // The same card drawn twice as big on another screen: the same spot on it.
    expect(pointIn({ left: 300, top: 0, width: 200, height: 100 }, w)).toEqual({ x: 350, y: 50 });
  });

  it("keeps fractions to 0..1 in thousandths, so a still pointer is not sent again", () => {
    expect(fraction(0.12345)).toBe(0.123);
    expect(fraction(-1)).toBe(0);
    expect(fraction(4)).toBe(1);
    expect(fraction(Number.NaN)).toBe(0);
    expect(sameWhere({ target: "b", x: 0.1, y: 0.2 }, { target: "b", x: 0.1, y: 0.2 })).toBe(true);
    expect(sameWhere({ target: "b", x: 0.1, y: 0.2 }, null)).toBe(false);
    expect(sameWhere(null, null)).toBe(true);
  });

  it("reads only a pointer it understands from someone's presence", () => {
    expect(liveWhere({ target: "c:k1", x: 0.5, y: 0.5 })).toEqual({ target: "c:k1", x: 0.5, y: 0.5 });
    expect(liveWhere({ x: 10, y: 10 })).toBeNull(); // Canvas's own board pixels, not ours
    expect(liveWhere({ target: "c:k1", x: 2, y: 0 })).toBeNull();
    expect(liveWhere({ target: "nope", x: 0, y: 0 })).toBeNull();
    expect(liveWhere(null)).toBeNull();
  });
});

describe("gliding", () => {
  it("closes on where it was heard without ringing, and settles", () => {
    let g = { x: 0, y: 0, vx: 0, vy: 0 };
    let most = 0;
    for (let i = 0; i < 60; i++) { g = glide(g, 100, 0, 1 / 60); most = Math.max(most, g.x); }
    expect(most).toBeLessThan(100.5);
    expect(settled(g, 100, 0)).toBe(true);
  });

  it("is about there within one update of the room (a tenth of a second)", () => {
    let g = { x: 0, y: 0, vx: 0, vy: 0 };
    for (let i = 0; i < 6; i++) g = glide(g, 100, 0, 1 / 60);
    expect(g.x).toBeGreaterThan(70);
  });

  it("takes a stalled frame as at most a tenth of a second, never a leap", () => {
    const g = glide({ x: 0, y: 0, vx: 0, vy: 0 }, 100, 0, 5);
    expect(g.x).toBeGreaterThan(0);
    expect(g.x).toBeLessThan(100.5);
  });

  it("leans into the move, never too far", () => {
    expect(leanOf(0)).toBe(0);
    expect(leanOf(450)).toBe(5);
    expect(leanOf(-90_000)).toBe(-LEAN_MAX);
    expect(leanOf(Number.NaN)).toBe(0);
  });
});

describe("calm in a crowd", () => {
  it("names the most recent movers, quiets the rest, rests the still and lets the long still go", () => {
    const now = 100_000;
    const moved = new Map<string, number>();
    for (let i = 0; i < NAMED_MAX + 2; i++) moved.set(`p${i}`, now - 100 * i);
    moved.set("still", now - REST_MS - 1);
    moved.set("gone", now - GONE_MS);
    const m = moods(moved, now);
    expect([...m].filter(([, v]) => v === "named").map(([k]) => k)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
    expect(m.get("p5")).toBe("quiet");
    expect(m.get("p6")).toBe("quiet");
    expect(m.get("still")).toBe("resting");
    expect(m.get("gone")).toBe("gone");
  });

  it("shares one tag among pointers bunched together, led by whoever moved last", () => {
    const h = huddles([
      { key: "a", x: 0, y: 0, at: 1 },
      { key: "b", x: 10, y: 5, at: 3 },
      { key: "c", x: 20, y: 0, at: 2 },
      { key: "d", x: 400, y: 0, at: 4 },
    ]);
    expect(h.get("b")).toEqual({ lead: "b", more: 2 });
    expect(h.get("a")).toEqual({ lead: "b", more: 0 });
    expect(h.get("c")).toEqual({ lead: "b", more: 0 });
    expect(h.get("d")).toEqual({ lead: "d", more: 0 });
    expect(tagText("Asha", 2)).toBe("Asha +2");
    expect(tagText("Asha", 0)).toBe("Asha");
  });

  it("puts someone in another lane at the edge on that lane's side", () => {
    const lanes = ["went", "better", "try"];
    expect(edgeOf(lanes, "better", "went")).toBe("start");
    expect(edgeOf(lanes, "better", "try")).toBe("end");
    expect(edgeOf(lanes, "better", "better")).toBeNull();
    expect(edgeOf(lanes, "better", "gone")).toBeNull();
  });
});

describe("pointing at something for everyone", () => {
  it("reads a point from someone's live extras, and nothing else", () => {
    expect(livePoint({ [POINT_KEY]: { target: "c:k1", x: 0.5, y: 0.5, n: 7 } })).toEqual({ target: "c:k1", x: 0.5, y: 0.5, n: 7 });
    expect(livePoint({ [POINT_KEY]: { target: "c:k1", x: 0.5, y: 0.5 } })).toBeNull();
    expect(livePoint({ [POINT_KEY]: { target: "nowhere", x: 0.5, y: 0.5, n: 1 } })).toBeNull();
    expect(livePoint({ other: 1 })).toBeNull();
    expect(livePoint(null)).toBeNull();
  });

  it("shows one point per person, three at most, for POINT_MS", () => {
    const w = { target: "b", x: 0.5, y: 0.5 };
    const all = [
      { key: "a1", who: "a", where: w, since: 0 }, { key: "a2", who: "a", where: w, since: 100 },
      { key: "b", who: "b", where: w, since: 200 }, { key: "c", who: "c", where: w, since: 300 }, { key: "d", who: "d", where: w, since: 400 },
    ];
    expect(pointsShown(all, 500).map((p) => p.key)).toEqual(["b", "c", "d"]);
    expect(pointsShown(all, 250 + POINT_MS).map((p) => p.key)).toEqual(["c", "d"]);
  });

  it("says who points at what, in plain words", () => {
    expect(pointTag("Asha")).toBe("Asha: look here");
    expect(pointTag(null)).toBe("You pointed here");
    expect(pointSaid("Asha", "Free  lunch\non Fridays", null)).toBe("Asha is pointing at the card “Free lunch on Fridays”");
    expect(pointSaid(null, null, "Went well")).toBe("You pointed at Went well");
    expect(pointSaid("Ben", null, null)).toBe("Ben is pointing at the board");
  });

  it("knows which way a spot is when it does not show", () => {
    expect(awayOf(50, 0, 400, null)).toBeNull();
    expect(awayOf(-20, 0, 400, null)).toBe("above");
    expect(awayOf(420, 0, 400, null)).toBe("below");
    expect(awayOf(50, 0, 400, "end")).toBe("end");
  });
});
